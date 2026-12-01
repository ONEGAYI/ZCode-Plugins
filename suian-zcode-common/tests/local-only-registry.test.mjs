import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { diffSnapshots } from '../local-only/registry-diff.mjs';

// K33：注册表快照按限定子树全量导出，比较存在性、类型与原始数据；内容筛选只用于定位，不用于验收。
const ROOTS = [{ sub: 'Software\\Classes\\zcode', depth: 6 }, { sub: 'Software\\Classes\\Directory\\shell', depth: 5 }];
// 完整快照带 complete、键清单与读取失败列表；键清单默认由值所在键推导，空键通过 extra 追加。
const snap = (values, extra = {}) => ({ formatVersion: 1, kind: 'local-only-registry-snapshot', hive: 'HKCU', takenAt: '2026-12-01T00:00:00.000Z', roots: ROOTS,
  complete: true, keys: [...new Set(values.map((x) => x.key))], errors: [], truncated: [], values, ...extra });
const SUMMARY_EMPTY = { changed: 0, added: 0, removed: 0, keysAdded: 0, keysRemoved: 0 };
const v = (key, name, type, data) => ({ key, name, type, data });
const K_MENU = 'HKEY_CURRENT_USER\\Software\\Classes\\Directory\\shell\\ZCode.OpenInZCode';
const K_CMD = 'HKEY_CURRENT_USER\\Software\\Classes\\zcode\\shell\\open\\command';

test('注册表差异：两次快照一致即无差异', () => {
  const a = snap([v(K_MENU, 'Icon', 'String', 'D:\\App\\ZCode.exe'), v(K_CMD, '', 'String', '"D:\\App\\ZCode.exe" -- "%1"')]);
  const d = diffSnapshots(a, structuredClone(a));
  assert.equal(d.clean, true);
  assert.deepEqual(d.summary, SUMMARY_EMPTY);
});

test('注册表差异：内容筛选会漏掉的两类变化都能检出并归类', () => {
  // 图标值在两个不含 ZCode.exe 的 .ico 路径之间变化：按内容筛选的快照两次都不收录。
  const icoA = snap([v(K_MENU, 'Icon', 'String', 'C:\\Icons\\a.ico')]);
  const icoB = snap([v(K_MENU, 'Icon', 'String', 'C:\\Icons\\b.ico')]);
  const between = diffSnapshots(icoA, icoB);
  assert.equal(between.clean, false);
  assert.deepEqual(between.changed.map(c => [c.key, c.name, c.before.data, c.after.data]),
    [[K_MENU, 'Icon', 'C:\\Icons\\a.ico', 'C:\\Icons\\b.ico']]);
  // 图标值从 exe 路径改成独立 .ico：是改动，不是删除。
  const exe = snap([v(K_MENU, 'Icon', 'String', 'D:\\App\\ZCode.exe')]);
  const replaced = diffSnapshots(exe, icoA);
  assert.equal(replaced.changed.length, 1);
  assert.equal(replaced.added.length, 0);
  assert.equal(replaced.removed.length, 0);
  // 真正删除该值才归入删除。
  const deleted = diffSnapshots(exe, snap([]));
  assert.deepEqual(deleted.removed.map(x => [x.key, x.name]), [[K_MENU, 'Icon']]);
  assert.equal(deleted.changed.length, 0);
});

test('注册表差异：新增、删除与类型变化分别归类，键与值名不区分大小写', () => {
  const before = snap([v(K_CMD, '', 'String', '"D:\\App\\ZCode.exe" -- "%1"'), v(K_MENU, 'Icon', 'String', 'D:\\App\\ZCode.exe'),
    v(K_MENU, 'MUIVerb', 'String', '在 ZCode 中打开')]);
  const after = snap([v(K_CMD.toLowerCase(), '', 'String', '"D:\\App\\ZCode.exe" -- "%1"'), v(K_MENU, 'icon', 'ExpandString', 'D:\\App\\ZCode.exe'),
    v(K_MENU, 'Extended', 'String', '')]);
  const d = diffSnapshots(before, after);
  assert.deepEqual(d.added.map(x => [x.key, x.name]), [[K_MENU, 'Extended']]);
  assert.deepEqual(d.removed.map(x => [x.key, x.name]), [[K_MENU, 'MUIVerb']]);
  assert.deepEqual(d.changed.map(c => [c.key, c.name, c.before.type, c.after.type]), [[K_MENU, 'Icon', 'String', 'ExpandString']]);
  assert.equal(d.clean, false);
  assert.deepEqual(d.summary, { changed: 1, added: 1, removed: 1, keysAdded: 0, keysRemoved: 0 });
});

test('注册表差异：采集不完整的快照不能宣称无差异，键的存在性也参与比较', () => {
  const K_EMPTY = 'HKEY_CURRENT_USER\\Software\\Classes\\zcode\\Empty';
  // PR234-005：同一范围内一个空根由存在变为不存在，只比较限定根与值会得到"零差异"。
  const present = snap([], { keys: [K_EMPTY] });
  const missing = diffSnapshots(present, snap([]));
  assert.equal(missing.clean, false);
  assert.deepEqual(missing.keysRemoved, [K_EMPTY]);
  assert.deepEqual(diffSnapshots(snap([]), present).keysAdded, [K_EMPTY]);
  // 读取失败：标记为不完整并注明来源，即使两边相同也不能无差异。
  const locked = { key: 'HKEY_CURRENT_USER\\Software\\Classes\\zcode\\Locked', reason: 'Access is denied.' };
  const partial = snap([], { complete: false, errors: [locked] });
  const incomplete = diffSnapshots(snap([]), partial);
  assert.equal(incomplete.clean, false);
  assert.deepEqual(incomplete.incomplete, [{ snapshot: 'after', errors: [locked] }]);
  assert.deepEqual(diffSnapshots(partial, snap([])).incomplete, [{ snapshot: 'before', errors: [locked] }]);
  assert.equal(diffSnapshots(partial, structuredClone(partial)).clean, false);
  // 深度截断是两次快照一致的限定范围声明，只记录，不算不完整。
  const deep = snap([], { truncated: [K_EMPTY] });
  assert.equal(diffSnapshots(deep, structuredClone(deep)).clean, true);
  // 缺少完整性字段或键清单的快照无法证明采集完整，拒绝比较。
  for (const field of ['complete', 'keys', 'errors']) {
    const { [field]: dropped, ...rest } = snap([]);
    assert.throws(() => diffSnapshots(rest, snap([])), /快照格式/, field);
  }
  assert.throws(() => diffSnapshots(snap([], { complete: 'yes' }), snap([])), /快照格式/);
});

test('注册表差异：快照格式或限定根不一致时拒绝比较', () => {
  const a = snap([]);
  assert.throws(() => diffSnapshots({ values: [] }, a), /快照格式/);
  assert.throws(() => diffSnapshots(a, { ...snap([]), roots: [{ sub: 'Software\\Classes\\Drive\\shell', depth: 5 }] }), /快照根不一致/);
  assert.throws(() => diffSnapshots(a, { ...snap([]), roots: [{ sub: ROOTS[0].sub, depth: 4 }, ROOTS[1]] }), /快照根不一致/);
});

test('注册表差异：REG_QWORD 以十进制字符串交接，相邻大整数与边界不丢精度，数字形式被拒绝', () => {
  // PR234-004：JSON 数字经 JSON.parse 读成 Number，2^53 以上的相邻值无法区分，写回用的 before 也会被舍入。
  const q = (data) => snap([v(K_MENU, 'Big', 'QWord', data)]);
  const ab = diffSnapshots(q('9007199254740992'), q('9007199254740993'));
  const bc = diffSnapshots(q('9007199254740993'), q('9007199254740994'));
  assert.equal(ab.clean, false);
  assert.equal(bc.clean, false);
  assert.deepEqual(ab.changed.map(c => [c.before.data, c.after.data]), [['9007199254740992', '9007199254740993']]);
  assert.deepEqual(bc.changed.map(c => [c.before.data, c.after.data]), [['9007199254740993', '9007199254740994']]);
  for (const text of ['-9223372036854775808', '9223372036854775807', '-1', '0']) {
    assert.equal(diffSnapshots(q(text), structuredClone(q(text))).clean, true, text);
  }
  assert.equal(diffSnapshots(q('-9223372036854775808'), q('-9223372036854775807')).clean, false);
  for (const unsafe of [9007199254740993, '9223372036854775808', '-9223372036854775809', '1.0', '007', '']) {
    assert.throws(() => diffSnapshots(q(unsafe), q('1')), /QWord/, String(unsafe));
  }
});

// PR234-006：键路径与值名用 | 拼接后，(…\a, b|c) 与 (…\a|b, c) 是同一个字符串，却是两个不同的值。
test('注册表差异：键路径与值名按两个字段匹配，名称里的分隔符不造成身份碰撞', () => {
  const K_A = 'HKEY_CURRENT_USER\\Software\\Classes\\zcode\\a';
  const K_A_PIPE_B = 'HKEY_CURRENT_USER\\Software\\Classes\\zcode\\a|b';
  const both = (first, second) => snap([v(K_A, 'b|c', 'String', first), v(K_A_PIPE_B, 'c', 'String', second)]);
  const before = both('one', 'two');
  const onlyFirst = diffSnapshots(before, both('ONE', 'two'));
  assert.equal(onlyFirst.clean, false);
  assert.deepEqual(onlyFirst.changed.map(c => [c.key, c.name, c.before.data, c.after.data]), [[K_A, 'b|c', 'one', 'ONE']]);
  assert.deepEqual(diffSnapshots(before, both('one', 'TWO')).changed.map(c => [c.key, c.name]), [[K_A_PIPE_B, 'c']]);
  assert.deepEqual(diffSnapshots(before, both('ONE', 'TWO')).summary, { ...SUMMARY_EMPTY, changed: 2 });
  // 只删掉或只新增其中一条：不能被拼接后相同的另一条顶替。
  const firstGone = diffSnapshots(before, snap([v(K_A_PIPE_B, 'c', 'String', 'two')]));
  assert.deepEqual(firstGone.removed.map(x => [x.key, x.name]), [[K_A, 'b|c']]);
  assert.equal(firstGone.clean, false);
  const secondAdded = diffSnapshots(snap([v(K_A, 'b|c', 'String', 'one')]), before);
  assert.deepEqual(secondAdded.added.map(x => [x.key, x.name]), [[K_A_PIPE_B, 'c']]);
  // 都没变即无差异；键路径与值名仍不区分大小写。
  assert.equal(diffSnapshots(before, structuredClone(before)).clean, true);
  const folded = snap([v(K_A.toLowerCase(), 'B|C', 'String', 'one'), v(K_A_PIPE_B.toLowerCase(), 'C', 'String', 'two')]);
  assert.equal(diffSnapshots(before, folded).clean, true);
});

test('注册表差异 CLI：零差异退出 0，有差异退出 1 并可写出差异文件', { skip: process.platform !== 'win32' }, () => {
  const cli = join(dirname(fileURLToPath(import.meta.url)), '..', 'local-only', 'registry-diff.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'lo-registry-diff-'));
  try {
    const before = join(dir, 'a.json');
    const after = join(dir, 'b.json');
    const out = join(dir, 'diff.json');
    writeJson(before, snap([v(K_MENU, 'Icon', 'String', 'a.ico')]));
    writeJson(after, snap([v(K_MENU, 'Icon', 'String', 'b.ico')]));
    const clean = spawnSync(process.execPath, [cli, before, before], { encoding: 'utf8' });
    assert.equal(clean.status, 0, clean.stderr);
    assert.equal(JSON.parse(clean.stdout).clean, true);
    const dirty = spawnSync(process.execPath, [cli, before, after, '--out', out], { encoding: 'utf8' });
    assert.equal(dirty.status, 1, dirty.stderr);
    const written = JSON.parse(readFileSync(out, 'utf8'));
    assert.equal(written.kind, 'local-only-registry-diff');
    assert.equal(written.changed.length, 1);
    const usage = spawnSync(process.execPath, [cli, before], { encoding: 'utf8' });
    assert.equal(usage.status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// 真实注册表工具：全部操作只在 HKCU\Software 下的随机临时子键里进行，用例结束即删除该子键。
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'local-only', 'registry-snapshot.ps1');
const newSub = () => `Software\\suian-zcode-registry-test-${process.pid}-${Date.now().toString(36)}`;
const runPs = (command) => {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return r.stdout.trim();
};
const runScriptRaw = (args) => {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, ...args], { encoding: 'utf8' });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
};
const runScript = (args) => {
  const r = runScriptRaw(args);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return JSON.parse(r.stdout);
};

test('Windows 注册表往返：全量快照、差异、写回前核对当前值，新增与删除只报告', { skip: process.platform !== 'win32' }, () => {
  const sub = newSub();
  const key = `HKCU:\\${sub}\\Menu\\command`;
  const dir = mkdtempSync(join(tmpdir(), 'lo-registry-'));
  try {
    runPs([
      `New-Item -Path '${key}' -Force | Out-Null`,
      `Set-Item -Path '${key}' -Value '"C:\\App\\ZCode.exe" --open-workspace "%1"'`,
      `New-ItemProperty -Path '${key}' -Name 'Icon' -PropertyType String -Value 'C:\\App\\ZCode.exe' -Force | Out-Null`,
      `New-ItemProperty -Path '${key}' -Name 'Dropped' -PropertyType DWord -Value 7 -Force | Out-Null`,
      `New-Item -Path 'HKCU:\\${sub}\\Other\\command' -Force | Out-Null`,
      `Set-Item -Path 'HKCU:\\${sub}\\Other\\command' -Value '"C:\\Other\\app.exe" -- "%1"'`,
      `New-Item -Path 'HKCU:\\${sub}\\Menu\\Empty' -Force | Out-Null`,
    ].join('; '));
    const a = join(dir, 'a.json');
    const b = join(dir, 'b.json');
    const c = join(dir, 'c.json');
    const diffPath = join(dir, 'diff.json');
    const first = runScript(['-Out', a, '-Root', sub]);
    assert.equal(first.values, 4);
    // 快照自带完整性标记与键清单：没有任何值的空键也在清单里（PR234-005）。
    assert.equal(first.complete, true);
    assert.equal(readJson(a).complete, true);
    assert.ok(readJson(a).keys.some((k) => k.endsWith('Menu\\Empty')));
    // -Needle 只在摘要里计数，用于定位关注项；快照内容不变。回归：循环变量与带类型约束的参数同名时，
    // 循环变量被转回单元素数组，统计字典的键随之变成数组而无法序列化。
    const located = runScript(['-Out', join(dir, 'n.json'), '-Root', sub, '-Needle', 'App\\ZCode.exe']);
    assert.equal(located.values, 4);
    assert.deepEqual(located.needles, { 'App\\ZCode.exe': 2 });
    assert.equal(diffSnapshots(readJson(a), readJson(join(dir, 'n.json'))).clean, true);
    // 模拟副本改写：默认值与图标改向 lab 路径，新增一个值，删除一个值。
    // 同时模拟另一个程序在两次采集之间更新自己已经存在的值（PR234-002：全量差异不区分改动归属）。
    const other = `HKCU:\\${sub}\\Other\\command`;
    runPs([
      `Set-Item -Path '${key}' -Value '"C:\\Lab\\app\\ZCode.exe" --open-workspace "%1"'`,
      `Set-ItemProperty -Path '${key}' -Name 'Icon' -Value 'C:\\Icons\\lab.ico'`,
      `New-ItemProperty -Path '${key}' -Name 'Added' -PropertyType String -Value 'x' -Force | Out-Null`,
      `Remove-ItemProperty -Path '${key}' -Name 'Dropped'`,
      `Set-Item -Path '${other}' -Value '"C:\\Other\\app.exe" --updated "%1"'`,
      `Remove-Item -Path 'HKCU:\\${sub}\\Menu\\Empty' -Recurse -Force`,
    ].join('; '));
    assert.equal(runScript(['-Out', b, '-Root', sub]).values, 4);
    const diff = diffSnapshots(readJson(a), readJson(b));
    assert.deepEqual(diff.summary, { changed: 3, added: 1, removed: 1, keysAdded: 0, keysRemoved: 1 });
    assert.deepEqual(diff.keysRemoved.map((k) => k.endsWith('Menu\\Empty')), [true]);
    assert.deepEqual(diff.incomplete, []);
    const writeDiff = (path, incomplete = []) => writeJson(path, {
      formatVersion: 1, kind: 'local-only-registry-diff', roots: readJson(a).roots,
      changed: diff.changed, added: diff.added, removed: diff.removed, keysRemoved: diff.keysRemoved, incomplete,
    });
    writeDiff(diffPath);
    // 写回前 Menu 的当前值又被其它进程改动：跳过，不覆盖。
    runPs(`Set-Item -Path '${key}' -Value '"C:\\Other\\ZCode.exe" -- "%1"'`);
    // 名单：人工确认属于副本的键值；键与值名按不区分大小写匹配。
    const allowPath = join(dir, 'allow.json');
    writeJson(allowPath, { formatVersion: 1, kind: 'local-only-registry-allowlist', entries: [
      { key: `HKEY_CURRENT_USER\\${sub}\\Menu\\command`, name: '' }, { key: `HKEY_CURRENT_USER\\${sub}\\MENU\\COMMAND`, name: 'icon' },
    ] });
    // 不带名单：只预览。列出核对会通过的改动，但不写任何值。
    const preview = runScript(['-Apply', diffPath]);
    assert.equal(preview.mode, 'preview');
    assert.deepEqual(preview.applied, []);
    assert.deepEqual(preview.previewed.map(x => [x.key.endsWith('Menu\\command'), x.name]), [[true, 'Icon'], [false, '']]);
    assert.deepEqual(preview.skipped.map(x => x.name), ['']);
    assert.equal(runPs(`(Get-ItemProperty -Path '${key}').Icon`), 'C:\\Icons\\lab.ico');
    // 当前值与事后快照仅大小写不同（PR234-003）：值数据是严格数据，不能因 PowerShell 字符串比较
    // 默认忽略大小写就判作"未被改动"；应跳过且当前值保持这次合法编辑。
    runPs(`Set-ItemProperty -Path '${key}' -Name 'Icon' -Value 'c:\\icons\\LAB.ico'`);
    const caseOnly = runScript(['-Apply', diffPath, '-Allow', allowPath]);
    assert.deepEqual(caseOnly.applied, []);
    assert.deepEqual(caseOnly.skipped.map(x => x.name), ['', 'Icon']);
    assert.equal(runPs(`(Get-ItemProperty -Path '${key}').Icon`), 'c:\\icons\\LAB.ico');
    runPs(`Set-ItemProperty -Path '${key}' -Name 'Icon' -Value 'C:\\Icons\\lab.ico'`);
    // 带名单：只写回人工确认属于副本的项；另一个程序的更新即使仍等于事后值也原样保留。
    const guarded = runScript(['-Apply', diffPath, '-Allow', allowPath]);
    assert.equal(guarded.mode, 'apply');
    assert.deepEqual(guarded.applied.map(x => x.name), ['Icon']);
    assert.deepEqual(guarded.skipped.map(x => x.name), ['']);
    assert.deepEqual(guarded.notAllowed.map(x => x.key.endsWith('Other\\command')), [true]);
    assert.equal(runPs(`(Get-Item -Path '${key}').GetValue('')`), '"C:\\Other\\ZCode.exe" -- "%1"');
    assert.equal(runPs(`(Get-Item -Path '${other}').GetValue('')`), '"C:\\Other\\app.exe" --updated "%1"');
    // 当前值回到事后快照记录后才写回；新增与删除的值只报告，不自动处理。
    runPs(`Set-Item -Path '${key}' -Value '"C:\\Lab\\app\\ZCode.exe" --open-workspace "%1"'`);
    // 基于不完整快照的差异：拒绝写回，退出非零，当前值不变。
    const partialDiff = join(dir, 'partial-diff.json');
    writeDiff(partialDiff, [{ snapshot: 'after', errors: [{ key: 'HKEY_CURRENT_USER\\' + sub + '\\Menu\\command', reason: 'Access is denied.' }] }]);
    const refused = runScriptRaw(['-Apply', partialDiff, '-Allow', allowPath]);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /不完整/);
    assert.equal(runPs(`(Get-Item -Path '${key}').GetValue('')`), '"C:\\Lab\\app\\ZCode.exe" --open-workspace "%1"');
    assert.equal(runPs(`(Get-ItemProperty -Path '${key}').Icon`), 'C:\\App\\ZCode.exe');
    const applied = runScript(['-Apply', diffPath, '-Allow', allowPath]);
    assert.deepEqual(applied.applied.map(x => x.name), ['']);
    assert.equal(applied.reported.added, 1);
    assert.equal(applied.reported.removed, 1);
    runScript(['-Out', c, '-Root', sub]);
    const after = diffSnapshots(readJson(a), readJson(c));
    // 剩余的改动只有另一个程序的更新：没有被回滚。
    assert.deepEqual(after.changed.map(x => x.key.endsWith('Other\\command')), [true]);
    assert.deepEqual(after.added.map(x => x.name), ['Added']);
    assert.deepEqual(after.removed.map(x => x.name), ['Dropped']);
    assert.equal(runPs(`(Get-Item -Path '${key}').GetValue('')`), '"C:\\App\\ZCode.exe" --open-workspace "%1"');
    assert.equal(runPs(`(Get-ItemProperty -Path '${key}').Icon`), 'C:\\App\\ZCode.exe');
    assert.equal(runPs(`(Get-Item -Path '${other}').GetValue('')`), '"C:\\Other\\app.exe" --updated "%1"');
  } finally {
    runPs(`Remove-Item -Path 'HKCU:\\${sub}' -Recurse -Force -ErrorAction SilentlyContinue`);
    rmSync(dir, { recursive: true, force: true });
  }
});

// PR234-004：真实注册表里超过 2^53 的 QWORD 相邻值，快照记录为字符串、差异可区分、写回后读回原值。
test('Windows 注册表往返：REG_QWORD 相邻大整数与 Int64 下界无损往返', { skip: process.platform !== 'win32' }, () => {
  const sub = newSub();
  const key = `HKCU:\\${sub}\\Num`;
  const dir = mkdtempSync(join(tmpdir(), 'lo-registry-'));
  try {
    runPs([
      `New-Item -Path '${key}' -Force | Out-Null`,
      `New-ItemProperty -Path '${key}' -Name 'Big' -PropertyType QWord -Value ([long]9007199254740993) -Force | Out-Null`,
      `New-ItemProperty -Path '${key}' -Name 'Low' -PropertyType QWord -Value ([Int64]::MinValue) -Force | Out-Null`,
    ].join('; '));
    const a = join(dir, 'a.json');
    const b = join(dir, 'b.json');
    const c = join(dir, 'c.json');
    runScript(['-Out', a, '-Root', sub]);
    const snapA = readJson(a);
    assert.deepEqual(snapA.values.map(x => [x.name, x.type, x.data]).sort(), [['Big', 'QWord', '9007199254740993'], ['Low', 'QWord', '-9223372036854775808']]);
    runPs(`Set-ItemProperty -Path '${key}' -Name 'Big' -Value ([long]9007199254740992)`);
    runScript(['-Out', b, '-Root', sub]);
    const diff = diffSnapshots(snapA, readJson(b));
    assert.deepEqual(diff.changed.map(x => [x.name, x.before.data, x.after.data]), [['Big', '9007199254740993', '9007199254740992']]);
    const diffPath = join(dir, 'diff.json');
    const allowPath = join(dir, 'allow.json');
    writeJson(diffPath, { formatVersion: 1, kind: 'local-only-registry-diff', roots: snapA.roots, changed: diff.changed, added: diff.added, removed: diff.removed, incomplete: diff.incomplete });
    writeJson(allowPath, { formatVersion: 1, kind: 'local-only-registry-allowlist', entries: [{ key: `HKEY_CURRENT_USER\\${sub}\\Num`, name: 'Big' }, { key: `HKEY_CURRENT_USER\\${sub}\\Num`, name: 'Low' }] });
    assert.deepEqual(runScript(['-Apply', diffPath, '-Allow', allowPath]).applied.map(x => x.name), ['Big']);
    // 读回走与工具相同的 .NET 路径：PowerShell 的注册表 provider 把最高位置位的 QWORD 返回成 UInt64（9223372036854775808），
    // .NET GetValue 返回 Int64（-9223372036854775808）；快照按有符号 Int64 记录。
    const readQword = (name) => runPs(`([long](Get-Item -Path '${key}').GetValue('${name}')).ToString([System.Globalization.CultureInfo]::InvariantCulture)`);
    assert.equal(readQword('Big'), '9007199254740993');
    assert.equal(readQword('Low'), '-9223372036854775808');
    runScript(['-Out', c, '-Root', sub]);
    assert.equal(diffSnapshots(snapA, readJson(c)).clean, true);
  } finally {
    runPs(`Remove-Item -Path 'HKCU:\\${sub}' -Recurse -Force -ErrorAction SilentlyContinue`);
    rmSync(dir, { recursive: true, force: true });
  }
});

// PR234-006：键 a 的值 b|c 与键 a|b 的值 c 拼接后是同一个字符串。名单只能匹配人工确认的那个二元组，
// 拼接后相同的另一条不得被写回；默认值的空名与不区分大小写的匹配语义保持不变。
test('Windows 写回名单：键路径与值名分字段匹配，拼接后相同的另一条不被写回', { skip: process.platform !== 'win32' }, () => {
  const sub = newSub();
  const dir = mkdtempSync(join(tmpdir(), 'lo-registry-'));
  const K_A = `HKEY_CURRENT_USER\\${sub}\\a`;
  const K_A_PIPE_B = `HKEY_CURRENT_USER\\${sub}\\a|b`;
  // 键名含 |，建键与改值都走 .NET API，不依赖 PowerShell 注册表 provider 对该字符的处理。
  const create = (name, values) => `$k = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('${sub}\\${name}'); ${values} $k.Close()`;
  const edit = (name, values) => `$k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('${sub}\\${name}', $true); ${values} $k.Close()`;
  try {
    runPs([
      create('a', `$k.SetValue('', 'C:\\App\\a.exe'); $k.SetValue('b|c', 'C:\\App\\one.exe');`),
      create('a|b', `$k.SetValue('', 'C:\\App\\b.exe'); $k.SetValue('c', 'C:\\App\\two.exe');`),
    ].join('; '));
    const a = join(dir, 'a.json');
    const b = join(dir, 'b.json');
    const c = join(dir, 'c.json');
    runScript(['-Out', a, '-Root', sub]);
    // 模拟四个值都被改动：其中 (a, b|c) 与 (a|b, c) 拼接后相同。
    runPs([
      edit('a', `$k.SetValue('', 'C:\\Lab\\a.exe'); $k.SetValue('b|c', 'C:\\Lab\\one.exe');`),
      edit('a|b', `$k.SetValue('', 'C:\\Lab\\b.exe'); $k.SetValue('c', 'C:\\Lab\\two.exe');`),
    ].join('; '));
    runScript(['-Out', b, '-Root', sub]);
    const diff = diffSnapshots(readJson(a), readJson(b));
    assert.deepEqual(diff.summary, { ...SUMMARY_EMPTY, changed: 4 });
    assert.deepEqual(diff.changed.map(x => [x.key, x.name]), [[K_A, ''], [K_A, 'b|c'], [K_A_PIPE_B, ''], [K_A_PIPE_B, 'c']]);
    const diffPath = join(dir, 'diff.json');
    const allowPath = join(dir, 'allow.json');
    writeJson(diffPath, { formatVersion: 1, kind: 'local-only-registry-diff', roots: readJson(a).roots, changed: diff.changed, added: diff.added, removed: diff.removed, incomplete: diff.incomplete });
    // 人工确认的名单：(a, b|c) 与键 a|b 的默认值（值名为空），键与值名按不区分大小写书写。
    writeJson(allowPath, { formatVersion: 1, kind: 'local-only-registry-allowlist', entries: [
      { key: K_A, name: 'b|c' }, { key: K_A_PIPE_B.toUpperCase(), name: '' },
    ] });
    const report = runScript(['-Apply', diffPath, '-Allow', allowPath]);
    assert.equal(report.mode, 'apply');
    assert.deepEqual(report.applied.map(x => [x.key, x.name]), [[K_A, 'b|c'], [K_A_PIPE_B, '']]);
    assert.deepEqual(report.notAllowed.map(x => [x.key, x.name]), [[K_A, ''], [K_A_PIPE_B, 'c']]);
    runScript(['-Out', c, '-Root', sub]);
    // 剩余的改动只有名单外的两项：拼接后相同的 (a|b, c) 与 (a, 默认值) 都保持改动后的值。
    assert.deepEqual(diffSnapshots(readJson(a), readJson(c)).changed.map(x => [x.key, x.name, x.after.data]),
      [[K_A, '', 'C:\\Lab\\a.exe'], [K_A_PIPE_B, 'c', 'C:\\Lab\\two.exe']]);
  } finally {
    runPs(`Remove-Item -Path 'HKCU:\\${sub}' -Recurse -Force -ErrorAction SilentlyContinue`);
    rmSync(dir, { recursive: true, force: true });
  }
});

// PR234-005 复审：写回入口曾把缺失的 incomplete 筛成空数组，旧版比较器产出的差异（同 kind、同 formatVersion、
// 没有该字段）仍能进入写回。差异文件必须带显式且为空的 incomplete 数组，否则拒绝，当前值不变。
test('Windows 写回：差异文件缺少显式 incomplete 数组时拒绝写回', { skip: process.platform !== 'win32' }, () => {
  const sub = newSub();
  const key = `HKCU:\\${sub}\\Menu\\command`;
  const before = '"C:\\App\\ZCode.exe" "%1"';
  const after = '"C:\\Lab\\app\\ZCode.exe" "%1"';
  const dir = mkdtempSync(join(tmpdir(), 'lo-registry-'));
  const readDefault = () => runPs(`(Get-Item -Path '${key}').GetValue('')`);
  try {
    runPs(`New-Item -Path '${key}' -Force | Out-Null; Set-Item -Path '${key}' -Value '${before}'`);
    const a = join(dir, 'a.json');
    const b = join(dir, 'b.json');
    runScript(['-Out', a, '-Root', sub]);
    runPs(`Set-Item -Path '${key}' -Value '${after}'`);
    runScript(['-Out', b, '-Root', sub]);
    const diff = diffSnapshots(readJson(a), readJson(b));
    assert.deepEqual(diff.incomplete, []);
    const current = { formatVersion: 1, kind: 'local-only-registry-diff', roots: readJson(a).roots,
      changed: diff.changed, added: diff.added, removed: diff.removed, incomplete: diff.incomplete };
    // R2 比较器的产出：同 kind、同 formatVersion，但没有 incomplete 字段，也没有键清单差异。
    const legacy = { formatVersion: 1, kind: 'local-only-registry-diff', roots: current.roots, changed: diff.changed, added: diff.added, removed: diff.removed,
      summary: { changed: diff.summary.changed, added: 0, removed: 0 }, clean: false };
    const { incomplete: dropped, ...missing } = current;
    const variants = [
      ['旧版差异（无 incomplete 字段）', legacy],
      ['当前格式但缺少 incomplete 字段', missing],
      ['incomplete 为 null', { ...current, incomplete: null }],
      ['incomplete 不是数组', { ...current, incomplete: 'none' }],
    ];
    const allowPath = join(dir, 'allow.json');
    writeJson(allowPath, { formatVersion: 1, kind: 'local-only-registry-allowlist', entries: [{ key: `HKEY_CURRENT_USER\\${sub}\\Menu\\command`, name: '' }] });
    const diffPath = join(dir, 'diff.json');
    // 每个变体都先把当前值放回事后状态：它在名单内、当前值也等于事后快照，唯一能拦住写回的只有 incomplete 字段。
    const outcomes = [];
    for (const [label, doc] of variants) {
      runPs(`Set-Item -Path '${key}' -Value '${after}'`);
      writeJson(diffPath, doc);
      const r = runScriptRaw(['-Apply', diffPath, '-Allow', allowPath]);
      outcomes.push({ label, status: r.status, stderr: r.stderr, value: readDefault() });
    }
    assert.deepEqual(outcomes.filter((o) => o.status === 0).map((o) => o.label), [], '进入写回的差异文件');
    for (const o of outcomes) {
      assert.match(o.stderr, /incomplete/, o.label);
      assert.equal(o.value, after, o.label);
    }
    // 同一状态下带显式空数组的差异可以写回：拒绝的原因是字段，不是当前值或名单。
    runPs(`Set-Item -Path '${key}' -Value '${after}'`);
    writeJson(diffPath, current);
    assert.deepEqual(runScript(['-Apply', diffPath, '-Allow', allowPath]).applied.map(x => x.name), ['']);
    assert.equal(readDefault(), before);
  } finally {
    runPs(`Remove-Item -Path 'HKCU:\\${sub}' -Recurse -Force -ErrorAction SilentlyContinue`);
    rmSync(dir, { recursive: true, force: true });
  }
});

function writeJson(path, value) { writeFileSync(path, JSON.stringify(value)); }
function readJson(path) { return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')); }
