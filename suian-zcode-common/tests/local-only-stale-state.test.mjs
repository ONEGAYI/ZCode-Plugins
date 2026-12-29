import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as patch from '../local-only/patch.mjs';
import { BACKUP_SUFFIX, EXIT_CODES, STATE_SUFFIX } from '../local-only/patch-env.mjs';
import { buildAsarBuffer, buildFakeExe, noProcesses, exists, sha256 } from './local-only-fixture.mjs';

// 两个合成发行包的 exe 版本与原包摘要都不同，只证明跨版本残留的识别与清理，不代表支持新的真实 ZCode。
function packageAt(label, exeFileVersion, patchVersion) {
  const original = buildAsarBuffer([{ path: `main-${label}.js`, content: Buffer.from(`const release="${label}";\n`) }]);
  return {
    label, exeFileVersion, original,
    profile: {
      id: `fixture-${label}`, platform: 'win32', patchVersion, mainEntry: `main-${label}.js`,
      packageIdentity: { exeName: 'ZCode.exe', exeFileVersion, appAsarRelativePath: 'resources/app.asar', appAsarSha256: sha256(original), appAsarBytes: original.length },
      applyInjections: source => ({ content: source + `/* patch ${label} */`, applied: [{ id: label }] }),
    },
  };
}

async function scratchDir(t, prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

// 合成安装目录：换入某个包的 exe 与 asar 即视为一次安装或升级；身份桩返回磁盘真值。
async function installDir(t, { profiles }) {
  const dir = await scratchDir(t, 'lo-stale-install-');
  const asarPath = join(dir, 'resources', 'app.asar');
  const backup = asarPath + BACKUP_SUFFIX;
  const state = asarPath + STATE_SUFFIX;
  let installedVersion = null;
  const install = async (pkg, asar = pkg.original) => {
    await mkdir(join(dir, 'resources'), { recursive: true });
    await writeFile(join(dir, 'ZCode.exe'), buildFakeExe());
    await writeFile(asarPath, asar);
    installedVersion = pkg.exeFileVersion;
  };
  const options = () => ({
    targetDir: dir, profiles, platform: 'win32', readProcesses: noProcesses,
    resolveIdentity: async () => ({
      exeFileVersion: installedVersion,
      appAsarSha256: sha256(await readFile(asarPath)),
      appAsarBytes: (await stat(asarPath)).size,
    }),
  });
  return { dir, asarPath, backup, state, install, options };
}

const OLDER_VERSION = '4.1.2.11125';
const NEWER_VERSION = '4.2.0.11320';
const readAll = paths => Promise.all(paths.map(p => readFile(p)));

// 旧包已打补丁后被换成新包原版：自更新与卸载重装留下的残留。
async function upgradedInstall(t, { newerRegistered = true } = {}) {
  const older = packageAt('old', OLDER_VERSION, 3);
  const newer = packageAt('new', NEWER_VERSION, 1);
  const target = await installDir(t, { profiles: newerRegistered ? [newer.profile, older.profile] : [older.profile] });
  await target.install(older);
  const oldCandidateDir = join(await scratchDir(t, 'lo-stale-old-candidate-'), 'candidate');
  assert.equal((await patch.patchPrepare({ ...target.options(), outDir: oldCandidateDir })).ok, true);
  assert.equal((await patch.patchApply({ ...target.options(), candidateDir: oldCandidateDir })).ok, true);
  await target.install(newer);
  return { ...target, older, newer, oldCandidateDir };
}

test('退出码表登记“没有可清理的残留”', () => {
  assert.equal(EXIT_CODES.no_stale_state, 18);
});

test('升级后残留旧版状态与备份：status 单独识别，默认 apply 与 restore 仍拒绝，forget 预演后确认清理，随后可重新打补丁', async t => {
  const { options, asarPath, backup, state, newer, oldCandidateDir } = await upgradedInstall(t);
  const paths = [asarPath, backup, state];
  const before = await readAll(paths);

  const status = await patch.patchStatus(options());
  assert.equal(status.supported, true, status.reason);
  assert.equal(status.patchState, 'original');
  assert.equal(status.profileId, newer.profile.id, '按当前安装包选档，不被旧状态挡住');
  assert.equal(status.staleState.kind, 'stale_state');
  assert.equal(status.staleState.recordedExeFileVersion, OLDER_VERSION);
  assert.equal(status.staleState.recordedPatchVersion, 3);
  assert.equal(status.staleState.recordedProfileId, 'fixture-old');
  assert.equal(status.staleState.installedExeFileVersion, NEWER_VERSION);
  assert.equal(status.staleState.backup.exists, true);
  assert.equal(status.staleState.backup.matchesRecorded, true);
  assert.equal(status.staleState.cleanupAvailable, true);
  assert.equal(status.backup.matchesOriginal, false, '旧版备份不是当前包的原版');

  // 不显式清理时写命令照旧拒绝，并指出出路。
  const refused = [
    await patch.patchPrepare({ ...options(), outDir: join(await scratchDir(t, 'lo-stale-unused-'), 'candidate') }),
    await patch.patchApply({ ...options(), candidateDir: oldCandidateDir }),
    await patch.patchRestore(options()),
  ];
  for (const result of refused) {
    assert.equal(result.ok, false);
    assert.equal(result.code, 'digest_mismatch');
    assert.match(result.reason, /forget/);
  }
  assert.deepEqual(await readAll(paths), before, '拒绝不改动任何文件');

  // 默认只预演。
  assert.equal(typeof patch.patchForget, 'function', 'patch.mjs 需要导出 patchForget');
  const plan = await patch.patchForget(options());
  assert.equal(plan.ok, true, plan.reason);
  assert.equal(plan.dryRun, true);
  assert.deepEqual([...plan.wouldRemove].sort(), [backup, state].sort());
  assert.deepEqual(plan.wouldKeep, []);
  assert.deepEqual(await readAll(paths), before, '预演不改动任何文件');

  const done = await patch.patchForget({ ...options(), yes: true });
  assert.equal(done.ok, true, done.reason);
  assert.equal(done.dryRun, false);
  assert.deepEqual([...done.removed].sort(), [backup, state].sort());
  assert.deepEqual(done.kept, []);
  assert.equal(await exists(state), false);
  assert.equal(await exists(backup), false);
  assert.deepEqual(await readFile(asarPath), before[0], '清理不碰 app.asar');

  const again = await patch.patchForget({ ...options(), yes: true });
  assert.equal(again.ok, false);
  assert.equal(again.code, 'no_stale_state');

  const candidateDir = join(await scratchDir(t, 'lo-stale-new-candidate-'), 'candidate');
  assert.equal((await patch.patchPrepare({ ...options(), outDir: candidateDir })).ok, true);
  const applied = await patch.patchApply({ ...options(), candidateDir });
  assert.equal(applied.ok, true, applied.reason);
  assert.equal(applied.profileId, newer.profile.id);
  const patched = await patch.patchStatus(options());
  assert.equal(patched.patchState, 'patched');
  assert.equal(patched.staleState, null);
});

test('可清理的残留被写命令拒绝时，原因说明记录属于另一个安装包，不再误报为“摘要未登记”', async t => {
  const { options, asarPath, backup, state, oldCandidateDir } = await upgradedInstall(t);
  const before = await readAll([asarPath, backup, state]);
  const refused = [
    await patch.patchPrepare({ ...options(), outDir: join(await scratchDir(t, 'lo-stale-wording-'), 'candidate') }),
    await patch.patchApply({ ...options(), candidateDir: oldCandidateDir }),
    await patch.patchRestore(options()),
  ];
  for (const result of refused) {
    assert.equal(result.ok, false);
    assert.equal(result.code, 'digest_mismatch', '退出码分类不变');
    // 记录里的原版摘要本身已登记，选档失败是因为记录属于旧包：不能沿用 selectProfile 的“未登记该原包摘要”，那会把用户引向等待适配而不是清理。
    assert.doesNotMatch(result.reason, /未登记该原包摘要/);
    assert.match(result.reason, /补丁状态记录属于另一个安装包（记录 4\.1\.2\.11125）/);
    assert.match(result.reason, /当前安装的 4\.2\.0\.11320 是已登记原版/);
    assert.match(result.reason, /先执行 forget 清理（默认预演，加 --yes 删除），再重新/);
    assert.equal(result.staleState.cleanupAvailable, true);
  }
  assert.match(refused[1].reason, /^目标包不匹配（准备后被升级或其它工具修改）：补丁状态记录属于另一个安装包/, 'apply 保留自己的前缀');
  assert.deepEqual(await readAll([asarPath, backup, state]), before, '拒绝不改动任何文件');
});

test('备份与状态记录的原包不符时，forget 把备份和它的状态记录一起保留并报人工核对', async t => {
  const { options, asarPath, backup, state } = await upgradedInstall(t);
  const tampered = Buffer.concat([await readFile(backup), Buffer.from('tampered')]);
  await writeFile(backup, tampered);
  const before = await readAll([asarPath, backup, state]);
  const status = await patch.patchStatus(options());
  assert.equal(status.staleState.backup.matchesRecorded, false);

  const plan = await patch.patchForget(options());
  assert.equal(plan.ok, false);
  assert.equal(plan.code, 'digest_mismatch');
  assert.equal(plan.dryRun, true);
  assert.deepEqual(plan.wouldRemove, []);
  assert.deepEqual(plan.wouldKeep.map(item => item.path), [backup, state]);
  for (const item of plan.wouldKeep) assert.match(item.reason, /人工核对/);

  const done = await patch.patchForget({ ...options(), yes: true });
  assert.equal(done.ok, false);
  assert.equal(done.code, 'digest_mismatch');
  assert.deepEqual(done.removed, []);
  assert.deepEqual(done.kept.map(item => item.path), [backup, state]);
  assert.deepEqual(await readAll([asarPath, backup, state]), before, '摘要不符的备份、证明它不符的状态记录与当前包都原样保留');

  const after = await patch.patchStatus(options());
  assert.equal(after.supported, true);
  assert.equal(after.patchState, 'original');
  assert.equal(after.staleState.kind, 'stale_state', '记录还在，不会降级成可删的孤儿备份');
  assert.equal(after.staleState.backup.matchesRecorded, false);
  assert.equal(after.staleState.cleanupAvailable, true);
});

test('当前包、状态记录、备份分属三个已登记原包时，原样重复预演与确认都不会把误配备份当成可删的孤儿备份', async t => {
  const a = packageAt('a', OLDER_VERSION, 1);
  const b = packageAt('b', NEWER_VERSION, 1);
  const c = packageAt('c', '4.2.1.11400', 1);
  const profiles = [a.profile, b.profile, c.profile];
  const target = await installDir(t, { profiles });
  await target.install(a);
  const candidateDir = join(await scratchDir(t, 'lo-stale-a-candidate-'), 'candidate');
  assert.equal((await patch.patchPrepare({ ...target.options(), outDir: candidateDir })).ok, true);
  assert.equal((await patch.patchApply({ ...target.options(), candidateDir })).ok, true);
  // 备份被另一个包的原版顶替，随后安装目录换成 B；没有人做过人工核对。
  await writeFile(target.backup, c.original);
  await target.install(b);
  const paths = [target.asarPath, target.backup, target.state];
  const before = await readAll(paths);

  const status = await patch.patchStatus(target.options());
  assert.equal(status.staleState.kind, 'stale_state');
  assert.equal(status.staleState.recordedProfileId, a.profile.id);
  assert.equal(status.staleState.backup.matchesRecorded, false);
  assert.equal(status.staleState.cleanupAvailable, true);

  // 同一份输入原样重复：预演、确认、再预演、再确认，结论不变。
  const rounds = [
    [await patch.patchForget(target.options()), 'wouldKeep', 'wouldRemove'],
    [await patch.patchForget({ ...target.options(), yes: true }), 'kept', 'removed'],
    [await patch.patchForget(target.options()), 'wouldKeep', 'wouldRemove'],
    [await patch.patchForget({ ...target.options(), yes: true }), 'kept', 'removed'],
  ];
  for (const [result, keptKey, removedKey] of rounds) {
    assert.equal(result.ok, false);
    assert.equal(result.code, 'digest_mismatch');
    assert.deepEqual(result[removedKey], []);
    assert.deepEqual(result[keptKey].map(item => item.path), [target.backup, target.state]);
  }
  assert.deepEqual(await readAll(paths), before, '两次确认后误配备份、它的状态记录与当前包逐字节不变');
  assert.equal((await patch.patchStatus(target.options())).staleState.kind, 'stale_state');

  // 人工核对后删掉误配备份，状态记录才会被清掉。
  await rm(target.backup);
  const cleaned = await patch.patchForget({ ...target.options(), yes: true });
  assert.equal(cleaned.ok, true, cleaned.reason);
  assert.deepEqual(cleaned.removed, [target.state]);
  assert.equal(await exists(target.state), false);
  assert.equal((await patch.patchStatus(target.options())).staleState, null);

  // 同一份备份在确实没有状态记录时，仍是可清理的孤儿备份。
  const orphan = await installDir(t, { profiles });
  await orphan.install(b);
  await writeFile(orphan.backup, c.original);
  assert.equal((await patch.patchStatus(orphan.options())).staleState.kind, 'orphan_backup');
  const orphanDone = await patch.patchForget({ ...orphan.options(), yes: true });
  assert.equal(orphanDone.ok, true, orphanDone.reason);
  assert.deepEqual(orphanDone.removed, [orphan.backup]);
  assert.equal(await exists(orphan.backup), false);
});

test('新版原包尚未登记档案时拒绝清理并提示等待适配', async t => {
  const { options, backup, state, asarPath } = await upgradedInstall(t, { newerRegistered: false });
  const before = await readAll([backup, state, asarPath]);
  const status = await patch.patchStatus(options());
  assert.equal(status.supported, false);
  assert.equal(status.staleState.kind, 'stale_state');
  assert.equal(status.staleState.cleanupAvailable, false);
  assert.match(status.staleState.reason, /未登记|适配/);
  const refused = await patch.patchForget({ ...options(), yes: true });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'unsupported_package');
  assert.deepEqual(await readAll([backup, state, asarPath]), before);
});

test('当前 app.asar 不属于任何已登记原版时拒绝清理；同版本被外部改写仍按冲突处理', async t => {
  const older = packageAt('old', OLDER_VERSION, 3);
  const newer = packageAt('new', NEWER_VERSION, 1);

  // 新版 exe 配上被改写的 asar：不是已登记原版，也没有补丁版记录，拒绝清理。
  const upgraded = await upgradedInstall(t);
  const foreign = Buffer.concat([await readFile(upgraded.asarPath), Buffer.from('foreign')]);
  await writeFile(upgraded.asarPath, foreign);
  const before = await readAll([upgraded.backup, upgraded.state, upgraded.asarPath]);
  const refused = await patch.patchForget({ ...upgraded.options(), yes: true });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'digest_mismatch');
  assert.deepEqual(await readAll([upgraded.backup, upgraded.state, upgraded.asarPath]), before);

  // 同版本下 asar 被外部改写：真冲突，不提供清理。
  const same = await installDir(t, { profiles: [newer.profile, older.profile] });
  await same.install(older);
  const candidateDir = join(await scratchDir(t, 'lo-stale-same-candidate-'), 'candidate');
  await patch.patchPrepare({ ...same.options(), outDir: candidateDir });
  await patch.patchApply({ ...same.options(), candidateDir });
  await writeFile(same.asarPath, foreign);
  const conflict = await patch.patchStatus(same.options());
  assert.equal(conflict.supported, false);
  assert.equal(conflict.patchState, 'conflict');
  assert.equal(conflict.staleState.cleanupAvailable, false);
  const kept = await patch.patchForget({ ...same.options(), yes: true });
  assert.equal(kept.ok, false);
  assert.equal(kept.code, 'digest_mismatch');
  assert.equal(await exists(same.state), true);
  assert.equal(await exists(same.backup), true);
});

test('同版本卸载重装留下的状态不算残留：不提供清理，现有 apply 可直接使用', async t => {
  const { options, backup, state, older, install, oldCandidateDir } = await upgradedInstall(t);
  await install(older);
  const status = await patch.patchStatus(options());
  assert.equal(status.supported, true);
  assert.equal(status.patchState, 'original');
  assert.equal(status.staleState, null);
  const refused = await patch.patchForget({ ...options(), yes: true });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'no_stale_state');
  assert.equal(await exists(state), true);
  assert.equal(await exists(backup), true);
  const applied = await patch.patchApply({ ...options(), candidateDir: oldCandidateDir });
  assert.equal(applied.ok, true, applied.reason);
});

test('只剩备份没有状态时识别为孤儿备份：已登记原版的备份纳入清理，未登记的保留', async t => {
  const { options, backup, state, newer, older } = await upgradedInstall(t);
  await rm(state);
  const status = await patch.patchStatus(options());
  assert.equal(status.supported, true);
  assert.equal(status.patchState, 'original');
  assert.equal(status.staleState.kind, 'orphan_backup');
  assert.equal(status.staleState.cleanupAvailable, true);

  // 现有 apply 会被这份备份挡住，所以它必须能被清理。
  const candidateDir = join(await scratchDir(t, 'lo-stale-orphan-candidate-'), 'candidate');
  await patch.patchPrepare({ ...options(), outDir: candidateDir });
  const blocked = await patch.patchApply({ ...options(), candidateDir });
  assert.equal(blocked.ok, false);
  assert.match(blocked.reason, /已有备份摘要与原版不符/);

  const done = await patch.patchForget({ ...options(), yes: true });
  assert.equal(done.ok, true, done.reason);
  assert.deepEqual(done.removed, [backup]);
  assert.equal(await exists(backup), false);
  const applied = await patch.patchApply({ ...options(), candidateDir });
  assert.equal(applied.ok, true, applied.reason);

  // 摘要不属于任何已登记原版的备份不自动删除。
  const other = await installDir(t, { profiles: [newer.profile, older.profile] });
  await other.install(older);
  const otherCandidate = join(await scratchDir(t, 'lo-stale-other-candidate-'), 'candidate');
  await patch.patchPrepare({ ...other.options(), outDir: otherCandidate });
  await patch.patchApply({ ...other.options(), candidateDir: otherCandidate });
  await rm(other.state);
  await writeFile(other.backup, Buffer.from('unrecognized backup content'));
  await other.install(newer);
  const unrecognized = await patch.patchStatus(other.options());
  assert.equal(unrecognized.staleState.kind, 'orphan_backup');
  assert.equal(unrecognized.staleState.cleanupAvailable, false);
  const refused = await patch.patchForget({ ...other.options(), yes: true });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'digest_mismatch');
  assert.equal(await exists(other.backup), true);
});

test('备份位置被同名目录占着时，status 与清理预演都返回需人工核对的结构化结果，不抛系统错误', async t => {
  // 没有状态记录：当前是已登记原版，备份位置读不了。
  const newer = packageAt('new', NEWER_VERSION, 1);
  const older = packageAt('old', OLDER_VERSION, 3);
  const bare = await installDir(t, { profiles: [newer.profile, older.profile] });
  await bare.install(newer);
  await mkdir(bare.backup);
  const bareAsar = await readFile(bare.asarPath);
  const status = await patch.patchStatus(bare.options());
  assert.equal(status.ok, true);
  assert.equal(status.patchState, 'original');
  assert.equal(status.backup.exists, true);
  assert.equal(status.backup.unreadable, true);
  assert.equal(status.staleState.kind, 'orphan_backup');
  assert.equal(status.staleState.backup.exists, true);
  assert.equal(status.staleState.backup.unreadable, true);
  assert.equal(status.staleState.cleanupAvailable, false);
  assert.match(status.staleState.reason, /无法读取[\s\S]*人工核对/);
  const barePlan = await patch.patchForget(bare.options());
  assert.equal(barePlan.ok, false);
  assert.equal(barePlan.code, 'digest_mismatch');
  assert.equal(barePlan.dryRun, undefined, '没有给出可执行的计划');
  const bareDone = await patch.patchForget({ ...bare.options(), yes: true });
  assert.equal(bareDone.ok, false);
  assert.equal(bareDone.code, 'digest_mismatch');
  assert.equal((await stat(bare.backup)).isDirectory(), true, '目录原样保留');
  assert.deepEqual(await readFile(bare.asarPath), bareAsar, '不碰安装包');

  // 升级后的残留：旧备份被换成同名目录，状态记录还在。
  const upgraded = await upgradedInstall(t);
  await rm(upgraded.backup);
  await mkdir(upgraded.backup);
  const [asarBefore, stateBefore] = await readAll([upgraded.asarPath, upgraded.state]);
  const stale = await patch.patchStatus(upgraded.options());
  assert.equal(stale.ok, true);
  assert.equal(stale.supported, true, '备份读不了不改变“当前包是已登记原版”的结论');
  assert.equal(stale.patchState, 'original');
  assert.equal(stale.staleState.kind, 'stale_state');
  assert.equal(stale.staleState.backup.exists, true);
  assert.equal(stale.staleState.backup.unreadable, true);
  assert.equal(stale.backup.unreadable, true);
  const stalePlan = await patch.patchForget(upgraded.options());
  assert.equal(stalePlan.ok, false);
  assert.equal(stalePlan.code, 'digest_mismatch');
  assert.deepEqual(stalePlan.wouldRemove, []);
  assert.deepEqual(stalePlan.wouldKeep.map(item => item.path), [upgraded.backup, upgraded.state]);
  assert.match(stalePlan.wouldKeep[0].reason, /无法读取[\s\S]*人工核对/);
  const staleDone = await patch.patchForget({ ...upgraded.options(), yes: true });
  assert.equal(staleDone.ok, false);
  assert.equal(staleDone.code, 'digest_mismatch');
  assert.deepEqual(staleDone.removed, []);
  assert.deepEqual(staleDone.kept.map(item => item.path), [upgraded.backup, upgraded.state]);
  assert.equal((await stat(upgraded.backup)).isDirectory(), true, '目录原样保留');
  assert.deepEqual(await readFile(upgraded.state), stateBefore, '状态记录不动');
  assert.deepEqual(await readFile(upgraded.asarPath), asarBefore, '不碰安装包');

  // 备份位置空出来之后，状态记录照常可以清理：“不存在”与“存在但读不了”是两种结论。
  await rm(upgraded.backup, { recursive: true });
  const cleaned = await patch.patchForget({ ...upgraded.options(), yes: true });
  assert.equal(cleaned.ok, true, cleaned.reason);
  assert.deepEqual(cleaned.removed, [upgraded.state]);
});

test('历史格式 1 状态的跨版本残留同样识别', async t => {
  const { options, state, newer } = await upgradedInstall(t);
  const legacy = JSON.parse(await readFile(state, 'utf8'));
  delete legacy.profileId; delete legacy.platform;
  legacy.formatVersion = 1;
  await writeFile(state, JSON.stringify(legacy));
  const status = await patch.patchStatus(options());
  assert.equal(status.supported, true);
  assert.equal(status.profileId, newer.profile.id);
  assert.equal(status.staleState.kind, 'stale_state');
  assert.equal(status.staleState.recordedProfileId, null);
  assert.equal(status.staleState.cleanupAvailable, true);
});

test('CLI：forget 列入用法，缺少目标按用法错误退出', async t => {
  const errors = [];
  t.mock.method(console, 'error', line => errors.push(line));
  assert.equal(await patch.main(['forget']), EXIT_CODES.usage);
  assert.equal(await patch.main(['bogus', '--target', 'unused']), EXIT_CODES.usage);
  assert.match(errors.join('\n'), /forget/);
});
