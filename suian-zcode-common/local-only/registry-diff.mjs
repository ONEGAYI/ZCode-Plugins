// 注册表快照差异（K33）：按键和值名比较两次全量快照的存在性、类型与原始数据，
// 区分改动、新增、删除。本模块只比较与报告，不读写注册表；写回由 registry-snapshot.ps1 -Apply
// 执行，且写回前核对当前值仍等于事后快照记录。按内容筛选只能用于定位关注项，不能作为恢复判据：
// 图标值在两个 .ico 之间变化时两次都不匹配，从 exe 改成 .ico 时又与删除无法区分。
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const SNAPSHOT_KIND = 'local-only-registry-snapshot';
const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;
const norm = (text) => String(text).toLowerCase();
// 键路径与值名是两个独立字段，都合法地可以含有 |：先按键路径、再按值名两级索引（都不区分大小写，
// 默认值的值名是空字符串）。拼接后的字符串不能唯一代表原来的二元组：(…\a, b|c) 与 (…\a|b, c) 会撞在一起。
const indexBy = (values) => {
  const index = new Map();
  for (const value of values) {
    const key = norm(value.key);
    if (!index.has(key)) index.set(key, new Map());
    index.get(key).set(norm(value.name), value);
  }
  return index;
};
const compare = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
const byKey = (x, y) => compare(norm(x.key), norm(y.key)) || compare(norm(x.name), norm(y.name));
const entry = (value) => ({ type: value.type, data: value.data });
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

// REG_QWORD 只接受 Int64 范围内的规范十进制字符串：JSON 数字经 JSON.parse 读成 Number，
// 2^53 以上的相邻值会无法区分，写回用的原值也会被舍入。
const isQWordText = (data) => {
  if (typeof data !== 'string' || !/^(0|-?[1-9]\d{0,18})$/.test(data)) return false;
  const value = BigInt(data);
  return value >= INT64_MIN && value <= INT64_MAX;
};

// 快照是磁盘外部输入；格式 1 必须显式声明 hive 与限定根，以及采集是否完整、键清单与读取失败列表。
// 缺少这些字段的快照无法证明采集完整，不能参与比较。
export function validateSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || snapshot.formatVersion !== 1 || snapshot.kind !== SNAPSHOT_KIND
    || snapshot.hive !== 'HKCU' || !Array.isArray(snapshot.roots) || !Array.isArray(snapshot.values)
    || typeof snapshot.complete !== 'boolean' || !Array.isArray(snapshot.keys) || !Array.isArray(snapshot.errors) || !Array.isArray(snapshot.truncated)
    || snapshot.roots.some((root) => typeof root?.sub !== 'string' || !Number.isInteger(root.depth))
    || snapshot.keys.some((key) => typeof key !== 'string')
    || snapshot.truncated.some((key) => typeof key !== 'string')
    || snapshot.errors.some((error) => typeof error?.key !== 'string' || typeof error?.reason !== 'string')
    || snapshot.values.some((value) => typeof value?.key !== 'string' || typeof value?.name !== 'string'
      || typeof value?.type !== 'string' || !('data' in value))) {
    throw new Error('快照格式不受支持：需要 registry-snapshot.ps1 -Out 产出的格式 1 快照');
  }
  if (snapshot.values.some((value) => value.type === 'QWord' && !isQWordText(value.data))) {
    throw new Error('快照格式不受支持：QWord 必须是 Int64 范围内的十进制字符串，不接受 JSON 数字');
  }
  return snapshot;
}

// 限定根（子树与深度）不同的两次快照不可比：差异可能只是范围不同。
export function diffSnapshots(before, after) {
  validateSnapshot(before);
  validateSnapshot(after);
  const rootsOf = (snapshot) => JSON.stringify(snapshot.roots.map((root) => [norm(root.sub), root.depth]));
  if (rootsOf(before) !== rootsOf(after)) throw new Error('快照根不一致：两次快照的限定子树或深度不同，拒绝比较');
  const beforeIndex = indexBy(before.values);
  const afterIndex = indexBy(after.values);
  const changed = [];
  const added = [];
  const removed = [];
  for (const [key, names] of beforeIndex) {
    for (const [name, b] of names) {
      const a = afterIndex.get(key)?.get(name);
      if (!a) { removed.push({ key: b.key, name: b.name, before: entry(b) }); continue; }
      if (b.type !== a.type || !same(b.data, a.data)) {
        changed.push({ key: b.key, name: b.name, before: entry(b), after: entry(a) });
      }
    }
  }
  for (const [key, names] of afterIndex) {
    for (const [name, a] of names) if (!beforeIndex.get(key)?.has(name)) added.push({ key: a.key, name: a.name, after: entry(a) });
  }
  // 键的存在性单独比较：没有任何值的空键增删、整个根消失都不会体现在值差异里。
  const beforeKeys = new Set(before.keys.map(norm));
  const afterKeys = new Set(after.keys.map(norm));
  const keysAdded = after.keys.filter((key) => !beforeKeys.has(norm(key))).sort();
  const keysRemoved = before.keys.filter((key) => !afterKeys.has(norm(key))).sort();
  // 任一份快照采集不完整时，没出现在差异里不能说明没变；注明来源，禁止得出"无差异"。
  const incomplete = [];
  if (!before.complete) incomplete.push({ snapshot: 'before', errors: before.errors });
  if (!after.complete) incomplete.push({ snapshot: 'after', errors: after.errors });
  const summary = {
    changed: changed.length, added: added.length, removed: removed.length, keysAdded: keysAdded.length, keysRemoved: keysRemoved.length,
  };
  return {
    formatVersion: 1,
    kind: 'local-only-registry-diff',
    roots: before.roots,
    changed: changed.sort(byKey),
    added: added.sort(byKey),
    removed: removed.sort(byKey),
    keysAdded,
    keysRemoved,
    incomplete,
    summary,
    clean: incomplete.length === 0 && Object.values(summary).every((count) => count === 0),
  };
}

const readJson = async (path) => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));

// 退出码：0 无差异；1 有差异（供脚本判断，不是错误）；2 用法或输入错误。
export async function main(argv) {
  const [beforePath, afterPath, ...rest] = argv;
  const outPath = rest.length === 2 && rest[0] === '--out' ? rest[1] : undefined;
  if (!beforePath || !afterPath || (rest.length > 0 && !outPath)) {
    console.error('用法：node local-only/registry-diff.mjs <before.json> <after.json> [--out <diff.json>]');
    return 2;
  }
  let diff;
  try { diff = diffSnapshots(await readJson(beforePath), await readJson(afterPath)); }
  catch (error) { console.error(error.message); return 2; }
  if (outPath) await writeFile(outPath, `${JSON.stringify(diff, null, 2)}\n`);
  console.log(JSON.stringify({ clean: diff.clean, summary: diff.summary, incomplete: diff.incomplete, ...(outPath ? { out: resolve(outPath) } : {}) }));
  return diff.clean ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exit(await main(process.argv.slice(2)));
}
