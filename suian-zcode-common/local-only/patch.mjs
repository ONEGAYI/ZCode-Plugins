// local-only 补丁 CLI（LO-02，Close #145）
// 子命令：status / prepare / apply / restore / forget。每步返回真实退出码，失败明确报因，不吞错。
//
// 形态（已定决策·完全短路方案）：prepare 只读目标并生成候选 asar；apply 在目标进程退出后
// 备份→验证→替换→记录；restore 按记录恢复并核对摘要。运行实例检查发现进程即失败，不强退。
//
// 跨版本残留（#247）：状态记录与原版备份不在上游安装清单里，自更新或卸载重装后会留在安装
// 目录并挡住新包的选档。forget 是它们唯一的清理入口：默认预演，加 --yes 才删除，且只在当前
// app.asar 是已登记原版时可用；不清理时 apply 与 restore 照旧拒绝，任何命令都不自动删除。
//
// 系统边界（exe 版本读取、fuse wire 读取、进程枚举）以参数注入，契约测试注入替身后
// 不启动真进程、不碰真实安装目录；默认边界使用 PowerShell（与 lab.mjs 同法）。
//
// asar 格式（对真实 3.16.2 包实测，05 笔记 §1）：
//   u32@0 = 4；u32@4 = 内层 pickle 长度；u32@8 = string pickle 长；u32@12 = json 字节数；
//   头 JSON 紧凑无空格，位于 [16, 16+jsonLen)；json 以空格 pad 到 4 字节对齐；
//   内容基址 = 16 + padded(jsonLen) = 8 + @4；文件项 offset 为字符串单值（起始，紧排无对齐）；
//   unpacked 项无 offset 字段（内容在 app.asar.unpacked，重写时原样保留条目）。

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

import {
  BACKUP_SUFFIX,
  EXIT_CODES,
  STATE_SUFFIX,
} from './patch-env.mjs';
import { PATCH_PROFILES, TARGET_LAYOUT, selectProfile } from './profiles.mjs';

const ASAR_BLOCK_SIZE = 4194304;
const FUSE_SENTINEL = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX', 'latin1');

async function exists(p) {
  try { await stat(p); return true; } catch { return false; }
}

async function sha256File(filePath) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

// 已有备份的摘要：区分不存在、可读、存在但读不了（同名目录、无权限、读取中途出错），各子命令共用。
// 读不了的备份证明不了任何事，只如实报告，由调用方保留原路径并给出结构化的拒绝。
async function readBackupDigest(backup) {
  if (!(await exists(backup))) return { exists: false, sha256: null };
  try {
    return { exists: true, sha256: String(await sha256File(backup)).toLowerCase() };
  } catch (error) {
    return { exists: true, sha256: null, unreadable: true, error: error.code ?? error.message };
  }
}
// 读不了的原因写进回执：只有“该位置是一个目录”实测过，其余照录错误码，不猜。
const unreadableDetail = error => (error === 'EISDIR' ? '该位置是一个目录' : `错误码 ${error}`);

function integrityFor(buffer) {
  const hash = createHash('sha256').update(buffer).digest('hex');
  const blocks = [];
  for (let i = 0; i < buffer.length; i += ASAR_BLOCK_SIZE) {
    blocks.push(createHash('sha256').update(buffer.subarray(i, Math.min(i + ASAR_BLOCK_SIZE, buffer.length))).digest('hex'));
  }
  return { algorithm: 'SHA256', hash, blockSize: ASAR_BLOCK_SIZE, blocks };
}

// ---------- asar 读取与确定性重写 ----------

// 解析 asar 头：返回 { header, jsonLen, contentBase }；结构异常即抛错（digest_mismatch 上报）。
export async function readAsarHeader(asarPath) {
  const handle = await open(asarPath, 'r');
  try {
    const head = Buffer.alloc(16);
    await handle.read(head, 0, 16, 0);
    const outer = head.readUInt32LE(0);
    const pickleLen = head.readUInt32LE(4);
    const stringPickleLen = head.readUInt32LE(8);
    const jsonLen = head.readUInt32LE(12);
    const padded = (jsonLen + 3) & ~3;
    if (outer !== 4 || pickleLen !== stringPickleLen + 4 || 8 + pickleLen !== 16 + padded) {
      throw new Error(`asar 头布局异常：@0=${outer} @4=${pickleLen} @8=${stringPickleLen} @12=${jsonLen}`);
    }
    const jsonBuf = Buffer.alloc(jsonLen);
    await handle.read(jsonBuf, 0, jsonLen, 16);
    const header = JSON.parse(jsonBuf.toString('utf8'));
    if (!header || typeof header !== 'object' || !header.files) throw new Error('asar 头 JSON 无 files 根');
    return { header, jsonLen, contentBase: 16 + padded };
  } finally {
    await handle.close();
  }
}

function resolveTreeEntry(header, asarPath) {
  let node = { files: header.files };
  for (const segment of asarPath.split('/')) {
    node = node?.files?.[segment];
    if (!node) throw new Error(`asar 内路径不存在：${asarPath}`);
  }
  return node;
}

export async function extractAsarFile(asarPath, entryPath) {
  const { header, contentBase } = await readAsarHeader(asarPath);
  const entry = resolveTreeEntry(header, entryPath);
  if (entry.files || entry.unpacked) throw new Error(`asar 条目不是打包文件：${entryPath}`);
  const handle = await open(asarPath, 'r');
  try {
    const buffer = Buffer.alloc(entry.size);
    await handle.read(buffer, 0, entry.size, contentBase + Number(entry.offset));
    return buffer;
  } finally {
    await handle.close();
  }
}

// 确定性重写 asar：按头树原顺序重排全部非 unpacked 文件 offset（紧排），replacements 替换
// 指定条目内容并重算 integrity；其余条目内容字节不变、integrity 原样保留。
// 同输入同字节（头 JSON 紧凑序列化、pad 用空格、无时间戳）。
export async function writePatchedAsar({ srcPath, outPath, replacements = new Map(), copyChunkBytes = ASAR_BLOCK_SIZE }) {
  const { header, contentBase } = await readAsarHeader(srcPath);
  const entries = []; // { node, buffer | srcOffset, srcSize }
  let cursor = 0;
  const walk = (node, prefix) => {
    for (const [name, entry] of Object.entries(node.files ?? {})) {
      const path = prefix ? `${prefix}/${name}` : name;
      if (entry.files) {
        walk(entry, path);
        continue;
      }
      if (entry.unpacked) {
        entries.push({ node: entry, path, unpacked: true });
        continue;
      }
      const replacement = replacements.get(path);
      if (replacement) {
        entry.size = replacement.length;
        entry.integrity = integrityFor(replacement);
        entries.push({ node: entry, path, buffer: replacement });
      } else {
        entries.push({ node: entry, path, srcOffset: contentBase + Number(entry.offset), srcSize: entry.size });
      }
      entry.offset = String(cursor);
      cursor += entry.size;
    }
  };
  walk({ files: header.files }, '');
  const json = Buffer.from(JSON.stringify(header), 'utf8');
  const paddedLen = (json.length + 3) & ~3;
  const jsonPad = Buffer.alloc(paddedLen - json.length, 0x20);
  const prefix = Buffer.alloc(16);
  prefix.writeUInt32LE(4, 0);
  prefix.writeUInt32LE(4 + 4 + paddedLen, 4);
  prefix.writeUInt32LE(4 + paddedLen, 8);
  prefix.writeUInt32LE(json.length, 12);

  const srcHandle = await open(srcPath, 'r');
  const outHandle = await open(outPath, 'w');
  try {
    await outHandle.write(prefix, 0, 16, 0);
    await outHandle.write(json, 0, json.length, 16);
    if (jsonPad.length) await outHandle.write(jsonPad, 0, jsonPad.length, 16 + json.length);
    let position = 16 + paddedLen;
    const chunk = Buffer.alloc(copyChunkBytes);
    for (const item of entries) {
      if (item.unpacked) continue;
      if (item.buffer) {
        await outHandle.write(item.buffer, 0, item.buffer.length, position);
        position += item.buffer.length;
        continue;
      }
      let remaining = item.srcSize;
      let srcPos = item.srcOffset;
      while (remaining > 0) {
        const { bytesRead } = await srcHandle.read(chunk, 0, Math.min(remaining, chunk.length), srcPos);
        if (bytesRead === 0) throw new Error(`asar 源读取提前结束：${item.path}`);
        await outHandle.write(chunk, 0, bytesRead, position);
        srcPos += bytesRead;
        position += bytesRead;
        remaining -= bytesRead;
      }
    }
    await outHandle.truncate(position);
    return { bytes: position };
  } finally {
    await srcHandle.close();
    await outHandle.close();
  }
}

// ---------- 默认系统边界 ----------

const psQuote = (s) => `'${s.replaceAll("'", "''")}'`;

function runCommand(cmd, args, { timeoutMs = 120000 } = {}) {
  return new Promise((resolveRun) => {
    const child = spawn(cmd, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => child.kill(), timeoutMs);
    const finish = (result) => { clearTimeout(timer); resolveRun(result); };
    child.on('error', (error) => finish({ code: -1, error: error.message, stdout, stderr }));
    child.on('close', (code) => finish({ code, stdout, stderr }));
  });
}

async function resolvePackageIdentityFromDisk(targetDir, { exeName = TARGET_LAYOUT.exeName, appAsarRelativePath = TARGET_LAYOUT.appAsarRelativePath } = {}) {
  const exePath = join(targetDir, exeName);
  const asarPath = join(targetDir, ...appAsarRelativePath.split('/'));
  for (const target of [exePath, asarPath]) {
    if (!(await exists(target))) throw new Error(`目标目录缺少必需文件：${target}`);
  }
  const versionResult = await runCommand('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    `(Get-Item -LiteralPath ${psQuote(exePath)}).VersionInfo.FileVersion`,
  ]);
  if (versionResult.code !== 0) {
    throw new Error(`读取 exe 版本失败（exit ${versionResult.code}）：${(versionResult.stderr || versionResult.error || '').trim()}`);
  }
  const exeFileVersion = versionResult.stdout.trim();
  if (!/^\d+(\.\d+){3}$/.test(exeFileVersion)) throw new Error(`exe 版本信息异常："${exeFileVersion}"`);
  const appAsarSha256 = await sha256File(asarPath);
  const appAsarBytes = (await stat(asarPath)).size;
  return { exeFileVersion, appAsarSha256, appAsarBytes };
}

// Electron fuse wire：sentinel 后 [version u8][count u8][count 个 '0'/'1'][0x00]（05 笔记 §4）。
// fuse #5 = EnableEmbeddedAsarIntegrityValidation；'1'（ENABLE）时修改 asar 会被完整性校验拒绝。
export async function readFusesFromExe(exePath) {
  const handle = await open(exePath, 'r');
  try {
    const info = await stat(exePath);
    const overlap = FUSE_SENTINEL.length;
    const window = 8 * 1024 * 1024;
    let position = 0;
    let carry = Buffer.alloc(0);
    while (position < info.size) {
      const buffer = Buffer.alloc(Math.min(window, info.size - position));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
      const scan = Buffer.concat([carry, buffer.subarray(0, bytesRead)]);
      const index = scan.indexOf(FUSE_SENTINEL);
      if (index !== -1) {
        const wireStart = index + overlap;
        if (wireStart + 2 > scan.length) break; // sentinel 跨读窗边界，极小概率；重扫下窗
        const version = scan[wireStart];
        const count = scan[wireStart + 1];
        const wire = scan.subarray(wireStart + 2, Math.min(wireStart + 2 + count, scan.length)).toString('latin1');
        if (version !== 1 || !/^[01]+$/.test(wire) || wire.length !== count) {
          return { sentinelFound: true, ok: false, reason: `fuse wire 异常：version=${version} count=${count} wire="${wire}"` };
        }
        return { sentinelFound: true, ok: true, version, count, wire, asarIntegrityValidation: wire[4] === '1' ? 'ENABLE' : 'DISABLE' };
      }
      carry = scan.subarray(Math.max(0, scan.length - overlap));
      position += bytesRead;
    }
    return { sentinelFound: false, ok: false, reason: '未找到 fuse sentinel（exe 结构变化，无法确认 asar 完整性校验状态）' };
  } finally {
    await handle.close();
  }
}

// WQL 内反斜杠与单引号双写转义（LO-01 真实运行暴露的缺陷，勿回退）。
export function buildProcessQueryScript(exePath) {
  const wqlPath = exePath.replaceAll('\\', '\\\\').replaceAll("'", "''");
  return [
    `$q = "SELECT ProcessId FROM Win32_Process WHERE ExecutablePath = '${wqlPath}'"`,
    'Get-CimInstance -Query $q | ForEach-Object { "{0}" -f $_.ProcessId }',
  ].join('\n');
}

async function readProcessesByExe(exePath) {
  const result = await runCommand('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', buildProcessQueryScript(exePath)]);
  if (result.code !== 0) {
    throw new Error(`枚举目标进程失败（exit ${result.code}）：${(result.stderr || '').trim()}`);
  }
  return result.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map(Number);
}

// ---------- 状态/备份文件 ----------

function statePathsFor(asarPath) {
  return { backup: asarPath + BACKUP_SUFFIX, state: asarPath + STATE_SUFFIX };
}

async function readState(asarPath) {
  const { state } = statePathsFor(asarPath);
  try {
    const value = JSON.parse(await readFile(state, 'utf8'));
    validateMetadata(value, 'state');
    return value;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

// 状态和候选是磁盘外部输入；格式 1 允许缺少档案字段，格式 2 必须显式绑定。
function validateMetadata(value, type) {
  const digest = v => typeof v === 'string' && /^[a-f0-9]{64}$/i.test(v);
  if (!value || value.kind !== `local-only-patch-${type}` || ![1, 2].includes(value.formatVersion)
    || !Number.isInteger(value.patchVersion) || value.patchVersion < 1
    || (value.formatVersion === 2 && (typeof value.profileId !== 'string' || !value.profileId || typeof value.platform !== 'string' || !value.platform))
    || (type === 'state' ? !digest(value.originalAsarSha256) || !digest(value.patchedAsarSha256) || typeof value.targetExeFileVersion !== 'string'
      : !digest(value.target?.appAsarSha256) || !digest(value.patched?.appAsarSha256) || typeof value.target?.exeFileVersion !== 'string')) {
    throw new Error(`${type} 元数据格式不受支持或字段不完整`);
  }
}

// ---------- 跨版本残留 ----------
//
// 状态记录与原版备份不在上游安装清单里：上游自更新会原样留下它们，4.2.0 起 Windows 卸载
// 按安装清单清理，清单外的文件同样保留。换包之后旧记录不再对应任何当前文件，却会挡住选档。
// 只有当前 app.asar 是已登记原版时，它们才是可清理的残留；其余情形维持原有拒绝分类。

// 判定安装目录里的状态/备份是否为残留。返回 null 表示记录属于当前包。
async function inspectStale({ actual, state, profiles, platform, asarPath }) {
  const currentSha = String(actual.appAsarSha256).toLowerCase();
  const byCurrent = selectProfile({ actual, profiles, platform });
  const installedOriginal = byCurrent.ok && String(byCurrent.profile.packageIdentity.appAsarSha256).toLowerCase() === currentSha;
  const { backup, state: statePath } = statePathsFor(asarPath);
  const base = { installedExeFileVersion: actual.exeFileVersion, byCurrentCode: byCurrent.ok ? null : byCurrent.code, backupPath: backup, statePath };
  if (state) {
    const recordedOriginal = String(state.originalAsarSha256).toLowerCase();
    const recordedPatched = String(state.patchedAsarSha256).toLowerCase();
    // 当前包就是记录的原版或补丁版（含同版本卸载重装）：记录有效。
    if (currentSha === recordedOriginal || currentSha === recordedPatched) return null;
    // exe 版本没变、当前包也不是已登记原版：同版本被外部改写，属于冲突，不提供清理。
    const packageChanged = state.targetExeFileVersion !== actual.exeFileVersion || installedOriginal;
    const backupFile = await readBackupDigest(backup);
    const { unreadable } = backupFile;
    return {
      ...base,
      kind: packageChanged ? 'stale_state' : 'foreign_state',
      recordedExeFileVersion: state.targetExeFileVersion,
      recordedPatchVersion: state.patchVersion,
      recordedProfileId: state.profileId ?? null,
      backup: unreadable
        ? { exists: true, matchesRecorded: false, unreadable: true }
        : { exists: backupFile.exists, matchesRecorded: backupFile.sha256 === recordedOriginal },
      cleanupAvailable: packageChanged && installedOriginal,
      reason: installedOriginal ? null : packageChanged
        ? '当前 app.asar 不是已登记的原版包；等待该版本适配后再清理'
        : '当前 app.asar 既不是记录的原版也不是补丁版（被其它工具改写），请人工核对',
    };
  }
  if (!byCurrent.ok) return null;
  const backupFile = await readBackupDigest(backup);
  if (!backupFile.exists) return null;
  if (backupFile.unreadable) {
    return {
      ...base,
      kind: 'orphan_backup',
      recordedExeFileVersion: null,
      recordedPatchVersion: null,
      recordedProfileId: null,
      backup: { exists: true, matchesRecorded: false, unreadable: true },
      cleanupAvailable: false,
      reason: `备份 ${backup} 存在但无法读取（${backupFile.error}），已保留原处，请人工核对`,
    };
  }
  // 没有状态却留着备份：等于当前原版时 apply 可直接复用，否则它只会挡住 apply。
  const backupSha = backupFile.sha256;
  if (backupSha === currentSha) return null;
  const registered = profiles.some(p => p.platform === platform && String(p.packageIdentity.appAsarSha256).toLowerCase() === backupSha);
  return {
    ...base,
    kind: 'orphan_backup',
    recordedExeFileVersion: null,
    recordedPatchVersion: null,
    recordedProfileId: null,
    backup: { exists: true, matchesRecorded: false },
    cleanupAvailable: registered,
    reason: registered ? null : '备份摘要不属于任何已登记原版；请人工核对后处理',
  };
}

// 残留的对外报告。kind：stale_state（换过包）、foreign_state（同版本被外部改写）、orphan_backup（只剩备份）。
function staleReport(stale) {
  if (!stale) return null;
  return {
    kind: stale.kind,
    recordedExeFileVersion: stale.recordedExeFileVersion,
    recordedPatchVersion: stale.recordedPatchVersion,
    recordedProfileId: stale.recordedProfileId,
    installedExeFileVersion: stale.installedExeFileVersion,
    backup: stale.backup,
    cleanupAvailable: stale.cleanupAvailable,
    reason: stale.reason,
    ...(stale.cleanupAvailable
      ? { hint: '执行 forget --target <安装目录> 预演将删除的文件；确认后加 --yes。清理不改动 app.asar，之后按全新 prepare → apply 重新打补丁' }
      : {}),
  };
}

// 失败时的对外回执：保持原有分类，存在残留时补上处置提示。
function refusal(inspected, prefix = '') {
  const stale = inspected.stale;
  if (!stale) return { ok: false, code: inspected.code, reason: prefix + inspected.reason };
  if (stale.cleanupAvailable) {
    // 可清理的残留：选档失败是因为记录属于另一个安装包，记录里的原版摘要本身已登记。
    // 这里不沿用 selectProfile 的“未登记该原包摘要”，那会把用户引向等待适配而不是清理。
    return {
      ok: false,
      code: inspected.code,
      reason: `${prefix}补丁状态记录属于另一个安装包（记录 ${stale.recordedExeFileVersion}），当前安装的 ${stale.installedExeFileVersion} 是已登记原版，与记录不符；先执行 forget 清理（默认预演，加 --yes 删除），再重新操作`,
      staleState: staleReport(stale),
    };
  }
  return {
    ok: false,
    code: inspected.code,
    reason: prefix + inspected.reason + `；补丁状态与当前包不符，不提供自动清理：${stale.reason}`,
    staleState: staleReport(stale),
  };
}

// 目标识别：解析当前包身份、读取状态记录、按“状态里的原包身份”选档，并判定记录是否为跨版本残留。
// 返回值带内部字段（stale、路径）；对外回执一律经 refusal() 或由各子命令自行组装。
async function inspectTarget(targetDir, { profiles, platform, resolveIdentity, requireState = false }) {
  const asarPath = join(targetDir, ...TARGET_LAYOUT.appAsarRelativePath.split('/'));
  const exePath = join(targetDir, TARGET_LAYOUT.exeName);
  let actual;
  try { actual = await resolveIdentity(targetDir); }
  catch (error) { return { ok: false, code: 'unsupported_package', reason: `目标身份解析失败：${error.message}` }; }
  let state;
  try { state = await readState(asarPath); }
  catch (error) { return { ok: false, code: 'invalid_metadata', reason: `状态记录读取失败：${error.message}`, actual }; }
  const stale = await inspectStale({ actual, state, profiles, platform, asarPath });
  if (requireState && !state) return { ok: false, code: 'backup_missing', reason: '缺少本工具的补丁状态记录，拒绝盲恢复', actual, state, asarPath, exePath, stale };
  return { ...selectProfile({ actual, state, profiles, platform }), actual, state, asarPath, exePath, stale };
}

// ---------- 子命令 ----------

// status：报告原版/已 patch/未知、备份可用性、fuse 前置检查与跨版本残留。只读。
export async function patchStatus({
  targetDir,
  profiles = PATCH_PROFILES,
  platform = process.platform,
  resolveIdentity = resolvePackageIdentityFromDisk,
  readFuses = readFusesFromExe,
}) {
  targetDir = resolve(targetDir);
  const inspected = await inspectTarget(targetDir, { profiles, platform, resolveIdentity });
  if (!inspected.actual || inspected.code === 'invalid_metadata') return refusal(inspected);
  const { actual, state, stale, asarPath, exePath } = inspected;
  if (!inspected.ok && !stale?.cleanupAvailable) {
    return { ok: true, supported: false, patchState: state ? 'conflict' : 'unknown', package: actual, mismatches: [inspected.reason], staleState: staleReport(stale) };
  }
  // 可清理的残留只是挡住了选档：按当前安装包重新选档并照常报告，残留单列。
  const profile = inspected.ok ? inspected.profile : selectProfile({ actual, profiles, platform }).profile;
  // 来自另一个包的状态不属于当前包，后续判断按“没有有效状态”处理。
  const activeState = stale?.kind === 'stale_state' ? null : state;
  const packageIdentity = profile.packageIdentity;
  const fuse = await readFuses(exePath);
  const { backup } = statePathsFor(asarPath);
  const originalSha = String(packageIdentity.appAsarSha256).toLowerCase();
  const currentSha = String(actual.appAsarSha256).toLowerCase();
  let patchState = 'unknown';
  let patchInfo = null;
  if (currentSha === originalSha) patchState = 'original';
  else if (activeState && currentSha === String(activeState.patchedAsarSha256).toLowerCase()) {
    patchState = 'patched';
    patchInfo = {
      patchVersion: activeState.patchVersion,
      // 工具版本高于已应用补丁版本时提示可升级（apply 会自动 restore→re-apply）。
      ...(activeState.patchVersion < profile.patchVersion
        ? { upgradeAvailable: profile.patchVersion }
        : {}),
    };
  } else if (activeState) patchState = 'conflict';
  const backupFile = await readBackupDigest(backup);
  const expectedBackupSha = activeState ? String(activeState.originalAsarSha256).toLowerCase() : originalSha;
  const backupInfo = !backupFile.exists ? { exists: false, sha256: null, matchesOriginal: false }
    // 读不了时带上路径：外部命令据此提示用户核对哪个位置（可读与不存在两种情形的回执不变）。
    : backupFile.unreadable ? { exists: true, sha256: null, matchesOriginal: false, unreadable: true, path: backup }
    : { exists: true, sha256: backupFile.sha256, matchesOriginal: backupFile.sha256 === expectedBackupSha };
  const mismatches = [];
  if (actual.exeFileVersion !== packageIdentity.exeFileVersion) mismatches.push(`exe 版本不符：实际 ${actual.exeFileVersion}，期望 ${packageIdentity.exeFileVersion}`);
  if (currentSha !== originalSha && patchState !== 'patched') mismatches.push(`app.asar 摘要不属于已登记原版或补丁版：${actual.appAsarSha256}`);
  return {
    ok: true,
    targetDir,
    package: { exeFileVersion: actual.exeFileVersion, appAsarSha256: actual.appAsarSha256, appAsarBytes: actual.appAsarBytes },
    profileId: profile.id,
    supported: mismatches.length === 0,
    ...(mismatches.length ? { mismatches } : {}),
    patchState,
    patchInfo,
    backup: backupInfo,
    fuse: { ...fuse, blockingPatch: fuse.ok && fuse.asarIntegrityValidation === 'ENABLE' ? 'fuse_validation_enabled' : null },
    stateFile: state,
    staleState: staleReport(stale),
  };
}

// prepare：核对身份 → 提取 index.js → 锚点校验与注入 → 确定性重写 asar → 输出候选。
// 不改运行中的目标（全流程只读目标目录）。
export async function patchPrepare({
  targetDir,
  outDir,
  profiles = PATCH_PROFILES,
  platform = process.platform,
  resolveIdentity = resolvePackageIdentityFromDisk,
  readFuses = readFusesFromExe,
  now = () => new Date(),
}) {
  targetDir = resolve(targetDir);
  outDir = resolve(outDir);
  const inspected = await inspectTarget(targetDir, { profiles, platform, resolveIdentity });
  if (!inspected.ok) return refusal(inspected);
  const { actual, state, profile, asarPath, exePath } = inspected;
  const packageIdentity = profile.packageIdentity;
  // v1→v2 升级入口（LO-03）：目标已是本工具旧版本补丁且备份完好时，从备份（原版字节）提取
  // 入口并生成新候选；目标自身只读不被修改，candidate 仍登记原版身份（apply 走自动
  // restore→re-apply 升级路径）。备份缺失/摘要不符时不放宽身份核对（按原分类失败）。
  let asarSourceForExtract = asarPath;
  let preparedFromBackup = false;
  if (actual.appAsarSha256.toLowerCase() !== packageIdentity.appAsarSha256.toLowerCase()) {
    const { backup } = statePathsFor(asarPath);
    const statePatchedSha = state ? String(state.patchedAsarSha256).toLowerCase() : null;
    const stateOriginalSha = state ? String(state.originalAsarSha256).toLowerCase() : null;
    const notUpgradable = { ok: false, code: 'digest_mismatch', reason: '目标不是原版或可升级的旧补丁，或原版备份缺失/摘要不符；拒绝生成候选' };
    // 只有确定是可升级的旧补丁时才去读备份；读不了就单独说明，不并入“缺失/不符”。
    const backupFile = state
      && stateOriginalSha === String(packageIdentity.appAsarSha256).toLowerCase()
      && String(actual.appAsarSha256).toLowerCase() === statePatchedSha
      && state.patchVersion < profile.patchVersion
      ? await readBackupDigest(backup)
      : null;
    if (!backupFile) return notUpgradable;
    if (backupFile.unreadable) {
      return { ok: false, code: 'digest_mismatch', reason: `原版备份存在但无法读取（${unreadableDetail(backupFile.error)}），不能据此生成升级候选；已保留原处，请人工核对` };
    }
    if (!backupFile.exists || backupFile.sha256 !== stateOriginalSha) return notUpgradable;
    asarSourceForExtract = backup;
    preparedFromBackup = true;
  }
  const fuse = await readFuses(exePath);
  if (!fuse.ok) return { ok: false, code: 'fuse_validation_enabled', reason: `fuse 前置检查失败：${fuse.reason}` };
  if (fuse.asarIntegrityValidation === 'ENABLE') {
    return { ok: false, code: 'fuse_validation_enabled', reason: 'EnableEmbeddedAsarIntegrityValidation 为 ENABLE，修改 app.asar 会被完整性校验拒绝' };
  }
  const originalIndex = await extractAsarFile(asarSourceForExtract, profile.mainEntry);
  let injected;
  try {
    injected = profile.applyInjections(originalIndex.toString('utf8'));
  } catch (error) {
    return { ok: false, code: 'anchor_mismatch', reason: error.message };
  }
  const patchedIndex = Buffer.from(injected.content, 'utf8');
  await mkdir(outDir, { recursive: true });
  const candidateAsarPath = join(outDir, 'app.asar');
  try {
    await writePatchedAsar({ srcPath: asarSourceForExtract, outPath: candidateAsarPath, replacements: new Map([[profile.mainEntry, patchedIndex]]) });
  } catch (error) {
    return { ok: false, code: 'internal', reason: `补丁 asar 写出失败：${error.message}` };
  }
  const patchedAsarSha256 = await sha256File(candidateAsarPath);
  const patchedAsarBytes = (await stat(candidateAsarPath)).size;
  const candidate = {
    formatVersion: 2,
    kind: 'local-only-patch-candidate',
    profileId: profile.id,
    platform,
    patchVersion: profile.patchVersion,
    preparedAt: now().toISOString(),
    ...(preparedFromBackup ? { preparedFromBackup: true, note: '目标已是本工具旧版本补丁，候选自完好备份（原版字节）生成；apply 将自动还原后重新应用' } : {}),
    target: {
      exeName: packageIdentity.exeName,
      exeFileVersion: packageIdentity.exeFileVersion,
      appAsarRelativePath: packageIdentity.appAsarRelativePath,
      appAsarSha256: String(packageIdentity.appAsarSha256).toLowerCase(),
      appAsarBytes: packageIdentity.appAsarBytes,
    },
    patched: {
      appAsarSha256: patchedAsarSha256,
      appAsarBytes: patchedAsarBytes,
      indexJsOriginalSha256: createHash('sha256').update(originalIndex).digest('hex'),
      indexJsPatchedSha256: createHash('sha256').update(patchedIndex).digest('hex'),
      indexJsOriginalBytes: originalIndex.length,
      indexJsPatchedBytes: patchedIndex.length,
    },
    injections: injected.applied,
    entryPoint: profile.mainEntry,
  };
  const candidateMetaPath = join(outDir, 'candidate.json');
  await writeFile(candidateMetaPath, `${JSON.stringify(candidate, null, 2)}\n`);
  return { ok: true, outDir, candidateAsarPath, candidateMetaPath, candidate };
}

// apply：重新核对目标与候选匹配 → 目标进程退出检查 → 备份并验证可还原 → 替换 → 记录状态。
export async function patchApply({
  targetDir,
  candidateDir,
  profiles = PATCH_PROFILES,
  platform = process.platform,
  resolveIdentity = resolvePackageIdentityFromDisk,
  readFuses = readFusesFromExe,
  readProcesses = readProcessesByExe,
  now = () => new Date(),
}) {
  targetDir = resolve(targetDir);
  candidateDir = resolve(candidateDir);
  const inspected = await inspectTarget(targetDir, { profiles, platform, resolveIdentity });
  if (!inspected.ok) return refusal(inspected, '目标包不匹配（准备后被升级或其它工具修改）：');
  let { actual } = inspected;
  const { profile, state: previous, asarPath, exePath } = inspected;
  const { backup, state: statePath } = statePathsFor(asarPath);
  let candidate;
  try {
    candidate = JSON.parse(await readFile(join(candidateDir, 'candidate.json'), 'utf8'));
    validateMetadata(candidate, 'candidate');
  } catch (error) {
    return { ok: false, code: 'unsupported_package', reason: `候选元数据读取失败：${error.message}` };
  }
  const candidateRoute = selectProfile({ actual: { exeFileVersion: candidate.target.exeFileVersion, appAsarSha256: candidate.target.appAsarSha256 }, profiles, platform });
  if (!candidateRoute.ok || candidateRoute.profile !== profile
    || (candidate.profileId !== undefined && candidate.profileId !== profile.id)
    || (candidate.platform !== undefined && candidate.platform !== platform)
    || candidate.target.exeName !== TARGET_LAYOUT.exeName
    || candidate.target.appAsarRelativePath !== TARGET_LAYOUT.appAsarRelativePath
    || candidate.entryPoint !== profile.mainEntry || candidate.patchVersion > profile.patchVersion) {
    return { ok: false, code: 'unsupported_package', reason: '候选与目标适配档案不匹配，或候选补丁修订号高于当前档案' };
  }
  const candidateAsarPath = join(candidateDir, 'app.asar');
  if (!(await exists(candidateAsarPath))) {
    return { ok: false, code: 'unsupported_package', reason: `候选 asar 缺失：${candidateAsarPath}` };
  }
  const candidateSha = await sha256File(candidateAsarPath);
  if (candidateSha.toLowerCase() !== String(candidate.patched.appAsarSha256).toLowerCase()) {
    return { ok: false, code: 'digest_mismatch', reason: `候选 asar 摘要与元数据不符：${candidateSha}` };
  }
  let currentSha = String(actual.appAsarSha256).toLowerCase();
  const originalSha = String(candidate.target.appAsarSha256).toLowerCase();
  const patchedSha = String(candidate.patched.appAsarSha256).toLowerCase();
  let previousState = previous;
  if (previousState && String(actual.appAsarSha256).toLowerCase() === previousState.patchedAsarSha256.toLowerCase()
    && previousState.patchVersion > candidate.patchVersion) {
    return { ok: false, code: 'unsupported_package', reason: '拒绝将已安装补丁降级到较低修订号' };
  }
  if (currentSha === patchedSha) {
    // 目标已是补丁版：不写入也不拒绝，只如实报告备份还能不能用于将来的还原。
    const backupFile = await readBackupDigest(backup);
    const backupOk = backupFile.sha256 === originalSha;
    return {
      ok: true,
        profileId: profile.id,
      alreadyApplied: true,
      patchVersion: previousState?.patchVersion ?? candidate.patchVersion,
      backupIntact: backupOk,
      note: backupOk ? '目标已是该补丁版，未做任何写入'
        : backupFile.unreadable ? `目标已是补丁版，未做任何写入；但原版备份存在但无法读取（${unreadableDetail(backupFile.error)}），restore 前需人工核对`
        : '目标已是补丁版，但备份缺失或不匹配，restore 前需人工核对',
    };
  }
  // v1→v2 升级路径（LO-03）：目标是本工具旧版本补丁且备份完好时，先自动 restore 原版
  // （restore 内含运行实例检查），再走正常 apply 流程重新应用新候选；不在旧注入之上
  // 静默叠加。备份缺失或摘要不符时明确失败，要求人工处理。
  let upgradedFromPatchVersion = null;
  if (
    previousState
    && previousState.patchVersion < candidate.patchVersion
    && currentSha === String(previousState.patchedAsarSha256).toLowerCase()
  ) {
    const backupFile = await readBackupDigest(backup);
    if (!backupFile.exists) {
      return {
        ok: false,
        code: 'backup_missing',
        reason: `目标已是本工具补丁 v${previousState.patchVersion}，升级到 v${candidate.patchVersion} 须先还原原版，但备份缺失：${backup}；请人工核对或完整还原后再应用`,
      };
    }
    const stateOriginalSha = String(previousState.originalAsarSha256).toLowerCase();
    if (backupFile.unreadable) {
      return {
        ok: false,
        code: 'digest_mismatch',
        reason: `目标已是本工具补丁 v${previousState.patchVersion}，升级到 v${candidate.patchVersion} 须先还原原版，但备份存在却无法读取（${unreadableDetail(backupFile.error)}），拒绝自动升级；已保留原处，请人工核对`,
      };
    }
    if (backupFile.sha256 !== stateOriginalSha) {
      return {
        ok: false,
        code: 'digest_mismatch',
        reason: `目标已是本工具补丁 v${previousState.patchVersion}，但备份摘要 ${backupFile.sha256} 与记录原版 ${stateOriginalSha} 不符，拒绝自动升级；请人工核对`,
      };
    }
    const restored = await patchRestore({ targetDir, profiles, platform, resolveIdentity: async () => actual, readProcesses });
    if (!restored.ok) {
      return { ok: false, code: restored.code, reason: `升级前自动还原失败：${restored.reason}` };
    }
    upgradedFromPatchVersion = previousState.patchVersion;
    // restore 已恢复原版并清理状态/备份：重读身份与状态，后续按全新 apply 流程走。
    actual = await resolveIdentity(targetDir);
    currentSha = String(actual.appAsarSha256).toLowerCase();
    previousState = null;
  }
  if (currentSha !== originalSha) {
    return {
      ok: false,
      code: 'digest_mismatch',
      reason: `目标 app.asar 与候选不匹配（准备后被升级或其它工具修改）：当前 ${currentSha}，期望原版 ${originalSha}；拒绝覆盖`,
    };
  }
  if (previousState && String(previousState.patchedAsarSha256).toLowerCase() !== currentSha && String(previousState.originalAsarSha256).toLowerCase() !== currentSha) {
    return { ok: false, code: 'digest_mismatch', reason: '状态记录与当前包摘要均不匹配（目标被外部修改），拒绝应用' };
  }
  const fuse = await readFuses(exePath);
  if (!fuse.ok) return { ok: false, code: 'fuse_validation_enabled', reason: `fuse 前置检查失败：${fuse.reason}` };
  if (fuse.asarIntegrityValidation === 'ENABLE') {
    return { ok: false, code: 'fuse_validation_enabled', reason: 'EnableEmbeddedAsarIntegrityValidation 为 ENABLE，拒绝替换 app.asar' };
  }
  let processes;
  try {
    processes = await readProcesses(exePath);
  } catch (error) {
    return { ok: false, code: 'running_instance', reason: `目标运行实例检查失败：${error.message}` };
  }
  if (processes.length > 0) {
    return { ok: false, code: 'running_instance', reason: `目标安装目录存在运行实例（PID ${processes.join(', ')}），请先正常退出后重试（本工具不强退进程）` };
  }
  // 备份：已存在则核对摘要（重复应用同补丁不覆盖原备份），缺失则新建并验证可还原。
  const backupFile = await readBackupDigest(backup);
  if (backupFile.unreadable) {
    return { ok: false, code: 'digest_mismatch', reason: `已有备份存在但无法读取（${unreadableDetail(backupFile.error)}）；不覆盖，已保留原处，请人工核对` };
  }
  if (backupFile.exists) {
    const backupSha = backupFile.sha256;
    if (backupSha !== originalSha) {
      return { ok: false, code: 'digest_mismatch', reason: `已有备份摘要与原版不符：${backupSha} != ${originalSha}；不覆盖，请人工核对` };
    }
  } else {
    try {
      await copyFile(asarPath, backup);
    } catch (error) {
      return { ok: false, code: 'write_failed', reason: `备份写入失败：${error.message}` };
    }
    const backupSha = String(await sha256File(backup)).toLowerCase();
    if (backupSha !== originalSha) {
      await rm(backup, { force: true });
      return { ok: false, code: 'write_failed', reason: '备份验证失败（摘要与原版不符），已删除损坏备份，未替换目标' };
    }
  }
  // 替换：先写临时文件并核对摘要，再原子改名，改名后复核。
  const stagingPath = asarPath + '.lo02tmp';
  const restoreFromBackup = async () => {
    try {
      await copyFile(backup, asarPath);
      const restored = String(await sha256File(asarPath)).toLowerCase();
      return restored === originalSha ? { restored: true } : { restored: false, detail: `恢复后摘要 ${restored}` };
    } catch (error) {
      return { restored: false, detail: error.message };
    }
  };
  try {
    await copyFile(candidateAsarPath, stagingPath);
    const stagingSha = String(await sha256File(stagingPath)).toLowerCase();
    if (stagingSha !== patchedSha) {
      await rm(stagingPath, { force: true });
      return { ok: false, code: 'write_failed', reason: `候选落盘摘要不符：${stagingSha}` };
    }
    await rename(stagingPath, asarPath);
  } catch (error) {
    await rm(stagingPath, { force: true }).catch(() => {});
    return { ok: false, code: 'write_failed', reason: `替换 app.asar 失败：${error.message}`, ...(await exists(asarPath) ? {} : { recovery: await restoreFromBackup() }) };
  }
  const appliedSha = String(await sha256File(asarPath)).toLowerCase();
  if (appliedSha !== patchedSha) {
    const recovery = await restoreFromBackup();
    return { ok: false, code: 'write_failed', reason: `替换后复核失败：${appliedSha} != ${patchedSha}`, recovery };
  }
  const state = {
    formatVersion: 2,
    kind: 'local-only-patch-state',
    profileId: profile.id,
    platform,
    patchVersion: candidate.patchVersion,
    appliedAt: now().toISOString(),
    targetExeFileVersion: candidate.target.exeFileVersion,
    originalAsarSha256: originalSha,
    patchedAsarSha256: patchedSha,
    backupFile: backup,
    candidateInjections: candidate.injections,
  };
  try {
    await writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`);
  } catch (error) {
    const recovery = await restoreFromBackup();
    if (recovery.restored) await rm(statePath, { force: true }).catch(() => {});
    return { ok: false, code: 'write_failed', reason: `状态记录写入失败：${error.message}`, recovery };
  }
  return {
    ok: true,
    profileId: profile.id,
    alreadyApplied: false,
    patchVersion: candidate.patchVersion,
    ...(upgradedFromPatchVersion !== null
      ? { upgradedFromPatchVersion, upgradeNote: `检测到本工具补丁 v${upgradedFromPatchVersion}，已自动还原原版后重新应用 v${candidate.patchVersion}（未叠加注入）` }
      : {}),
    originalAsarSha256: originalSha,
    patchedAsarSha256: appliedSha,
    backupFile: backup,
    stateFile: statePath,
    injections: candidate.injections,
  };
}

// restore：按备份恢复并核对恢复后摘要 == 原包；当前包与记录不符时明确拒绝。
export async function patchRestore({
  targetDir,
  profiles = PATCH_PROFILES,
  platform = process.platform,
  resolveIdentity = resolvePackageIdentityFromDisk,
  readProcesses = readProcessesByExe,
}) {
  targetDir = resolve(targetDir);
  const inspected = await inspectTarget(targetDir, { profiles, platform, resolveIdentity, requireState: true });
  if (!inspected.ok) return refusal(inspected);
  const { actual, state, profile, asarPath, exePath } = inspected;
  const { backup, state: statePath } = statePathsFor(asarPath);
  if (actual.exeFileVersion !== state.targetExeFileVersion) {
    return { ok: false, code: 'digest_mismatch', reason: `目标 exe 版本已变化（实际 ${actual.exeFileVersion}，记录 ${state.targetExeFileVersion}），拒绝恢复` };
  }
  const currentSha = String(actual.appAsarSha256).toLowerCase();
  const originalSha = String(state.originalAsarSha256).toLowerCase();
  const patchedSha = String(state.patchedAsarSha256).toLowerCase();
  if (currentSha === originalSha) {
    await rm(statePath, { force: true }).catch(() => {});
    await rm(backup, { force: true }).catch(() => {});
    return { ok: true, profileId: profile.id, alreadyRestored: true, note: '目标已是记录的原版摘要，清理状态与备份' };
  }
  if (currentSha !== patchedSha) {
    return {
      ok: false,
      code: 'digest_mismatch',
      reason: `当前包摘要 ${currentSha} 与本工具记录（补丁版 ${patchedSha}）不匹配（已被升级或其它工具修改），拒绝覆盖`,
    };
  }
  const backupFile = await readBackupDigest(backup);
  if (!backupFile.exists) {
    return { ok: false, code: 'backup_missing', reason: `备份文件缺失：${backup}` };
  }
  if (backupFile.unreadable) {
    return { ok: false, code: 'digest_mismatch', reason: `备份存在但无法读取（${unreadableDetail(backupFile.error)}），拒绝恢复；已保留原处，请人工核对` };
  }
  const backupSha = backupFile.sha256;
  if (backupSha !== originalSha) {
    return { ok: false, code: 'digest_mismatch', reason: `备份摘要 ${backupSha} 与记录的原版摘要不符，拒绝恢复` };
  }
  let processes;
  try {
    processes = await readProcesses(exePath);
  } catch (error) {
    return { ok: false, code: 'running_instance', reason: `目标运行实例检查失败：${error.message}` };
  }
  if (processes.length > 0) {
    return { ok: false, code: 'running_instance', reason: `目标安装目录存在运行实例（PID ${processes.join(', ')}），请先正常退出后重试（本工具不强退进程）` };
  }
  const stagingPath = asarPath + '.lo02tmp';
  try {
    await copyFile(backup, stagingPath);
    const stagingSha = String(await sha256File(stagingPath)).toLowerCase();
    if (stagingSha !== originalSha) {
      await rm(stagingPath, { force: true });
      return { ok: false, code: 'digest_mismatch', reason: `备份落盘摘要不符：${stagingSha}` };
    }
    await rename(stagingPath, asarPath);
  } catch (error) {
    await rm(stagingPath, { force: true }).catch(() => {});
    return { ok: false, code: 'write_failed', reason: `恢复 app.asar 失败：${error.message}` };
  }
  const restoredSha = String(await sha256File(asarPath)).toLowerCase();
  if (restoredSha !== originalSha) {
    return { ok: false, code: 'write_failed', reason: `恢复后摘要核对失败：${restoredSha} != ${originalSha}；备份与状态保留在原处` };
  }
  await rm(statePath, { force: true }).catch(() => {});
  await rm(backup, { force: true }).catch(() => {});
  return { ok: true, profileId: profile.id, restoredAsarSha256: restoredSha, note: '已恢复原版摘要并清理状态与备份' };
}

// forget：清理跨版本残留的状态记录与原版备份（#247）。默认只预演，--yes 才删除。
// 只处理“当前 app.asar 是已登记原版”的残留，从不改动 app.asar；摘要与记录不符的备份连同它的状态记录一起保留，报人工核对。
export async function patchForget({
  targetDir,
  yes = false,
  profiles = PATCH_PROFILES,
  platform = process.platform,
  resolveIdentity = resolvePackageIdentityFromDisk,
}) {
  targetDir = resolve(targetDir);
  const inspected = await inspectTarget(targetDir, { profiles, platform, resolveIdentity });
  if (!inspected.actual || inspected.code === 'invalid_metadata') return refusal(inspected);
  const stale = inspected.stale;
  if (!stale) {
    return {
      ok: false,
      code: 'no_stale_state',
      reason: '没有可清理的残留：状态记录与备份都属于当前安装包，或安装目录里没有本工具留下的文件',
      staleState: null,
    };
  }
  if (!stale.cleanupAvailable) {
    return {
      ok: false,
      code: stale.byCurrentCode === 'unsupported_package' ? 'unsupported_package' : 'digest_mismatch',
      reason: `拒绝清理：${stale.reason}`,
      staleState: staleReport(stale),
    };
  }
  const plan = [];
  if (stale.kind === 'stale_state') {
    if (stale.backup.exists && !stale.backup.matchesRecorded) {
      // 备份与记录不符时状态记录是它唯一的来历凭证，两者一起保留。只删状态的话，
      // 原样重试时这份备份会被当成没有状态的孤儿备份，摘要恰好属于已登记原版就会被删除。
      // 备份存在但读不了时同样证明不了它与记录相符，按同一规则处理。
      plan.push(
        {
          path: stale.backupPath,
          remove: false,
          reason: stale.backup.unreadable
            ? '备份存在但无法读取（可能被同名目录占用或没有读取权限），请人工核对后处理'
            : '备份摘要与状态记录的原版摘要不符，请人工核对后处理',
        },
        { path: stale.statePath, remove: false, reason: '上面那份备份的来历凭证；人工核对并删除或更正该备份后重新执行 forget，即会清理这条状态记录' },
      );
    } else {
      // 状态先删、备份后删：中途失败时剩下的备份仍能被下次 forget 识别为孤儿备份。
      plan.push({ path: stale.statePath, remove: true });
      if (stale.backup.exists) plan.push({ path: stale.backupPath, remove: true });
    }
  } else {
    plan.push({ path: stale.backupPath, remove: true });
  }
  const toRemove = plan.filter(item => item.remove).map(item => item.path);
  const toKeep = plan.filter(item => !item.remove).map(({ path, reason }) => ({ path, reason }));
  const outcome = toKeep.length
    ? { ok: false, code: 'digest_mismatch', reason: `${toKeep.length} 个残留文件无法自动清理，已列入保留清单，请人工核对` }
    : { ok: true };
  if (!yes) {
    return { ...outcome, dryRun: true, kind: stale.kind, wouldRemove: toRemove, wouldKeep: toKeep, note: '预演未改动任何文件；确认清单后加 --yes 执行删除' };
  }
  const removed = [];
  for (const [index, path] of toRemove.entries()) {
    try {
      await rm(path, { force: true });
      removed.push(path);
    } catch (error) {
      const untouched = toRemove.slice(index).map(item => ({ path: item, reason: '前一个文件删除失败，本次未处理' }));
      return { ok: false, code: 'write_failed', reason: `删除失败：${path}：${error.message}`, dryRun: false, removed, kept: [...toKeep, ...untouched] };
    }
  }
  return { ...outcome, dryRun: false, removed, kept: toKeep };
}

// ---------- CLI ----------

function parseArgs(argv) {
  const values = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) { values[key] = next; i++; }
    else values[key] = true;
  }
  return values;
}

export async function main(argv) {
  const [command, ...rest] = argv;
  const values = parseArgs(rest);
  if (!values.target) {
    console.error('缺少 --target <安装目录>');
    return EXIT_CODES.usage;
  }
  if (values['package-identity']) {
    console.error('--package-identity 已移除：生产入口仅按随包适配档案识别，测试请注入 profiles');
    return EXIT_CODES.usage;
  }
  const report = (result) => { console.log(JSON.stringify(result, null, 2)); return result; };
  if (command === 'status') {
    const result = await patchStatus({ targetDir: values.target });
    report(result);
    return result.ok ? EXIT_CODES.ok : EXIT_CODES[result.code] ?? EXIT_CODES.internal;
  }
  if (command === 'prepare') {
    if (!values.out) { console.error('缺少 --out <候选目录>'); return EXIT_CODES.usage; }
    const result = await patchPrepare({ targetDir: values.target, outDir: values.out });
    report(result);
    return result.ok ? EXIT_CODES.ok : EXIT_CODES[result.code] ?? EXIT_CODES.internal;
  }
  if (command === 'apply') {
    if (!values.candidate) { console.error('缺少 --candidate <候选目录>'); return EXIT_CODES.usage; }
    const result = await patchApply({ targetDir: values.target, candidateDir: values.candidate });
    report(result);
    return result.ok ? EXIT_CODES.ok : EXIT_CODES[result.code] ?? EXIT_CODES.internal;
  }
  if (command === 'restore') {
    const result = await patchRestore({ targetDir: values.target });
    report(result);
    return result.ok ? EXIT_CODES.ok : EXIT_CODES[result.code] ?? EXIT_CODES.internal;
  }
  if (command === 'forget') {
    const result = await patchForget({ targetDir: values.target, yes: values.yes === true });
    report(result);
    return result.ok ? EXIT_CODES.ok : EXIT_CODES[result.code] ?? EXIT_CODES.internal;
  }
  console.error('用法：node local-only/patch.mjs <status|prepare|apply|restore|forget> --target <安装目录> [--out <候选目录>] [--candidate <候选目录>] [forget 加 --yes 才删除]');
  return EXIT_CODES.usage;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exit(await main(process.argv.slice(2)));
}
