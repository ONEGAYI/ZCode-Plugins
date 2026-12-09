#!/usr/bin/env node
// 重建 vendor/conversation-wire.js：从 zai-org/ZCode 公开源码的固定提交构建官方 V4 topic 帧组装器、
// 编码器与会话帧／历史页 schema，并生成来源清单 vendor/conversation-wire.sources.json。
//
// 构建：
//   node vendor-build/conversation-wire.mjs --source-root <上游源码根> --ref <40 位提交号> --toolchain <含 esbuild 与 zod 的目录> [--out <产物路径>] [--manifest <清单路径>]
// 只读核对：
//   node vendor-build/conversation-wire.mjs --check [--source-root <上游源码根>] [--toolchain <工具链目录>]
//   不带 --source-root 只核对清单与现有产物；带 --source-root 追加逐个输入核对；再带 --toolchain 追加内存重建比对。
//
// 约定：
// - 源码树只读。入口垫片（conversation-wire.entry.ts）经 stdin 送入，相对路径以 --source-root 为基准；
//   源码树里不新增文件，也不安装依赖。
// - 工具链独立。esbuild 与 zod 从 --toolchain 下的 node_modules 解析（esbuild nodePaths）；esbuild 版本必须是
//   ESBUILD_VERSION，zod 版本必须等于源码 packages/shared/package.json 声明的精确版本。
// - 清单输入按 git blob 字节登记：先把文件内容做 CRLF→LF 归一化，再算 bytes、sha256 与 gitBlobSha1，
//   LF 与 CRLF 检出得到同一结果；产物的 outputBytes／outputSha256 同样按 LF 字节。
// - 本脚本不进 npm test（测试环境没有工具链）；清单自洽由 tests/vendor-conversation-wire.test.mjs 覆盖。
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';

const here = dirname(fileURLToPath(import.meta.url));
const SOURCE_REPOSITORY = 'https://github.com/zai-org/ZCode';
const FIRST_PARTY_PREFIX = 'packages/shared/src/';
const ESBUILD_VERSION = '0.28.2';
const TARGET = 'node24';
const ENTRY_FILE = join(here, 'conversation-wire.entry.ts');
const ENTRY_SOURCEFILE = 'conversation-wire.entry.ts';
const ENTRY_RELATIVE = 'vendor-build/conversation-wire.entry.ts';
const MANIFEST_NAME = 'conversation-wire.sources.json';
const DEFAULT_OUT = join(here, '..', 'vendor', 'conversation-wire.js');
const USAGE = '用法见文件头注释：构建需 --source-root、--ref、--toolchain；只读核对用 --check。';

class Failure extends Error {}
const toPosix = value => value.split(sep).join('/');
const byCodePoint = (left, right) => (left < right ? -1 : 1);
const sha256Hex = buffer => createHash('sha256').update(buffer).digest('hex');
// 与 git hash-object 相同的 blob 标识：sha1("blob " + 字节数 + "\0" + 字节)，不依赖 .git。
const gitBlobSha1 = buffer => createHash('sha1').update(`blob ${buffer.length}\0`).update(buffer).digest('hex');
const normalizeLf = buffer => Buffer.from(buffer.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');
const describeInput = blob => ({ bytes: blob.length, sha256: sha256Hex(blob), gitBlobSha1: gitBlobSha1(blob) });

const renderBanner = (ref, zodVersion) => [
  `// Generated from zai-org/ZCode ${ref}; Apache-2.0, see LICENSE-ZCode and NOTICE-ZCode-current.md.`,
  `// Includes zod ${zodVersion} (MIT), see LICENSE-zod. Protocol source is unchanged.`,
].join('\n');
const bannerRefOf = text => /^\/\/ Generated from zai-org\/ZCode ([0-9a-f]{40});/m.exec(text)?.[1] ?? null;
const readEntryExports = source => [...source.matchAll(/^export \{ (\w+) \} from "[^"]+";$/gm)].map(match => match[1]);

async function loadToolchain(toolchain, sourceRoot) {
  const nodeModules = join(toolchain, 'node_modules');
  const require = createRequire(join(toolchain, 'package.json'));
  let esbuild;
  try { esbuild = require('esbuild'); } catch { throw new Failure(`工具链目录解析不到 esbuild：${toPosix(nodeModules)}`); }
  if (esbuild.version !== ESBUILD_VERSION) throw new Failure(`esbuild 版本不符：要求 ${ESBUILD_VERSION}，工具链为 ${esbuild.version}`);
  let zodPackage;
  try { zodPackage = JSON.parse(await readFile(join(nodeModules, 'zod', 'package.json'), 'utf8')); }
  catch { throw new Failure(`工具链目录解析不到 zod：${toPosix(join(nodeModules, 'zod'))}`); }
  const declared = JSON.parse(await readFile(join(sourceRoot, 'packages', 'shared', 'package.json'), 'utf8')).dependencies?.zod;
  if (zodPackage.version !== declared) throw new Failure(`zod 版本不符：源码声明 ${declared}，工具链为 ${zodPackage.version}；按声明版本安装后重试`);
  return { esbuild, nodeModules, zodDir: join(nodeModules, 'zod'), zodVersion: zodPackage.version };
}

// 构建并组装清单；只调用 esbuild 的内存输出（write:false），写盘由调用方决定。
async function buildWire({ sourceRoot, ref, toolchain, outFile }) {
  const { esbuild, nodeModules, zodDir, zodVersion } = await loadToolchain(toolchain, sourceRoot);
  const entry = normalizeLf(await readFile(ENTRY_FILE)).toString('utf8');
  const entryExports = readEntryExports(entry);
  const banner = renderBanner(ref, zodVersion);
  // 构建选项全部显式写出。经逐项扰动核实，会改变产物字节的是 format、charset、treeShaking、minify 与 banner；
  // 入口语句顺序、入口承载方式（stdin 或真实文件）、输入行尾、tsconfig 是否被读取、platform、legalComments、
  // target（node24 与 es2024）与 absWorkingDir 都不影响。
  const result = await esbuild.build({
    absWorkingDir: sourceRoot,
    stdin: { contents: entry, resolveDir: sourceRoot, sourcefile: ENTRY_SOURCEFILE, loader: 'ts' },
    outfile: outFile,
    bundle: true,
    write: false,
    metafile: true,
    format: 'esm',
    platform: 'node',
    target: TARGET,
    charset: 'ascii',
    legalComments: 'eof',
    treeShaking: true,
    minify: true,
    splitting: false,
    sourcemap: false,
    external: [],
    resolveExtensions: ['.tsx', '.ts', '.jsx', '.js', '.css', '.json'],
    nodePaths: [nodeModules],
    logLevel: 'silent',
    banner: { js: banner },
  });
  if (result.outputFiles.length !== 1) throw new Failure(`esbuild 输出文件数不是 1：${result.outputFiles.length}`);
  const text = result.outputFiles[0].text;
  if (text.includes('\r')) throw new Failure('esbuild 输出含回车符，与登记口径（LF）不符');
  const output = Buffer.from(text, 'utf8');
  const exported = Object.values(result.metafile.outputs).flatMap(item => item.exports ?? []).sort(byCodePoint);
  if (!isDeepStrictEqual(exported, [...entryExports].sort(byCodePoint))) throw new Failure(`导出面与入口垫片不符：${exported.join(', ')}`);

  const inputs = {};
  const outside = [];
  const zodPrefix = `${toPosix(zodDir).toLowerCase()}/`;
  for (const key of Object.keys(result.metafile.inputs)) {
    const absolute = resolve(sourceRoot, key);
    const rel = toPosix(relative(sourceRoot, absolute));
    if (rel === ENTRY_SOURCEFILE || toPosix(absolute).toLowerCase().startsWith(zodPrefix)) continue;
    if (!rel.startsWith(FIRST_PARTY_PREFIX) || rel.includes('/node_modules/')) { outside.push(rel); continue; }
    inputs[rel] = describeInput(normalizeLf(await readFile(absolute)));
  }
  if (outside.length) throw new Failure(`出现清单范围之外（非第一方源码、非 zod）的输入：${outside.join('、')}`);

  const manifest = {
    sourceRepository: SOURCE_REPOSITORY,
    ref,
    entryExports,
    build: {
      esbuild: esbuild.version,
      target: TARGET,
      format: 'esm',
      platform: 'node',
      charset: 'ascii',
      legalComments: 'eof',
      treeShaking: true,
      minify: true,
      sourceModified: false,
      entry: ENTRY_RELATIVE,
      entryInput: { via: 'stdin', resolveDir: 'source-root', loader: 'ts' },
      tsconfig: 'auto',
      nodePaths: ['<toolchain>/node_modules'],
      banner,
    },
    dependencies: [{ name: 'zod', version: zodVersion, license: 'MIT', licenseFile: 'LICENSE-zod' }],
    licenses: ['LICENSE-ZCode', 'NOTICE-ZCode-current.md'],
    inputs: Object.fromEntries(Object.entries(inputs).sort(([left], [right]) => byCodePoint(left, right))),
    outputBytes: output.length,
    outputSha256: sha256Hex(output),
  };
  return { text, manifest };
}

const HEX40 = /^[0-9a-f]{40}$/, HEX64 = /^[0-9a-f]{64}$/;
const isPositiveInteger = value => Number.isInteger(value) && value > 0;

function manifestShapeProblems(manifest) {
  const problems = [];
  if (!HEX40.test(manifest?.ref ?? '')) problems.push('ref 不是 40 位十六进制提交号');
  const inputs = manifest?.inputs;
  if (!inputs || typeof inputs !== 'object') problems.push('缺少 inputs');
  else {
    for (const [key, entry] of Object.entries(inputs)) {
      if (!HEX40.test(entry?.gitBlobSha1 ?? '')) problems.push(`inputs[${key}].gitBlobSha1 不是 40 位十六进制`);
      if (!HEX64.test(entry?.sha256 ?? '')) problems.push(`inputs[${key}].sha256 不是 64 位十六进制`);
      if (!isPositiveInteger(entry?.bytes)) problems.push(`inputs[${key}].bytes 不是正整数`);
    }
  }
  if (!HEX64.test(manifest?.outputSha256 ?? '')) problems.push('outputSha256 不是 64 位十六进制');
  if (!isPositiveInteger(manifest?.outputBytes)) problems.push('outputBytes 不是正整数');
  return problems;
}

async function readArtifact(out) {
  try { return normalizeLf(await readFile(out)); }
  catch (error) { throw new Failure(`读不到现有产物：${error.message}`); }
}

async function runCheck({ sourceRoot, toolchain, out, manifestPath }) {
  let manifest;
  try { manifest = JSON.parse(await readFile(manifestPath, 'utf8')); }
  catch (error) { throw new Failure(`读不到清单：${error.message}`); }
  const problems = manifestShapeProblems(manifest).map(problem => `清单：${problem}`);
  const artifact = await readArtifact(out);
  const report = { mode: 'check', ref: manifest?.ref ?? null, out: toPosix(out), manifest: toPosix(manifestPath), ok: true };

  const output = { bytes: artifact.length, sha256: sha256Hex(artifact), bannerRef: bannerRefOf(artifact.toString('utf8')) };
  report.output = output;
  if (output.sha256 !== manifest.outputSha256) problems.push('产物：SHA-256 与清单 outputSha256 不一致');
  if (output.bytes !== manifest.outputBytes) problems.push('产物：字节数与清单 outputBytes 不一致');
  if (output.bannerRef !== manifest.ref) problems.push('产物：banner 提交号与清单 ref 不一致');

  if (!sourceRoot) report.inputs = 'skipped（未提供 --source-root）';
  else {
    const mismatches = [];
    for (const [key, entry] of Object.entries(manifest.inputs ?? {})) {
      let blob;
      try { blob = normalizeLf(await readFile(join(sourceRoot, key))); }
      catch { mismatches.push(`${key}（文件缺失）`); continue; }
      if (!isDeepStrictEqual(describeInput(blob), { bytes: entry.bytes, sha256: entry.sha256, gitBlobSha1: entry.gitBlobSha1 })) mismatches.push(key);
    }
    report.inputs = { checked: Object.keys(manifest.inputs ?? {}).length, mismatches };
    problems.push(...mismatches.map(key => `输入不符：${key}`));
  }

  if (!sourceRoot || !toolchain) report.rebuild = `skipped（未提供 ${sourceRoot ? '--toolchain' : '--source-root 与 --toolchain'}）`;
  else {
    const rebuilt = await buildWire({ sourceRoot, ref: manifest.ref, toolchain, outFile: out });
    const artifactMatched = rebuilt.text === artifact.toString('utf8');
    const manifestMatched = isDeepStrictEqual(rebuilt.manifest, manifest);
    report.rebuild = { artifactMatched, manifestMatched };
    if (!artifactMatched) problems.push('内存重建的产物与现有产物不一致');
    if (!manifestMatched) problems.push('内存重建的清单与现有清单不一致');
  }

  report.ok = problems.length === 0;
  report.problemCount = problems.length;
  report.problems = problems.slice(0, 20);
  return report;
}

async function main(argv) {
  const { values } = parseArgs({ args: argv, options: {
    'source-root': { type: 'string' }, ref: { type: 'string' }, toolchain: { type: 'string' },
    out: { type: 'string' }, manifest: { type: 'string' }, check: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) { console.log(USAGE); return 0; }
  const out = resolve(values.out ?? DEFAULT_OUT);
  const manifestPath = resolve(values.manifest ?? join(dirname(out), MANIFEST_NAME));
  const sourceRoot = values['source-root'] ? resolve(values['source-root']) : undefined;
  const toolchain = values.toolchain ? resolve(values.toolchain) : undefined;

  if (values.check) {
    const report = await runCheck({ sourceRoot, toolchain, out, manifestPath });
    console.log(JSON.stringify(report, null, 2));
    return report.ok ? 0 : 1;
  }
  if (!sourceRoot || !values.ref || !toolchain) throw new Failure(`构建参数不全。${USAGE}`);
  if (!HEX40.test(values.ref)) throw new Failure('--ref 必须是 40 位十六进制提交号');
  const { text, manifest } = await buildWire({ sourceRoot, ref: values.ref, toolchain, outFile: out });
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, text);
  await mkdir(dirname(manifestPath), { recursive: true });
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(JSON.stringify({ mode: 'build', ref: values.ref, out: toPosix(out), manifest: toPosix(manifestPath), bytes: manifest.outputBytes, sha256: manifest.outputSha256, inputs: Object.keys(manifest.inputs).length, esbuild: manifest.build.esbuild, zod: manifest.dependencies[0].version }, null, 2));
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, error => {
    console.error(error instanceof Failure ? error.message : `重建失败：${error?.stack ?? error}`);
    process.exitCode = 2;
  });
}
