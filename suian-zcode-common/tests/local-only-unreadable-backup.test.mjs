import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as patch from '../local-only/patch.mjs';
import { EXIT_CODES } from '../local-only/patch-env.mjs';
import { buildAsarBuffer, buildFakeExe, noProcesses, sha256 } from './local-only-fixture.mjs';

// 备份读不了时的契约（#251）：prepare 的升级路径、apply 与 restore 和其余子命令一致，
// 返回结构化回执并保留原路径，不抛系统错误、不改动任何文件。
// 备份不存在、可读且相符、可读但不符三种既有情形的回执必须与改动前逐字一致。
// 合成档案只证明回执与文件是否被改动，不代表支持新的真实 ZCode。
const VERSION = '4.2.0.11320';

function packageAt(label, exeFileVersion) {
  const original = buildAsarBuffer([{ path: `main-${label}.js`, content: Buffer.from(`const release="${label}";\n`) }]);
  // 档案 ID 不随修订号变化：格式 2 的状态记录绑定档案 ID，升级时必须选到同一个档案。
  const profileAt = patchVersion => ({
    id: `fixture-${label}`, platform: 'win32', patchVersion, mainEntry: `main-${label}.js`,
    packageIdentity: { exeName: 'ZCode.exe', exeFileVersion, appAsarRelativePath: 'resources/app.asar', appAsarSha256: sha256(original), appAsarBytes: original.length },
    applyInjections: source => ({ content: source + `/* patch ${label} v${patchVersion} */`, applied: [{ id: label }] }),
  });
  return { label, exeFileVersion, original, profileAt };
}

// 把备份调整成指定的情形：missing（不存在）、matching（可读且等于原版）、tampered（可读但被改写）。
async function setBackup(pkg, backup, kind) {
  await rm(backup, { force: true });
  if (kind === 'matching') await writeFile(backup, pkg.original);
  if (kind === 'tampered') await writeFile(backup, Buffer.concat([pkg.original, Buffer.from('tampered')]));
}

// 读不了的备份：位置被同名目录占用。
async function occupied(target) {
  await rm(target.backup, { force: true });
  await mkdir(target.backup);
}

// 回执里稳定的字段；路径换成占位符，便于与基线逐字比较。
function pick(result, paths) {
  const out = {};
  for (const key of ['ok', 'code', 'reason', 'note', 'alreadyApplied', 'backupIntact', 'upgradedFromPatchVersion', 'alreadyRestored']) {
    if (result[key] !== undefined) out[key] = result[key];
  }
  if (result.candidate?.patchVersion !== undefined) out.candidatePatchVersion = result.candidate.patchVersion;
  if (result.candidate?.preparedFromBackup !== undefined) out.candidatePreparedFromBackup = result.candidate.preparedFromBackup;
  let text = JSON.stringify(out);
  for (const [name, value] of Object.entries(paths)) text = text.split(JSON.stringify(value).slice(1, -1)).join(`<${name}>`);
  return JSON.parse(text);
}

// 一次调用前后的文件现场：app.asar、状态记录、备份位置与暂存文件。
async function snapshot(target) {
  const read = async path => { try { return (await readFile(path)).toString('base64'); } catch (error) { return `ERR:${error.code}`; } };
  const kind = async path => { try { return (await stat(path)).isDirectory() ? 'directory' : 'file'; } catch (error) { return `ERR:${error.code}`; } };
  return {
    asar: await read(target.asarPath),
    state: await read(target.state),
    backup: await kind(target.backup),
    staging: await kind(target.asarPath + '.lo02tmp'),
  };
}

// 合成安装目录：换入某个包的 exe 与 asar 即视为一次安装；身份桩返回磁盘真值。
function tooling(root) {
  let sequence = 0;
  const newCandidateDir = async () => join(root, `candidate-${++sequence}`);
  async function installDir() {
    const dir = join(root, `install-${++sequence}`);
    const asarPath = join(dir, 'resources', 'app.asar');
    const backup = asarPath + '.lo02bak';
    const state = asarPath + '.lo02state.json';
    let installedVersion = null;
    const install = async pkg => {
      await mkdir(join(dir, 'resources'), { recursive: true });
      await writeFile(join(dir, 'ZCode.exe'), buildFakeExe());
      await writeFile(asarPath, pkg.original);
      installedVersion = pkg.exeFileVersion;
    };
    const options = extra => ({
      targetDir: dir, profiles: [], platform: 'win32', readProcesses: noProcesses, ...extra,
      resolveIdentity: async () => ({ exeFileVersion: installedVersion, appAsarSha256: sha256(await readFile(asarPath)) }),
    });
    return { dir, asarPath, backup, state, install, options };
  }
  // 已应用指定修订补丁的安装目录；kind 给出时再把备份调整成对应的情形。
  async function appliedTarget(pkg, patchVersion, kind) {
    const target = await installDir();
    await target.install(pkg);
    const candidateDir = await newCandidateDir();
    const prepared = await patch.patchPrepare({ ...target.options({ profiles: [pkg.profileAt(patchVersion)], outDir: candidateDir }) });
    assert.equal(prepared.ok, true, prepared.reason);
    const applied = await patch.patchApply({ ...target.options({ profiles: [pkg.profileAt(patchVersion)], candidateDir }) });
    assert.equal(applied.ok, true, applied.reason);
    if (kind) await setBackup(pkg, target.backup, kind);
    return { ...target, candidateDir };
  }
  // 升级候选从不相关的干净安装目录生成，避免它自己的 prepare 读到被调整过的备份。
  async function upgradeCandidate(pkg, patchVersion) {
    const clean = await installDir();
    await clean.install(pkg);
    const outDir = await newCandidateDir();
    const prepared = await patch.patchPrepare({ ...clean.options({ profiles: [pkg.profileAt(patchVersion)], outDir }) });
    assert.equal(prepared.ok, true, prepared.reason);
    return outDir;
  }
  // 原版、没有状态记录的安装目录；kind 不是 missing 时预先放一份备份。
  async function freshTarget(pkg, kind) {
    const target = await installDir();
    await target.install(pkg);
    if (kind !== 'missing') await setBackup(pkg, target.backup, kind);
    return target;
  }
  return { newCandidateDir, appliedTarget, upgradeCandidate, freshTarget };
}

async function scratch(t) {
  const root = await mkdtemp(join(tmpdir(), 'lo-unreadable-backup-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

// 由 dev 56a09ff（改动前）的模块实际算出：键是“命令.备份情形”，值是回执里稳定的字段。
// <backup> 是安装目录里的备份路径；摘要是夹具包的确定值。
const BASELINE_RECEIPTS = {
  "restore.missing": {
    "ok": false,
    "code": "backup_missing",
    "reason": "备份文件缺失：<backup>"
  },
  "applyRepeat.missing": {
    "ok": true,
    "note": "目标已是补丁版，但备份缺失或不匹配，restore 前需人工核对",
    "alreadyApplied": true,
    "backupIntact": false
  },
  "applyFresh.missing": {
    "ok": true,
    "alreadyApplied": false
  },
  "applyUpgrade.missing": {
    "ok": false,
    "code": "backup_missing",
    "reason": "目标已是本工具补丁 v1，升级到 v2 须先还原原版，但备份缺失：<backup>；请人工核对或完整还原后再应用"
  },
  "prepareUpgrade.missing": {
    "ok": false,
    "code": "digest_mismatch",
    "reason": "目标不是原版或可升级的旧补丁，或原版备份缺失/摘要不符；拒绝生成候选"
  },
  "restore.matching": {
    "ok": true,
    "note": "已恢复原版摘要并清理状态与备份"
  },
  "applyRepeat.matching": {
    "ok": true,
    "note": "目标已是该补丁版，未做任何写入",
    "alreadyApplied": true,
    "backupIntact": true
  },
  "applyFresh.matching": {
    "ok": true,
    "alreadyApplied": false
  },
  "applyUpgrade.matching": {
    "ok": true,
    "alreadyApplied": false,
    "upgradedFromPatchVersion": 1
  },
  "prepareUpgrade.matching": {
    "ok": true,
    "candidatePatchVersion": 2,
    "candidatePreparedFromBackup": true
  },
  "restore.tampered": {
    "ok": false,
    "code": "digest_mismatch",
    "reason": "备份摘要 576d1514cdae3c6934b30df83af0f2ecdf71cbb422a5d9485f9c562877d94c43 与记录的原版摘要不符，拒绝恢复"
  },
  "applyRepeat.tampered": {
    "ok": true,
    "note": "目标已是补丁版，但备份缺失或不匹配，restore 前需人工核对",
    "alreadyApplied": true,
    "backupIntact": false
  },
  "applyFresh.tampered": {
    "ok": false,
    "code": "digest_mismatch",
    "reason": "已有备份摘要与原版不符：576d1514cdae3c6934b30df83af0f2ecdf71cbb422a5d9485f9c562877d94c43 != 0ee2c6f33bb48602142cb7f29caf4ef1da8ea09ea9068c0aafcc779707fc7eb3；不覆盖，请人工核对"
  },
  "applyUpgrade.tampered": {
    "ok": false,
    "code": "digest_mismatch",
    "reason": "目标已是本工具补丁 v1，但备份摘要 576d1514cdae3c6934b30df83af0f2ecdf71cbb422a5d9485f9c562877d94c43 与记录原版 0ee2c6f33bb48602142cb7f29caf4ef1da8ea09ea9068c0aafcc779707fc7eb3 不符，拒绝自动升级；请人工核对"
  },
  "prepareUpgrade.tampered": {
    "ok": false,
    "code": "digest_mismatch",
    "reason": "目标不是原版或可升级的旧补丁，或原版备份缺失/摘要不符；拒绝生成候选"
  }
};

const pkg = packageAt('new', VERSION);
const UNREADABLE = /无法读取[\s\S]*人工核对/;

test('备份位置被同名目录占用时，五个命令都返回结构化回执，不抛系统错误、不改动任何文件', async t => {
  const { newCandidateDir, appliedTarget, upgradeCandidate, freshTarget } = tooling(await scratch(t));
  const refuse = (result, label) => {
    assert.equal(result.ok, false, label);
    assert.equal(result.code, 'digest_mismatch', `${label}：沿用清理入口的口径`);
    assert.ok(result.code in EXIT_CODES, `${label}：退出码 ${result.code} 在表内`);
    assert.match(result.reason, UNREADABLE, label);
  };

  await t.test('restore：已应用当前修订的补丁', async () => {
    const target = await appliedTarget(pkg, 1);
    await occupied(target);
    const before = await snapshot(target);
    refuse(await patch.patchRestore(target.options({ profiles: [pkg.profileAt(1)] })), 'restore');
    assert.deepEqual(await snapshot(target), before);
  });

  await t.test('apply 全新应用：原版、没有状态记录', async () => {
    const target = await freshTarget(pkg, 'missing');
    const candidateDir = await newCandidateDir();
    assert.equal((await patch.patchPrepare({ ...target.options({ profiles: [pkg.profileAt(1)], outDir: candidateDir }) })).ok, true);
    await occupied(target);
    const before = await snapshot(target);
    refuse(await patch.patchApply(target.options({ profiles: [pkg.profileAt(1)], candidateDir })), 'apply 全新应用');
    assert.deepEqual(await snapshot(target), before, '原版包保持原样，没有产生状态记录，占位的目录仍在');
  });

  await t.test('apply 重复应用：已应用当前修订的补丁', async () => {
    const target = await appliedTarget(pkg, 1);
    await occupied(target);
    const before = await snapshot(target);
    const result = await patch.patchApply(target.options({ profiles: [pkg.profileAt(1)], candidateDir: target.candidateDir }));
    // 目标已是补丁版：沿用既有口径（备份缺失或不符时同样如此），不写入也不拒绝，回执如实报告备份不可用。
    assert.equal(result.ok, true);
    assert.equal(result.alreadyApplied, true);
    assert.equal(result.backupIntact, false);
    assert.match(result.note, UNREADABLE);
    assert.deepEqual(await snapshot(target), before);
  });

  await t.test('apply 升级：已应用 v1，候选是 v2', async () => {
    const target = await appliedTarget(pkg, 1);
    const candidateDir = await upgradeCandidate(pkg, 2);
    await occupied(target);
    const before = await snapshot(target);
    refuse(await patch.patchApply(target.options({ profiles: [pkg.profileAt(2)], candidateDir })), 'apply 升级');
    assert.deepEqual(await snapshot(target), before, '升级前的自动还原没有发生');
  });

  await t.test('status：标出读不了的备份路径，供外部命令提示', async () => {
    const target = await freshTarget(pkg, 'missing');
    await occupied(target);
    const status = await patch.patchStatus(target.options({ profiles: [pkg.profileAt(1)] }));
    assert.equal(status.backup.unreadable, true);
    assert.equal(status.backup.path, target.backup);
    // 可读与不存在两种情形的回执形状不变：没有 unreadable，也没有 path。
    await rm(target.backup, { recursive: true, force: true });
    await writeFile(target.backup, pkg.original);
    const readable = await patch.patchStatus(target.options({ profiles: [pkg.profileAt(1)] }));
    assert.equal('unreadable' in readable.backup, false);
    assert.equal('path' in readable.backup, false);
    assert.equal(readable.backup.matchesOriginal, true);
    await rm(target.backup, { force: true });
    const missing = await patch.patchStatus(target.options({ profiles: [pkg.profileAt(1)] }));
    assert.equal(missing.backup.exists, false);
    assert.equal('unreadable' in missing.backup, false);
    assert.equal('path' in missing.backup, false);
  });

  await t.test('prepare 升级候选：已应用 v1，档案是 v2', async () => {
    const target = await appliedTarget(pkg, 1);
    await occupied(target);
    const before = await snapshot(target);
    const outDir = await newCandidateDir();
    refuse(await patch.patchPrepare(target.options({ profiles: [pkg.profileAt(2)], outDir })), 'prepare 升级候选');
    assert.deepEqual(await snapshot(target), before);
    await assert.rejects(stat(join(outDir, 'candidate.json')), { code: 'ENOENT' }, '不生成候选');
  });
});

test('备份不存在、可读且相符、可读但不符三种情形下，五个命令的回执与改动前逐字一致', async t => {
  const { appliedTarget, upgradeCandidate, freshTarget } = tooling(await scratch(t));
  const scenarios = {
    restore: async kind => {
      const target = await appliedTarget(pkg, 1, kind);
      return [target, () => patch.patchRestore(target.options({ profiles: [pkg.profileAt(1)] }))];
    },
    applyRepeat: async kind => {
      const target = await appliedTarget(pkg, 1, kind);
      return [target, () => patch.patchApply(target.options({ profiles: [pkg.profileAt(1)], candidateDir: target.candidateDir }))];
    },
    applyFresh: async kind => {
      const target = await freshTarget(pkg, kind);
      const candidateDir = join(target.dir, '..', `fresh-candidate-${kind}`);
      assert.equal((await patch.patchPrepare({ ...target.options({ profiles: [pkg.profileAt(1)], outDir: candidateDir }) })).ok, true);
      return [target, () => patch.patchApply(target.options({ profiles: [pkg.profileAt(1)], candidateDir }))];
    },
    applyUpgrade: async kind => {
      const target = await appliedTarget(pkg, 1, kind);
      const candidateDir = await upgradeCandidate(pkg, 2);
      return [target, () => patch.patchApply(target.options({ profiles: [pkg.profileAt(2)], candidateDir }))];
    },
    prepareUpgrade: async kind => {
      const target = await appliedTarget(pkg, 1, kind);
      const outDir = join(target.dir, '..', `prepare-out-${kind}`);
      return [target, () => patch.patchPrepare(target.options({ profiles: [pkg.profileAt(2)], outDir }))];
    },
  };
  for (const [command, setup] of Object.entries(scenarios)) {
    for (const kind of ['missing', 'matching', 'tampered']) {
      await t.test(`${command}.${kind}`, async () => {
        const [target, call] = await setup(kind);
        const expected = BASELINE_RECEIPTS[`${command}.${kind}`];
        assert.ok(expected, '基线里有这一组回执');
        assert.deepEqual(pick(await call(), { backup: target.backup }), expected);
      });
    }
  }
});
