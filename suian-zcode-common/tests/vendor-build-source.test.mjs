import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as script from '../vendor-build/conversation-wire.mjs';

// 重建脚本的来源核对：构建源必须对应声明的提交，对照不了就明确报告未核实；
// 以及只读核对不对空清单给出成功。这里不构建，不需要工具链。
const gitReady = spawnSync('git', ['--version'], { windowsHide: true }).status === 0;
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
const commitAll = cwd => git(cwd, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'fixture');
const sha256 = text => script.sha256Hex?.(Buffer.from(text)) ?? null;

function scratch(t) {
  const root = mkdtempSync(join(tmpdir(), 'z-vendor-build-source-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

// 一个两文件的仓库：第一次提交 a.ts 与 b.ts，第二次提交改 b.ts。
function repository(t) {
  const root = scratch(t);
  mkdirSync(join(root, 'src'));
  const src = join(root, 'src');
  writeFileSync(join(src, 'a.ts'), 'export const a = 1;\n');
  writeFileSync(join(src, 'b.ts'), 'export const b = 1;\n');
  git(src, 'init', '-q');
  git(src, 'add', '-A');
  commitAll(src);
  const first = git(src, 'rev-parse', 'HEAD');
  writeFileSync(join(src, 'b.ts'), 'export const b = 2;\n');
  git(src, 'add', '-A');
  commitAll(src);
  return { root, src, head: git(src, 'rev-parse', 'HEAD'), first };
}

const inputsOf = src => ({
  'a.ts': { gitBlobSha1: git(src, 'rev-parse', 'HEAD:a.ts') },
  'b.ts': { gitBlobSha1: git(src, 'rev-parse', 'HEAD:b.ts') },
});

test('源码根在 Git 仓库内且 ref 正确：逐个输入与提交的 blob 相符，记为经 Git 核实', { skip: !gitReady }, async t => {
  const { src, head } = repository(t);
  assert.deepEqual(await script.verifySource({ sourceRoot: src, ref: head, inputs: inputsOf(src) }), { mode: 'git', commit: head });
});

test('ref 在该仓库中解析不到：拒绝，不把它写成来源', { skip: !gitReady }, async t => {
  const { src } = repository(t);
  await assert.rejects(script.verifySource({ sourceRoot: src, ref: '0'.repeat(40), inputs: inputsOf(src) }), /解析不到提交/);
  await assert.rejects(script.verifySource({ sourceRoot: src, ref: '82a618d43999f50b22115cfba5d602ec2c6b9e8b', inputs: inputsOf(src) }), /解析不到提交/);
});

test('工作树里的输入被改动、与提交不符：拒绝并列出路径', { skip: !gitReady }, async t => {
  const { src, head } = repository(t);
  writeFileSync(join(src, 'a.ts'), 'export const a = 2;\n');
  // 构建会按工作树里被改动后的文件登记 blob 标识
  const inputs = inputsOf(src);
  inputs['a.ts'].gitBlobSha1 = git(src, 'hash-object', 'a.ts');
  await assert.rejects(script.verifySource({ sourceRoot: src, ref: head, inputs }), /不符[\s\S]*a\.ts/);
});

test('ref 指向另一个提交而工作树是新内容：拒绝', { skip: !gitReady }, async t => {
  const { src, first } = repository(t);
  await assert.rejects(script.verifySource({ sourceRoot: src, ref: first, inputs: inputsOf(src) }), /不符[\s\S]*b\.ts/);
});

test('提交里不存在的路径：拒绝', { skip: !gitReady }, async t => {
  const { src, head } = repository(t);
  await assert.rejects(script.verifySource({ sourceRoot: src, ref: head, inputs: { 'zz.ts': { gitBlobSha1: '0'.repeat(40) } } }), /不存在[\s\S]*zz\.ts/);
});

test('源码根不在 Git 仓库内：返回未核实，不抛错', async t => {
  const plain = scratch(t);
  writeFileSync(join(plain, 'a.ts'), 'export const a = 1;\n');
  const result = await script.verifySource({ sourceRoot: plain, ref: '0'.repeat(40), inputs: {} });
  assert.equal(result.mode, 'unverified');
  assert.equal(result.reason, script.UNVERIFIED_REASON);
  assert.match(result.reason, /Git 仓库/);
});

test('构建：来源无法核实时默认拒绝，不加载工具链，也不写任何文件', async t => {
  const root = scratch(t);
  const out = join(root, 'out', 'wire.js'), manifest = join(root, 'out', 'wire.json');
  // 两个目录都是普通目录：没有 Git，也没有 esbuild。若放行，失败原因会是工具链而不是来源。
  await assert.rejects(script.main(['--source-root', root, '--ref', '0'.repeat(40), '--toolchain', root, '--out', out, '--manifest', manifest]), /未核实|Git 仓库/);
  assert.equal(existsSync(out), false);
  assert.equal(existsSync(manifest), false);
});

test('构建：ref 在源码仓库里解析不到时拒绝，不加载工具链', { skip: !gitReady }, async t => {
  const { root, src } = repository(t);
  const out = join(root, 'out', 'wire.js');
  await assert.rejects(script.main(['--source-root', src, '--ref', '0'.repeat(40), '--toolchain', root, '--out', out]), /解析不到提交/);
  assert.equal(existsSync(out), false);
});

test('构建：显式加 --allow-unverified-source 才从未核实的源码根继续', async t => {
  const root = scratch(t);
  const out = join(root, 'out', 'wire.js');
  await assert.rejects(script.main(['--source-root', root, '--ref', '0'.repeat(40), '--toolchain', root, '--out', out, '--allow-unverified-source']), /esbuild|zod/);
});

// 只读核对用的最小清单与产物
function checkFixture(t, mutate) {
  const root = scratch(t);
  const artifact = '// Generated from zai-org/ZCode ' + '1'.repeat(40) + '; Apache-2.0\nexport const a = 1;\n';
  const out = join(root, 'wire.js'), manifestPath = join(root, 'wire.json');
  writeFileSync(out, artifact);
  const manifest = {
    sourceRepository: 'https://github.com/zai-org/ZCode', ref: '1'.repeat(40), entryExports: ['a'],
    build: { sourceVerified: 'unverified' },
    inputs: { 'a.ts': { bytes: 14, sha256: sha256('export const a = 1;\n'), gitBlobSha1: '2'.repeat(40) } },
    outputBytes: Buffer.byteLength(artifact), outputSha256: sha256(artifact),
  };
  mutate?.(manifest);
  writeFileSync(manifestPath, JSON.stringify(manifest));
  return { out, manifestPath, root };
}

test('只读核对：空输入清单不再给出成功', async t => {
  const { out, manifestPath } = checkFixture(t, manifest => { manifest.inputs = {}; });
  const report = await script.runCheck({ out, manifestPath });
  assert.equal(report.ok, false);
  assert.ok(report.problems.some(problem => /inputs/.test(problem)), report.problems.join('\n'));
});

test('只读核对：inputs 不是对象或是数组，不给出成功', async t => {
  for (const inputs of [[], 'x', null, 42]) {
    const { out, manifestPath } = checkFixture(t, manifest => { manifest.inputs = inputs; });
    const report = await script.runCheck({ out, manifestPath });
    assert.equal(report.ok, false, String(inputs));
  }
});

test('只读核对：源码根不在 Git 仓库内时明确报告提交来源未核实', async t => {
  const { out, manifestPath, root } = checkFixture(t);
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src', 'a.ts'), 'export const a = 1;\n');
  const report = await script.runCheck({ out, manifestPath, sourceRoot: join(root, 'src') });
  assert.equal(report.sourceVerification.mode, 'unverified');
  assert.equal(report.sourceVerified, false);
});

test('只读核对：源码根在 Git 仓库内时对照声明的提交，清单里的 blob 与提交不符即不通过', { skip: !gitReady }, async t => {
  const { root, src, head } = repository(t);
  const { out, manifestPath } = checkFixture(t, manifest => {
    manifest.ref = head;
    manifest.build.sourceVerified = 'git';
    manifest.inputs = {
      'a.ts': { bytes: 21, sha256: 'f'.repeat(64), gitBlobSha1: git(src, 'rev-parse', head + ':a.ts') },
      'b.ts': { bytes: 21, sha256: 'f'.repeat(64), gitBlobSha1: '0'.repeat(40) },
    };
  });
  // 产物与清单放到仓库外，避免被当成源码
  const report = await script.runCheck({ out, manifestPath, sourceRoot: src });
  assert.equal(report.sourceVerification.mode, 'git');
  assert.deepEqual(report.sourceVerification.mismatched, ['b.ts']);
  assert.equal(report.sourceVerified, false);
  assert.equal(report.ok, false);
  assert.ok(report.problems.some(problem => /提交来源[\s\S]*b\.ts/.test(problem)));
});

test('只读核对：不带源码根时说明未核实提交来源', async t => {
  const { out, manifestPath } = checkFixture(t);
  const report = await script.runCheck({ out, manifestPath });
  assert.match(report.sourceVerification, /未核实/);
});

// 带工具链的核对会重建，这里不加载工具链：清单里的输入与源码根里的文件一致，
// 构建函数用桩代替，返回现有产物和只改了来源核实标记的清单。
function rebuildFixture(t, { recorded, rebuilt }) {
  const content = 'export const a = 1;\n';
  const { out, manifestPath, root } = checkFixture(t, manifest => {
    manifest.build.sourceVerified = recorded;
    manifest.inputs = {
      'a.ts': {
        bytes: Buffer.byteLength(content),
        sha256: sha256(content),
        gitBlobSha1: createHash('sha1').update(`blob ${Buffer.byteLength(content)}\0`).update(content).digest('hex'),
      },
    };
  });
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src', 'a.ts'), content);
  // 每次按磁盘上当前的清单与产物返回，用例改过它们后重建结果跟着变。
  const rebuild = async () => {
    const current = JSON.parse(readFileSync(manifestPath, 'utf8'));
    return { text: readFileSync(out, 'utf8'), manifest: { ...current, build: { ...current.build, sourceVerified: rebuilt } } };
  };
  return { out, manifestPath, sourceRoot: join(root, 'src'), rebuild };
}

test('只读核对带重建：源码根不在 Git 仓库内时，清单只差来源核实标记不算清单不一致', async t => {
  const { out, manifestPath, sourceRoot, rebuild } = rebuildFixture(t, { recorded: 'git', rebuilt: 'unverified' });
  const report = await script.runCheck({ out, manifestPath, sourceRoot, toolchain: 'unused', rebuild });
  assert.deepEqual(report.inputs, { checked: 1, mismatches: [] });
  assert.equal(report.sourceVerification.mode, 'unverified');
  assert.equal(report.sourceVerified, false, '本次没有对照提交，仍然如实报告未核实');
  assert.deepEqual(report.rebuild, { artifactMatched: true, manifestMatched: true, sourceVerifiedDiffers: true });
  assert.equal(report.ok, true, report.problems.join('\n'));
});

test('只读核对带重建：除来源核实标记外还有差异时，仍然报清单不一致', async t => {
  const { out, manifestPath, sourceRoot, rebuild } = rebuildFixture(t, { recorded: 'git', rebuilt: 'unverified' });
  const original = await rebuild();
  const report = await script.runCheck({
    out, manifestPath, sourceRoot, toolchain: 'unused',
    rebuild: async () => ({ ...original, manifest: { ...original.manifest, outputBytes: original.manifest.outputBytes + 1 } }),
  });
  assert.equal(report.rebuild.artifactMatched, true);
  assert.equal(report.rebuild.manifestMatched, false);
  assert.equal(report.ok, false);
  assert.ok(report.problems.some(problem => /内存重建的清单与现有清单不一致/.test(problem)), report.problems.join('\n'));
});

test('只读核对带重建：源码根在 Git 仓库内时对照提交，清单与重建相符才记为已核实', { skip: !gitReady }, async t => {
  const { src, head } = repository(t);
  const content = 'export const a = 1;\n';
  const { out, manifestPath, rebuild } = rebuildFixture(t, { recorded: 'git', rebuilt: 'git' });
  // 产物的 banner 与清单的 ref 一起换成这个仓库的提交，清单登记的产物摘要随之更新。
  const artifact = readFileSync(out, 'utf8').replace('1'.repeat(40), head);
  writeFileSync(out, artifact);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  manifest.ref = head;
  manifest.outputBytes = Buffer.byteLength(artifact);
  manifest.outputSha256 = sha256(artifact);
  manifest.inputs['a.ts'].gitBlobSha1 = git(src, 'rev-parse', head + ':a.ts');
  writeFileSync(manifestPath, JSON.stringify(manifest));
  const report = await script.runCheck({ out, manifestPath, sourceRoot: src, toolchain: 'unused', rebuild });
  assert.equal(report.sourceVerified, true);
  assert.deepEqual(report.rebuild, { artifactMatched: true, manifestMatched: true, sourceVerifiedDiffers: false });
  assert.equal(report.ok, true, report.problems.join('\n'));
});
