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

test('备份与状态记录的原包不符时，forget 只删状态并保留备份报人工核对，之后按孤儿备份继续提示', async t => {
  const { options, backup, state } = await upgradedInstall(t);
  const tampered = Buffer.concat([await readFile(backup), Buffer.from('tampered')]);
  await writeFile(backup, tampered);
  const status = await patch.patchStatus(options());
  assert.equal(status.staleState.backup.matchesRecorded, false);

  const plan = await patch.patchForget(options());
  assert.equal(plan.ok, false);
  assert.equal(plan.code, 'digest_mismatch');
  assert.equal(plan.dryRun, true);
  assert.deepEqual(plan.wouldRemove, [state]);
  assert.equal(plan.wouldKeep.length, 1);
  assert.equal(plan.wouldKeep[0].path, backup);
  assert.match(plan.wouldKeep[0].reason, /人工核对/);
  assert.equal(await exists(state), true, '预演不改动任何文件');

  const done = await patch.patchForget({ ...options(), yes: true });
  assert.equal(done.ok, false);
  assert.equal(done.code, 'digest_mismatch');
  assert.deepEqual(done.removed, [state]);
  assert.deepEqual(done.kept.map(item => item.path), [backup]);
  assert.equal(await exists(state), false);
  assert.deepEqual(await readFile(backup), tampered, '摘要不符的备份原样保留');

  const after = await patch.patchStatus(options());
  assert.equal(after.supported, true);
  assert.equal(after.patchState, 'original');
  assert.equal(after.staleState.kind, 'orphan_backup');
  assert.equal(after.staleState.cleanupAvailable, false, '摘要不属于任何已登记原版，不自动删除');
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
