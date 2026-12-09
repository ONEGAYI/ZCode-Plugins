#!/usr/bin/env node
// 重建 vendor/conversation-wire.js：从 zai-org/ZCode 公开源码的固定提交构建官方 V4 topic 帧组装器、
// 编码器与会话帧／历史页 schema，并生成来源清单 vendor/conversation-wire.sources.json。
//
// 构建：
//   node vendor-build/conversation-wire.mjs --source-root <上游源码根> --ref <40 位提交号> --toolchain <含 esbuild 与 zod 的目录> [--out <产物路径>] [--manifest <清单路径>]
//   源码根在 Git 仓库内时，--ref 必须能解析到提交，且每个输入的 blob 标识都等于该提交下同一路径的 blob，清单记 sourceVerified: "git"。
//   源码根不在 Git 仓库内（例如导出目录）时无法证明内容属于该提交：默认拒绝，加 --allow-unverified-source 才继续，清单记 sourceVerified: "unverified"。
// 只读核对：
//   node vendor-build/conversation-wire.mjs --check [--source-root <上游源码根>] [--toolchain <工具链目录>]
//   不带 --source-root 只核对清单与现有产物，提交来源记为未核实；带 --source-root 追加逐个输入核对，源码根在 Git 仓库内时
//   另把清单里的 blob 标识与该提交对照，对照不了就如实报告未核实；再带 --toolchain 追加内存重建比对。
//   重建比对不计 build.sourceVerified：它记录清单生成时能否对照提交，导出目录上重建必然记 unverified；
//   本次有没有核实看 sourceVerified，标记是否不同看 rebuild.sourceVerifiedDiffers。
//
// 约定：
// - 源码树只读。入口垫片（conversation-wire.entry.ts）经 stdin 送入，相对路径以 --source-root 为基准；
//   源码树里不新增文件，也不安装依赖。
// - 工具链独立。esbuild 与 zod 从 --toolchain 下的 node_modules 解析（esbuild nodePaths）；esbuild 版本必须是
//   ESBUILD_VERSION，zod 版本必须等于源码 packages/shared/package.json 声明的精确版本。
// - 清单输入按 git blob 字节登记：先把文件内容做 CRLF→LF 归一化，再算 bytes、sha256 与 gitBlobSha1，
//   LF 与 CRLF 检出得到同一结果；产物的 outputBytes／outputSha256 同样按 LF 字节。
// - 本脚本不进 npm test（测试环境没有工具链）；清单自洽与来源核对由 tests/vendor-conversation-wire.test.mjs
//   与 tests/vendor-build-source.test.mjs 覆盖，后者用临时 Git 仓库。
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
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

export class Failure extends Error {}
const toPosix = value => value.split(sep).join('/');
const byCodePoint = (left, right) => (left < right ? -1 : 1);
export const sha256Hex = buffer => createHash('sha256').update(buffer).digest('hex');
// 与 git hash-object 相同的 blob 标识：sha1("blob " + 字节数 + "\0" + 字节)，不依赖 .git。
const gitBlobSha1 = buffer => createHash('sha1').update(`blob ${buffer.length}\0`).update(buffer).digest('hex');
const normalizeLf = buffer => Buffer.from(buffer.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');
const describeInput = blob => ({ bytes: blob.length, sha256: sha256Hex(blob), gitBlobSha1: gitBlobSha1(blob) });

// 提交来源：--ref 只是一个标签，源码树的内容是否属于该提交要另行对照。
// 源码根在 Git 仓库内时，解析 ref 并取该提交下全部路径的 blob 标识；不在时如实返回未核实。
const runGit = async (cwd, args) => {
  try {
    return (await promisify(execFile)('git', args, { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 })).stdout;
  } catch (error) { throw new Failure(`git ${args[0]} 失败：${String(error?.stderr ?? error?.message ?? error).trim().slice(0, 300)}`); }
};
export const UNVERIFIED_REASON = '源码根不在 Git 仓库内，无法证明内容属于 --ref 所指的提交';
export async function gitTreeAt(sourceRoot, ref) {
  let inside = true;
  try { await promisify(execFile)('git', ['rev-parse', '--git-dir'], { cwd: sourceRoot, encoding: 'utf8', windowsHide: true }); }
  catch { inside = false; }
  if (!inside) return { mode: 'unverified', reason: UNVERIFIED_REASON };
  let commit;
  try { commit = (await runGit(sourceRoot, ['rev-parse', '--verify', `${ref}^{commit}`])).trim(); }
  catch { throw new Failure(`--ref ${ref} 在源码仓库里解析不到提交`); }
  if (commit !== ref) throw new Failure(`--ref ${ref} 解析到的提交是 ${commit}，与传入值不一致`);
  const blobs = new Map();
  for (const record of (await runGit(sourceRoot, ['ls-tree', '-r', '-z', commit])).split('\0')) {
    if (!record) continue;
    const tab = record.indexOf('\t');
    const [mode, type, sha] = record.slice(0, tab).split(' ');
    if (type === 'blob') blobs.set(record.slice(tab + 1), sha);
  }
  return { mode: 'git', commit, blobs };
}
// 逐个输入必须等于该提交下同一路径的 blob（输入按 LF 归一化后的 gitBlobSha1）。
export async function verifySource({ sourceRoot, ref, inputs }) {
  const tree = await gitTreeAt(sourceRoot, ref);
  if (tree.mode !== 'git') return tree;
  const missing = [], changed = [];
  for (const [path, entry] of Object.entries(inputs)) {
    const sha = tree.blobs.get(path);
    if (sha === undefined) missing.push(path);
    else if (sha !== entry.gitBlobSha1) changed.push(path);
  }
  if (missing.length || changed.length) {
    throw new Failure(`构建输入与提交 ${ref} 不符，源码树被改动过，或 --ref 不是它的来源。提交中不存在：${missing.join('、') || '无'}；内容不同：${changed.join('、') || '无'}`);
  }
  return { mode: 'git', commit: tree.commit };
}
// 构建前的来源门禁，放在加载工具链之前：解析不到提交直接拒绝；未核实须显式允许。
export async function checkBuildSource({ sourceRoot, ref, allowUnverified }) {
  const tree = await gitTreeAt(sourceRoot, ref);
  if (tree.mode === 'git') return tree;
  if (!allowUnverified) {
    throw new Failure(`提交来源未核实：${tree.reason}。默认不构建；确需从导出目录构建时加 --allow-unverified-source，清单会记为未核实。`);
  }
  return tree;
}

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
  const verification = await verifySource({ sourceRoot, ref, inputs });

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
      // git：构建输入已逐个对照该提交的 blob；unverified：源码根不在 Git 仓库内，未证明内容属于该提交
      sourceVerified: verification.mode,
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
  // 空清单没有可核对的东西，不能因为“逐条都合法”而通过。
  const inputs = manifest?.inputs;
  if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) problems.push('inputs 缺失或不是映射');
  else if (Object.keys(inputs).length === 0) problems.push('inputs 为空，没有可核对的输入');
  else {
    for (const [key, entry] of Object.entries(inputs)) {
      if (!HEX40.test(entry?.gitBlobSha1 ?? '')) problems.push(`inputs[${key}].gitBlobSha1 不是 40 位十六进制`);
      if (!HEX64.test(entry?.sha256 ?? '')) problems.push(`inputs[${key}].sha256 不是 64 位十六进制`);
      if (!isPositiveInteger(entry?.bytes)) problems.push(`inputs[${key}].bytes 不是正整数`);
    }
  }
  if (!Array.isArray(manifest?.entryExports) || manifest.entryExports.length === 0) problems.push('entryExports 缺失或为空');
  if (!['git', 'unverified'].includes(manifest?.build?.sourceVerified)) problems.push('build.sourceVerified 不是 git 或 unverified');
  if (!HEX64.test(manifest?.outputSha256 ?? '')) problems.push('outputSha256 不是 64 位十六进制');
  if (!isPositiveInteger(manifest?.outputBytes)) problems.push('outputBytes 不是正整数');
  return problems;
}

async function readArtifact(out) {
  try { return normalizeLf(await readFile(out)); }
  catch (error) { throw new Failure(`读不到现有产物：${error.message}`); }
}

// build.sourceVerified 记录清单生成时能否对照提交，随核实环境变化：同一份源码，在 Git 检出里重建记 git，
// 在导出目录里重建记 unverified。它不是输入或产物的差异，所以重建比较时单独取出来；
// 本次有没有核实由 sourceVerification 报告，标记是否不同由 rebuild.sourceVerifiedDiffers 报告。
const withoutSourceVerified = manifest => {
  const { sourceVerified, ...build } = manifest.build ?? {};
  return { ...manifest, build };
};

// rebuild 默认是真正的内存重建；测试环境没有工具链，用例注入桩来覆盖重建比较这一段。
export async function runCheck({ sourceRoot, toolchain, out, manifestPath, rebuild = buildWire }) {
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

  // 提交来源：--ref 只是标签，逐个输入核对只说明文件与清单一致。能对照提交就把清单里的
  // blob 标识与该提交比对；对照不了就如实报告未核实，不算已核实。
  const listed = Object.keys(manifest.inputs ?? {});
  let verified = false;
  if (!sourceRoot) report.sourceVerification = 'skipped（未提供 --source-root，提交来源未核实）';
  else {
    let tree = null;
    try { tree = await gitTreeAt(sourceRoot, manifest.ref); }
    catch (error) { problems.push(`提交来源：${error.message}`); }
    if (tree?.mode === 'git') {
      const mismatched = listed.filter(path => tree.blobs.get(path) !== manifest.inputs[path].gitBlobSha1);
      report.sourceVerification = { mode: 'git', checked: listed.length, mismatched, recorded: manifest.build?.sourceVerified ?? null };
      verified = mismatched.length === 0;
      problems.push(...mismatched.map(path => `提交来源：${path} 的 blob 标识与提交 ${manifest.ref} 不符`));
    } else if (tree) {
      report.sourceVerification = { mode: 'unverified', reason: tree.reason, recorded: manifest.build?.sourceVerified ?? null };
    }
  }
  report.sourceVerified = verified;

  if (!sourceRoot || !toolchain) report.rebuild = `skipped（未提供 ${sourceRoot ? '--toolchain' : '--source-root 与 --toolchain'}）`;
  else {
    const rebuilt = await rebuild({ sourceRoot, ref: manifest.ref, toolchain, outFile: out });
    const artifactMatched = rebuilt.text === artifact.toString('utf8');
    const manifestMatched = isDeepStrictEqual(withoutSourceVerified(rebuilt.manifest), withoutSourceVerified(manifest));
    const sourceVerifiedDiffers = rebuilt.manifest.build.sourceVerified !== (manifest.build?.sourceVerified ?? null);
    report.rebuild = { artifactMatched, manifestMatched, sourceVerifiedDiffers };
    if (!artifactMatched) problems.push('内存重建的产物与现有产物不一致');
    if (!manifestMatched) problems.push('内存重建的清单与现有清单不一致（来源核实标记不计入）');
  }

  report.ok = problems.length === 0;
  report.problemCount = problems.length;
  report.problems = problems.slice(0, 20);
  return report;
}

export async function main(argv) {
  const { values } = parseArgs({ args: argv, options: {
    'source-root': { type: 'string' }, ref: { type: 'string' }, toolchain: { type: 'string' },
    out: { type: 'string' }, manifest: { type: 'string' }, check: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    'allow-unverified-source': { type: 'boolean' },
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
  // 来源门禁先于工具链：解析不到提交、或来源未核实而未显式允许时，不加载 esbuild，也不写任何文件。
  await checkBuildSource({ sourceRoot, ref: values.ref, allowUnverified: values['allow-unverified-source'] === true });
  const { text, manifest } = await buildWire({ sourceRoot, ref: values.ref, toolchain, outFile: out });
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, text);
  await mkdir(dirname(manifestPath), { recursive: true });
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(JSON.stringify({ mode: 'build', ref: values.ref, out: toPosix(out), manifest: toPosix(manifestPath), bytes: manifest.outputBytes, sha256: manifest.outputSha256, inputs: Object.keys(manifest.inputs).length, sourceVerified: manifest.build.sourceVerified, esbuild: manifest.build.esbuild, zod: manifest.dependencies[0].version }, null, 2));
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, error => {
    console.error(error instanceof Failure ? error.message : `重建失败：${error?.stack ?? error}`);
    process.exitCode = 2;
  });
}
