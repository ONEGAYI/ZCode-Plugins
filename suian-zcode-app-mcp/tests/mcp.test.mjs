import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { fixture, LEGACY_ZCODE_APP_VERSION } from './fixtures.mjs';
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import packageMetadata from '../package.json' with { type: 'json' };
import pluginMetadata from '../.zcode-plugin/plugin.json' with { type: 'json' };
import lockMetadata from '../package-lock.json' with { type: 'json' };

test('网关失败的 MCP 结果与 stderr 保留分层诊断，消息正文不写日志', async t => {
  const f = fixture(t), logs = [];
  t.mock.method(console, 'error', (...args) => logs.push(args));
  const diagnostic = { id: '11111111-1111-4111-8111-111111111111', at: '2026-10-23T13:00:00.000Z', phase: 'desktop_payload', causeCode: 'bridge_degraded' };
  const { createMcpServer } = await import('../server.mjs');
  const server = await createMcpServer(f, { controller: { sendMessage: async () => { throw Object.assign(new Error('fixture failure'), {
    stage: 'gateway', reasonCode: 'gateway_rpc_protocol_error', diagnostic, partial_result: { delivery_status: 'unknown' }
  }); } } });
  const client = new Client({ name: 'diagnostic-contract', version: '1.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  const response = await client.callTool({ name: 'send_message', arguments: { session_id: 'sess_target', message: 'private-mcp-body-sentinel' }, _meta: { session_id: 'sess_parent' } });
  assert.equal(response.isError, true);
  assert.equal(response.structuredContent.stage, 'gateway');
  assert.equal(response.structuredContent.reasonCode, 'gateway_rpc_protocol_error');
  assert.deepEqual(response.structuredContent.diagnostic, diagnostic);
  assert.equal(response.structuredContent.delivery_status, 'unknown');
  assert.equal(logs.length, 1);
  const record = JSON.parse(logs[0][0]);
  assert.equal(record.tool, 'send_message');
  assert.equal(record.diagnostic.id, diagnostic.id);
  assert.ok(Number.isFinite(Date.parse(record.at)));
  assert.equal(JSON.stringify(record).includes('private-mcp-body-sentinel'), false);
});

test('创建和发信公布正文与 Markdown 路径二选一，文件正文按 UTF-8 原样交给控制器', async t => {
  const f = fixture(t), calls = [];
  const { createMcpServer } = await import('../server.mjs');
  const controller = Object.fromEntries(['startSession', 'sendMessage'].map(method => [method, async args => {
    calls.push({ method, args }); return { session_id: 'sess_child', delivery_status: 'accepted' };
  }]));
  const server = await createMcpServer(f, { controller });
  const client = new Client({ name: 'markdown-input-contract', version: '1.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  const document = join(dirname(f.sessionDbPath), '中文汇报.MD');
  const body = '\n# 汇报\r\n\r\n' + '中文、代码 `x` 与 <tag> & 字符。\n'.repeat(200) + '\n';
  await writeFile(document, body, 'utf8');
  const listed = await client.listTools();
  for (const name of ['start_session', 'send_message']) {
    const tool = listed.tools.find(tool => tool.name === name);
    assert.equal(tool.inputSchema.properties.message_file.type, 'string');
    assert.deepEqual(tool.inputSchema.oneOf, [{ required: ['message'] }, { required: ['message_file'] }]);
    const target = name === 'start_session' ? { workspace_path: 'D:/fixture' } : { session_id: 'sess_child' };
    const response = await client.callTool({ name, arguments: { ...target, message_file: document }, _meta: { session_id: 'sess_parent' } });
    assert.equal(response.isError, undefined);
    assert.equal(calls.at(-1).args.message, body);
    assert.equal(calls.at(-1).args.message_file, undefined);
    assert.equal(calls.at(-1).args[name === 'start_session' ? 'creator' : 'deliverer'], 'sess_parent');
  }
  assert.equal(calls.length, 2);
});

test('正文输入冲突、缺失及无效文档在创建和发信之前拒绝', async t => {
  const f = fixture(t), calls = [];
  const { createMcpServer } = await import('../server.mjs');
  const controller = Object.fromEntries(['startSession', 'sendMessage'].map(method => [method, async args => { calls.push(args); return args; }]));
  const server = await createMcpServer(f, { controller });
  const client = new Client({ name: 'invalid-markdown-contract', version: '1.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  const root = dirname(f.sessionDbPath), empty = join(root, 'empty.md'), plain = join(root, 'report.txt'), directory = join(root, 'directory.md');
  await writeFile(empty, ' \r\n\t', 'utf8');
  await writeFile(plain, '正文', 'utf8');
  const { mkdir } = await import('node:fs/promises');
  await mkdir(directory);
  for (const name of ['start_session', 'send_message']) {
    const target = name === 'start_session' ? { workspace_path: 'D:/fixture' } : { session_id: 'sess_child' };
    for (const input of [{}, { message: '短指令', message_file: empty }, { message_file: 'relative.md' },
      { message_file: plain }, { message_file: join(root, 'missing.md') }, { message_file: empty }, { message_file: directory }]) {
      const response = await client.callTool({ name, arguments: { ...target, ...input }, _meta: { session_id: 'sess_parent' } });
      assert.equal(response.isError, true, JSON.stringify(input));
    }
  }
  assert.equal(calls.length, 0);
});

test('compact_session 公布指定目标与受理语义，严格校验参数并保留 Host 错误回执', async t => {
  const f = fixture(t), calls = [];
  const { createMcpServer } = await import('../server.mjs');
  const receipt = { source: 'original_host', session_id: 'sess_target', workspace_path: 'D:/fixture',
    command_id: 'cmd_fixture', command_status: 'accepted' };
  const server = await createMcpServer(f, { controller: { compactSession: async args => {
    calls.push(args);
    if (args.session_id === 'sess_rejected') throw Object.assign(new Error('compact_not_accepted: compactOperationLock'), {
      partial_result: { ...receipt, session_id: args.session_id, command_status: 'failed', reason_code: 'compactOperationLock' }
    });
    return receipt;
  } } });
  const client = new Client({ name: 'compact-contract', version: '1.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  const tool = (await client.listTools()).tools.find(tool => tool.name === 'compact_session');
  assert.ok(tool);
  assert.deepEqual(Object.keys(tool.inputSchema.properties), ['session_id', 'workspace_path', 'workspace_key']);
  assert.equal(tool.annotations.readOnlyHint, false);
  assert.equal(tool.annotations.idempotentHint, false);
  assert.match(tool.description, /受理.*不.*完成/);
  const args = { session_id: 'sess_target', workspace_path: 'D:/fixture', workspace_key: 'fixture-key' };
  const accepted = await client.callTool({ name: 'compact_session', arguments: args });
  assert.equal(accepted.isError, undefined);
  assert.deepEqual(accepted.structuredContent, receipt);
  assert.deepEqual(calls, [args]);
  for (const invalid of [{}, { session_id: ' ' }, { session_id: 'sess_target', instructions: 'summary' },
    { session_id: 'sess_target', delivery_mode: 'guide' }, { session_id: 'sess_target', command_id: 'retry' }]) {
    assert.equal((await client.callTool({ name: 'compact_session', arguments: invalid })).isError, true);
  }
  assert.equal(calls.length, 1);
  const rejected = await client.callTool({ name: 'compact_session', arguments: { session_id: 'sess_rejected' } });
  assert.equal(rejected.isError, true);
  assert.equal(rejected.structuredContent.command_id, 'cmd_fixture');
  assert.equal(rejected.structuredContent.command_status, 'failed');
  assert.equal(rejected.structuredContent.reason_code, 'compactOperationLock');
});

// 旧宿主样本（索引无 projects 表）下的全量工具与注册顺序；宿主索引含 projects 表时另公布 list_projects
const ALL_TOOLS = ['list_sessions', 'read_session', 'get_current_session', 'rename_session', 'start_session', 'send_message',
  'reset_cron_tools_visibility', 'compact_session', 'archive_session', 'restore_session', 'pin_session', 'unpin_session',
  'list_pinned_sessions', 'list_crons', 'get_glm_balance', 'reset_glm_quota', 'set_cron_paused_and_resumed', 'get_artifacts', 'set_artifacts'];
// 宿主 3.18 起内置 RenameSession、SetSessionPinned 与 SetSessionArchived，3.18.0 起清单未变
const NATIVE_SESSION_TOOLS = ['rename_session', 'archive_session', 'restore_session', 'pin_session', 'unpin_session'];

test('MCP 握手版本与插件元信息一致，按宿主版本公布工具并保持查询只读', async t => {
  const f = fixture(t);
  f.task({ id: 'sess_alpha', title: 'MCP 工具' });
  f.session({ id: 'sess_alpha', title: 'MCP 工具' });
  f.message({ id: 'msg_user', sequence: 0, parts: [{ type: 'text', text: '实现只读工具' }] });
  const { createMcpServer } = await import('../server.mjs');
  // 下方“文本只报告关键数量”的断言以旧宿主为前提
  const server = await createMcpServer({ ...f, zcodeAppVersion: LEGACY_ZCODE_APP_VERSION });
  const client = new Client({ name: 'contract-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  assert.equal(pluginMetadata.version, packageMetadata.version);
  assert.equal(lockMetadata.version, packageMetadata.version);
  assert.equal(lockMetadata.packages[''].version, packageMetadata.version);
  assert.equal(client.getServerVersion().version, packageMetadata.version);
  const listed = await client.listTools();
  // 旧宿主样本 3.18.2 已内置改名、置顶与归档工具，这五个不再公布
  assert.deepEqual(listed.tools.map(tool => tool.name), ALL_TOOLS.filter(name => !NATIVE_SESSION_TOOLS.includes(name)));
  assert.match(listed.tools.find(tool => tool.name === 'start_session').description, /lock_title=false.*本地提示词.*true 阻止自动命名/);
  for (const tool of listed.tools) assert.equal(tool.annotations.readOnlyHint, ['list_sessions', 'read_session', 'get_current_session', 'list_pinned_sessions', 'list_crons', 'get_glm_balance'].includes(tool.name));
  assert.equal(listed.tools.find(tool => tool.name === 'reset_glm_quota').annotations.destructiveHint, true);
  assert.equal(listed.tools.find(tool => tool.name === 'reset_glm_quota').annotations.idempotentHint, false);
  const list = await client.callTool({ name: 'list_sessions', arguments: { query: 'MCP', limit: 1 } });
  assert.equal(list.structuredContent.sessions[0].session_id, 'sess_alpha');
  assert.match(list.content[0]?.text ?? '', /本次 1 个.*共 1 个/, '文本只报告关键数量');
  assert.ok(!list.content[0].text.includes('sess_alpha'), '列表正文不重复进入文本摘要');
  const chat = await client.callTool({ name: 'read_session', arguments: { session_id: 'sess_alpha' } });
  assert.equal(chat.structuredContent.messages[0].text, '实现只读工具');
  assert.match(chat.content[0]?.text ?? '', /1 条消息/);
  assert.ok(!chat.content[0].text.includes('实现只读工具'), '聊天正文只在 structuredContent 中保留');
});

test('宿主 3.18 起不再公布原生已覆盖的改名、置顶与归档复原工具，更低版本与无法识别的版本照常公布', async t => {
  const { createMcpServer } = await import('../server.mjs');
  const touched = [];
  const controller = Object.fromEntries(['renameSession', 'archiveSession', 'restoreSession', 'pinSession', 'unpinSession']
    .map(method => [method, async args => { touched.push(method); return args; }]));
  const serve = async zcodeAppVersion => {
    const server = await createMcpServer({ ...fixture(t), zcodeAppVersion }, { controller });
    const client = new Client({ name: 'native-session-tools-contract', version: '1.0.0' });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    t.after(async () => { await client.close(); await server.close(); });
    await server.connect(st); await client.connect(ct);
    return { client, tools: (await client.listTools()).tools.map(tool => tool.name) };
  };
  // 主次版本按数值比较：字符串比较会把 3.9 排到 3.18 之后
  for (const zcodeAppVersion of ['0.18.0', '3.9.0', '3.17.2', '3.18.0-beta', undefined, '', 'unknown']) {
    assert.deepEqual((await serve(zcodeAppVersion)).tools, ALL_TOOLS, String(zcodeAppVersion));
  }
  for (const zcodeAppVersion of ['3.18.0', '3.18.2', '3.19.1', '4.0.0.10870', '4.2.1', '5.0.0']) {
    const { client, tools } = await serve(zcodeAppVersion);
    assert.deepEqual(tools, ALL_TOOLS.filter(name => !NATIVE_SESSION_TOOLS.includes(name)), String(zcodeAppVersion));
    // 未公布的工具不能经 MCP 调用，控制器不会被触达
    for (const name of NATIVE_SESSION_TOOLS) {
      const gone = await client.callTool({ name, arguments: { session_id: 'sess_target', title: '新标题', archived: true, pinned: true } });
      assert.equal(gone.isError, true, `${zcodeAppVersion}: ${name}`);
    }
  }
  assert.deepEqual(touched, []);
});

test('list_crons 公布只读注解与可选工作区过滤，strict 拒绝未知与非法输入', async t => {
  const f = fixture(t);
  f.automation({ id: 'automation-alpha', title: '[pr-babysit] org/repo#1', created: 100 });
  f.automation({ id: 'automation-beta', workspace: 'D:\\work\\beta', key: 'kb', created: 300 });
  const { createMcpServer } = await import('../server.mjs');
  const server = await createMcpServer(f);
  const client = new Client({ name: 'automations-contract', version: '1.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  const tool = (await client.listTools()).tools.find(tool => tool.name === 'list_crons');
  assert.ok(tool);
  // schema 公布形状：两个可选过滤参数、无必填、strict 拒绝未知字段
  assert.deepEqual(Object.keys(tool.inputSchema.properties), ['workspace_path', 'workspace_key']);
  assert.equal(tool.inputSchema.required, undefined);
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.equal(tool.annotations.destructiveHint, false);
  assert.equal(tool.annotations.idempotentHint, true);
  const all = await client.callTool({ name: 'list_crons', arguments: {} });
  assert.equal(all.isError, undefined);
  assert.equal(all.structuredContent.source, 'local_tasks_index');
  assert.deepEqual(all.structuredContent.automations.map(a => a.automationId), ['automation-beta', 'automation-alpha']);
  assert.equal(all.structuredContent.total, 2);
  assert.match(all.content[0]?.text ?? '', /定时任务：本次 2 个，共 2 个/);
  const scoped = await client.callTool({ name: 'list_crons', arguments: { workspace_path: 'd:/work/beta/' } });
  assert.deepEqual(scoped.structuredContent.automations.map(a => a.automationId), ['automation-beta']);
  for (const invalid of [{ workspace_path: '' }, { workspace_path: 5 },
    { workspace_key: '' }, { unknown: 1 }, { limit: 50 }]) {
    const response = await client.callTool({ name: 'list_crons', arguments: invalid });
    assert.equal(response.isError, true, JSON.stringify(invalid));
  }
  // 空表是空列表而非错误；文本摘要保持简短
  const empty = fixture(t);
  const emptyServer = await createMcpServer(empty);
  const emptyClient = new Client({ name: 'automations-empty-contract', version: '1.0.0' });
  const [ect, est] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await emptyClient.close(); await emptyServer.close(); });
  await emptyServer.connect(est); await emptyClient.connect(ect);
  const bare = await emptyClient.callTool({ name: 'list_crons', arguments: {} });
  assert.equal(bare.isError, undefined);
  assert.deepEqual(bare.structuredContent, { source: 'local_tasks_index', automations: [], total: 0 });
  assert.match(bare.content[0]?.text ?? '', /定时任务：本次 0 个，共 0 个/);
});

test('get_current_session 回显发起会话的本机自省信息，不接受参数', async t => {
  const f = fixture(t);
  f.task({ id: 'sess_parent', title: '索引标题', workspace: 'D:\\work\\alpha', updated: 42 });
  f.session({ id: 'sess_parent', title: 'CLI 标题', directory: 'D:\\work\\alpha', permission: { mode: 'yolo' } });
  const { createMcpServer } = await import('../server.mjs');
  const server = await createMcpServer({ ...f, zcodeAppVersion: LEGACY_ZCODE_APP_VERSION });
  const client = new Client({ name: 'self-introspect-contract', version: '1.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  const response = await client.callTool({ name: 'get_current_session', arguments: {}, _meta: { session_id: 'sess_parent' } });
  assert.equal(response.isError, undefined);
  const data = response.structuredContent;
  assert.equal(data.source, 'local_cli_databases');
  assert.equal(data.session_id, 'sess_parent');
  assert.equal(data.session_title, 'CLI 标题');
  assert.equal(data.index_title, '索引标题');
  assert.equal(data.workspace_path, 'D:\\work\\alpha');
  assert.equal(data.permission_mode, 'yolo');
  assert.equal(data.index_matches.length, 1);
  assert.equal(data.index_matches[0].session_id, 'sess_parent');
  assert.equal(data.index_matches[0].permission_mode, 'build');
  assert.equal(data.index_matches[0].updated_at, 42);
  assert.match(response.content[0]?.text ?? '', /当前会话.*sess_parent/);
  assert.ok(!response.content[0].text.includes('index_matches'));
  assert.equal((await client.callTool({ name: 'get_current_session', arguments: { session_id: 'sess_forged' }, _meta: { session_id: 'sess_parent' } })).isError, true);
});

test('完整数据随文本交付：3.19 起的宿主与应用版本未知时，模型都能从 content 读到', async t => {
  const { createMcpServer } = await import('../server.mjs');
  // 宿主 3.19 起只在 content 没有可见块时才把 structuredContent 交给模型，模型看到的就是这些文本块
  const delivered = response => {
    const [summary, json] = response.content.map(block => block.text).join('\n').split('\n');
    return { summary, data: JSON.parse(json) };
  };
  for (const zcodeAppVersion of ['3.19.0.10774', '3.19.1', '4.0.0', '4.0.0.10870', undefined]) {
    const f = fixture(t), label = String(zcodeAppVersion);
    f.task({ id: 'sess_parent', title: '索引标题', workspace: 'D:\\work\\alpha', updated: 42 });
    f.session({ id: 'sess_parent', title: 'CLI 标题', directory: 'D:\\work\\alpha', permission: { mode: 'yolo' } });
    f.message({ id: 'msg_user', session: 'sess_parent', sequence: 0, parts: [{ type: 'text', text: '实现只读工具' }] });
    const server = await createMcpServer({ ...f, zcodeAppVersion });
    const client = new Client({ name: 'full-text-contract', version: '1.0.0' });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    t.after(async () => { await client.close(); await server.close(); });
    await server.connect(st); await client.connect(ct);
    const current = await client.callTool({ name: 'get_current_session', arguments: {}, _meta: { session_id: 'sess_parent' } });
    assert.equal(current.isError, undefined, label);
    assert.equal(delivered(current).summary, '当前会话：sess_parent。', label);
    assert.deepEqual(delivered(current).data, current.structuredContent, label);
    assert.equal(delivered(current).data.session_title, 'CLI 标题', label);
    assert.equal(delivered(current).data.permission_mode, 'yolo', label);
    const list = await client.callTool({ name: 'list_sessions', arguments: {} });
    assert.equal(delivered(list).summary, '会话：本次 1 个，共 1 个。', label);
    assert.deepEqual(delivered(list).data, list.structuredContent, label);
    const chat = await client.callTool({ name: 'read_session', arguments: { session_id: 'sess_parent' } });
    assert.equal(delivered(chat).summary, '已读取 1 条消息。', label);
    assert.equal(delivered(chat).data.messages[0].text, '实现只读工具', label);
    // 正文只随 JSON 进入文本一次：简报行不含正文，宿主也不再追加 structuredContent
    assert.equal(chat.content.map(block => block.text).join('\n').split('实现只读工具').length - 1, 1, label);
    // 工件工具与面板专用通道在同一处注册：模型可见的 set_artifacts 同样随文本交付
    const written = await client.callTool({ name: 'set_artifacts', arguments: { expected_revision: 0,
      upsert: [{ kind: 'file', ref: 'D:/fixture/规格.md', label: '规格', purpose: '核对' }] }, _meta: { session_id: 'sess_parent' } });
    assert.equal(delivered(written).data.upserted, 1, label);
    await client.close();
  }
});

test('get_current_session 未落库时字段可空，来源未知或冲突按错误回报并给出候选', async t => {
  const f = fixture(t);
  const { createMcpServer } = await import('../server.mjs');
  // 错误简报的长度上限只对旧宿主的纯摘要成立
  const server = await createMcpServer({ ...f, zcodeAppVersion: LEGACY_ZCODE_APP_VERSION });
  const client = new Client({ name: 'self-introspect-degraded-contract', version: '1.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  const bare = await client.callTool({ name: 'get_current_session', arguments: {}, _meta: { session_id: 'sess_subagent' } });
  assert.equal(bare.isError, undefined);
  assert.deepEqual(bare.structuredContent, { source: 'local_cli_databases', session_id: 'sess_subagent',
    session_title: null, index_title: null, workspace_path: null, permission_mode: null, index_matches: [] });
  const unknown = await client.callTool({ name: 'get_current_session', arguments: {} });
  assert.equal(unknown.isError, true);
  assert.ok(unknown.structuredContent.error.startsWith('caller_unknown:'), unknown.structuredContent.error);
  assert.match(unknown.content[0]?.text ?? '', /操作失败.*caller_unknown/);
  assert.ok(Array.from(unknown.content[0].text).length <= 160, '错误报告保持简短，完整错误仍在 structuredContent');
  const conflict = await client.callTool({ name: 'get_current_session', arguments: {},
    _meta: { session_id: 'sess_a', 'com.zcode/request-context': { session_id: 'sess_b' } } });
  assert.equal(conflict.isError, true);
  assert.equal(conflict.structuredContent.code, 'caller_context_conflict');
  assert.deepEqual(conflict.structuredContent.possible_session_ids, ['sess_a', 'sess_b']);
});

test('创建和发信自动读取每次 MCP 请求的来源会话，接口不接受手填来源 ID', async t => {
  const f = fixture(t), calls = [];
  const { createMcpServer } = await import('../server.mjs');
  const controller = Object.fromEntries(['startSession', 'sendMessage'].map(method => [method, async args => {
    calls.push({ method, args });
    return { session_id: 'sess_child', ...args };
  }]));
  const server = await createMcpServer(f, { controller });
  const client = new Client({ name: 'origin-contract', version: '1.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  const listed = await client.listTools();
  assert.equal(Object.hasOwn(listed.tools.find(tool => tool.name === 'start_session').inputSchema.properties, 'creator'), false);
  assert.equal(Object.hasOwn(listed.tools.find(tool => tool.name === 'send_message').inputSchema.properties, 'deliverer'), false);
  const created = await client.callTool({ name: 'start_session', arguments: { workspace_path: 'D:/fixture', message: 'hello' },
    _meta: { 'com.zcode/request-context': { session_id: 'sess_parent' } } });
  assert.equal(created.isError, undefined);
  assert.equal(calls[0].args.creator, 'sess_parent');
  const sent = await client.callTool({ name: 'send_message', arguments: { session_id: 'sess_child', message: 'next' },
    _meta: { session_id: 'sess_subagent_sender' } });
  assert.equal(sent.isError, undefined);
  assert.equal(calls[1].args.deliverer, 'sess_subagent_sender');
  assert.equal(calls[1].args.session_id, 'sess_child');
  for (const [name, args] of [
    ['start_session', { workspace_path: 'D:/fixture', message: 'hello', creator: 'sess_forged' }],
    ['send_message', { session_id: 'sess_child', message: 'next', deliverer: 'sess_forged' }]
  ]) assert.equal((await client.callTool({ name, arguments: args, _meta: { session_id: 'sess_parent' } })).isError, true);
  assert.equal(calls.length, 2);
});

test('send_message 投递策略可省略或显式 guide/queue，不允许强制抢占模式', async t => {
  const f = fixture(t), calls = [];
  const { createMcpServer } = await import('../server.mjs');
  const server = await createMcpServer(f, { controller: { sendMessage: async args => { calls.push(args); return args; } } });
  const client = new Client({ name: 'delivery-contract', version: '1.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  for (const delivery_mode of [undefined, 'guide', 'queue']) {
    const args = { session_id: 'sess_target', message: 'hello', ...(delivery_mode === undefined ? {} : { delivery_mode }) };
    const result = await client.callTool({ name: 'send_message', arguments: args, _meta: { session_id: 'sess_sender' } });
    assert.equal(result.isError, undefined);
    assert.equal(calls.at(-1).delivery_mode, delivery_mode);
    assert.equal(calls.at(-1).deliverer, 'sess_sender');
  }
  const rejected = await client.callTool({ name: 'send_message', arguments: {
    session_id: 'sess_target', message: 'hello', delivery_mode: 'startNow'
  }, _meta: { session_id: 'sess_sender' } });
  assert.equal(rejected.isError, true);
  assert.equal(calls.length, 3);
});

test('reset_cron_tools_visibility 固定发给当前会话并立即排队，描述只讲使用时机与下一轮效果', async t => {
  const f = fixture(t), calls = [];
  const { createMcpServer } = await import('../server.mjs');
  const controller = { resetCronToolsVisibility: async args => {
    calls.push(args);
    return { source: 'original_host', session_id: args.session_id, workspace_path: 'D:/fixture',
      input_id: 'input_fixture', requested_delivery_mode: 'queue', delivery_status: 'accepted' };
  } };
  const server = await createMcpServer(f, { controller });
  const client = new Client({ name: 'reset-cron-contract', version: '1.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  const tool = (await client.listTools()).tools.find(tool => tool.name === 'reset_cron_tools_visibility');
  assert.ok(tool);
  assert.deepEqual(Object.keys(tool.inputSchema.properties), ['instruction']);
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.equal(tool.annotations.readOnlyHint, false);
  assert.equal(tool.annotations.idempotentHint, false);
  assert.match(tool.description, /自动化轮/);
  assert.match(tool.description, /人工轮/);
  assert.match(tool.description, /立即结束本轮/);
  for (const banned of ['denylist', 'denyList', 'RPC', 'requestedDelivery', 'sendConversationCommandV4',
    'heldQueueDisposition', 'envelope', 'zcode-agent', 'zcode-task', 'V4', '协议', '通道'])
    assert.ok(!tool.description.includes(banned), `描述不得出现内部实现词汇：${banned}`);
  const first = await client.callTool({ name: 'reset_cron_tools_visibility', arguments: {}, _meta: { session_id: 'sess_self' } });
  assert.equal(first.isError, undefined);
  assert.equal(calls[0].session_id, 'sess_self', '目标由本次请求的会话定位');
  assert.equal(calls[0].instruction, undefined);
  assert.equal(calls[0].deliverer, 'sess_self');
  assert.equal(calls[0].originWarning, undefined);
  const second = await client.callTool({ name: 'reset_cron_tools_visibility',
    arguments: { instruction: '下一轮删除 automation-fixture 并重建' }, _meta: { 'com.zcode/request-context': { session_id: 'sess_self' } } });
  assert.equal(second.isError, undefined);
  assert.equal(calls[1].session_id, 'sess_self');
  assert.equal(calls[1].instruction, '下一轮删除 automation-fixture 并重建');
  assert.equal(calls[1].deliverer, 'sess_self');
  for (const invalid of [{ session_id: 'sess_other' }, { instruction: ' ' }, { delivery_mode: 'queue' }, { workspace_path: 'D:/fixture' }]) {
    assert.equal((await client.callTool({ name: 'reset_cron_tools_visibility', arguments: invalid, _meta: { session_id: 'sess_self' } })).isError, true,
      JSON.stringify(invalid));
  }
  assert.equal(calls.length, 2, '非法输入未到达 controller');
  const unknown = await client.callTool({ name: 'reset_cron_tools_visibility', arguments: {} });
  assert.equal(unknown.isError, true);
  assert.ok(unknown.structuredContent.error.startsWith('caller_unknown:'), unknown.structuredContent.error);
  const conflict = await client.callTool({ name: 'reset_cron_tools_visibility', arguments: {},
    _meta: { session_id: 'sess_a', 'com.zcode/request-context': { session_id: 'sess_b' } } });
  assert.equal(conflict.isError, true);
  assert.equal(conflict.structuredContent.code, 'caller_context_conflict');
  assert.deepEqual(conflict.structuredContent.possible_session_ids, ['sess_a', 'sess_b']);
  assert.equal(calls.length, 2, '来源未知或冲突时不发唤醒消息');
});

test('请求缺少会话 ID 时按 trace_id 和工具名从本地调用记录精确定位来源', async t => {
  const f = fixture(t), calls = [];
  f.history.exec(`CREATE TABLE tool_usage (session_id TEXT, trace_id TEXT, tool_name TEXT);
    INSERT INTO tool_usage VALUES ('sess_parent', 'trace_create', 'mcp__fixture__start_session');
    INSERT INTO tool_usage VALUES ('sess_parent', 'trace_create', 'mcp__fixture__start_session');
    INSERT INTO tool_usage VALUES ('sess_wrong', 'trace_create', 'mcp__fixture__read_session');
    INSERT INTO tool_usage VALUES ('sess_sender', 'trace_send', 'mcp__fixture__send_message');`);
  const { createMcpServer } = await import('../server.mjs');
  const controller = Object.fromEntries(['startSession', 'sendMessage'].map(method => [method, async args => {
    calls.push({ method, args }); return args;
  }]));
  const server = await createMcpServer(f, { controller });
  const client = new Client({ name: 'trace-contract', version: '1.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  const created = await client.callTool({ name: 'start_session', arguments: { workspace_path: 'D:/fixture', message: 'hello' },
    _meta: { trace_id: 'trace_create' } });
  assert.equal(created.isError, undefined);
  assert.equal(calls[0].args.creator, 'sess_parent');
  const sent = await client.callTool({ name: 'send_message', arguments: { session_id: 'sess_child', message: 'next' },
    _meta: { 'com.zcode/request-context': { trace_id: 'trace_send' } } });
  assert.equal(sent.isError, undefined);
  assert.equal(calls[1].args.deliverer, 'sess_sender');
  assert.equal(f.history.prepare('SELECT COUNT(*) n FROM tool_usage').get().n, 4);
});

test('来源缺失或元数据损坏时在创建和发信前报错', async t => {
  const f = fixture(t), calls = [];
  f.history.exec(`CREATE TABLE tool_usage (session_id TEXT, trace_id TEXT, tool_name TEXT);
    INSERT INTO tool_usage VALUES ('sess_a', 'trace_shared', 'mcp__fixture__start_session');
    INSERT INTO tool_usage VALUES ('sess_b', 'trace_shared', 'mcp__fixture__start_session');
    INSERT INTO tool_usage VALUES ('sess_a', 'trace_shared', 'mcp__fixture__send_message');
    INSERT INTO tool_usage VALUES ('sess_b', 'trace_shared', 'mcp__fixture__send_message');`);
  const { createMcpServer } = await import('../server.mjs');
  const controller = Object.fromEntries(['startSession', 'sendMessage'].map(method => [method, async args => {
    calls.push({ method, args }); return args;
  }]));
  const server = await createMcpServer(f, { controller });
  const client = new Client({ name: 'unknown-origin-contract', version: '1.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  for (const [meta, error] of [
    [undefined, 'caller_unknown'],
    [{ session_id: ' ' }, 'caller_context_invalid'],
    [{ session_id: 42 }, 'caller_context_invalid'],
    [{ 'com.zcode/request-context': null }, 'caller_context_invalid'],
    [{ trace_id: 'trace_not_recorded' }, 'caller_unknown'],
  ]) for (const [name, args] of [
    ['start_session', { workspace_path: 'D:/fixture', message: 'hello' }],
    ['send_message', { session_id: 'sess_child', message: 'next' }]
  ]) {
    const response = await client.callTool({ name, arguments: args, ...(meta === undefined ? {} : { _meta: meta }) });
    assert.equal(response.isError, true);
    assert.ok(response.structuredContent.error.startsWith(error + ':'), response.structuredContent.error);
    assert.equal(response.structuredContent.session_id, undefined);
  }
  assert.equal(calls.length, 0);
});

test('来源冲突降级为警告并继续创建和发信，候选来源仅作为未确认信息写入 notice', async t => {
  const f = fixture(t), prompts = [];
  f.history.exec(`CREATE TABLE tool_usage (session_id TEXT, trace_id TEXT, tool_name TEXT);
    INSERT INTO tool_usage VALUES ('sess_a', 'trace_shared', 'mcp__fixture__start_session');
    INSERT INTO tool_usage VALUES ('sess_b', 'trace_shared', 'mcp__fixture__start_session');
    INSERT INTO tool_usage VALUES ('sess_a', 'trace_shared', 'mcp__fixture__send_message');
    INSERT INTO tool_usage VALUES ('sess_b', 'trace_shared', 'mcp__fixture__send_message');`);
  const { createSessionController } = await import('../control.mjs');
  const { createMcpServer } = await import('../server.mjs');
  const controller = createSessionController({ reader: { readSession: () => ({ session: { workspace_path: 'D:/fixture' } }),
    sessionMode: () => ({ mode: 'build', observed: ['build'] }) },
    setTitlePolicy: async () => {},
    connect: async () => ({ workspacePath: 'D:/fixture', close() {}, call: async (channel, method, params) => {
      if (method === 'helloConversationV4') return { kind: 'hello', protocolVersion: 3, clientMode: 'web-remote-replayable' };
      if (method === 'createTask' || method === 'getTaskMeta') return { taskId: 'sess_child', workspacePath: 'D:/fixture', title: '默认标题' };
      if (method === 'sendPrompt') prompts.push(params[0]);
      if (method === 'sendConversationCommandV4') {
        const { envelope } = params[0];
        prompts.push({ taskId: envelope.sessionId, content: envelope.payload.text });
        return { commandId: envelope.commandId, status: 'accepted', revisionAtDecision: 1,
          result: { type: 'inputAccepted', inputId: envelope.commandId, delivery: 'queue' } };
      }
    } }) });
  const server = await createMcpServer(f, { controller });
  const client = new Client({ name: 'conflicting-origin-contract', version: '1.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  for (const [meta, code, candidates] of [
    [{ session_id: 'sess_a', 'com.zcode/request-context': { session_id: 'sess_b' } }, 'caller_context_conflict', ['sess_a', 'sess_b']],
    [{ trace_id: 'trace_shared' }, 'caller_ambiguous', ['sess_a', 'sess_b']],
    [{ trace_id: 'trace_a', 'com.zcode/request-context': { trace_id: 'trace_b' } }, 'caller_context_conflict', []]
  ]) for (const [name, args, role] of [
    ['start_session', { workspace_path: 'D:/fixture', message: 'hello' }, 'creator'],
    ['send_message', { session_id: 'sess_child', message: 'next' }, 'deliverer']
  ]) {
    const response = await client.callTool({ name, arguments: args, _meta: meta });
    assert.equal(response.isError, undefined);
    assert.equal(response.structuredContent.delivery_status, 'accepted');
    assert.equal(response.structuredContent[role], undefined);
    assert.equal(response.structuredContent.warnings[0].code, code);
    assert.deepEqual(response.structuredContent.warnings[0].possible_session_ids, candidates);
    assert.ok(!prompts.at(-1).content.includes(` ${role}="`));
    assert.ok(prompts.at(-1).content.includes('session could not be confirmed'));
    if (candidates.length) assert.ok(prompts.at(-1).content.includes(`Possible ${role} session IDs (unverified): ["sess_a","sess_b"]`));
  }
  assert.equal(prompts.length, 6);
});

test('start_session 从 CLI 权限继承而非陈旧任务索引，显式指定优先，不可继承时回落并警告', async t => {
  const f = fixture(t), calls = [];
  f.task({ id: 'sess_parent', mode: 'build' });
  f.session({ id: 'sess_parent', permission: { mode: 'yolo' } });
  f.task({ id: 'sess_ghost', mode: 'yolo' });
  f.task({ id: 'sess_dirty', mode: 'yolo' });
  f.session({ id: 'sess_dirty', permission: { mode: 'legacy-autoEdit' } });
  const { createMcpServer } = await import('../server.mjs');
  const controller = { startSession: async args => { calls.push(args); return { session_id: 'sess_child' }; } };
  const server = await createMcpServer(f, { controller });
  const client = new Client({ name: 'permission-inherit-contract', version: '1.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  const call = (arguments_, meta) => client.callTool({ name: 'start_session', arguments: arguments_, _meta: meta });
  const inherited = await call({ workspace_path: 'D:/fixture', message: 'a' }, { session_id: 'sess_parent' });
  assert.equal(inherited.isError, undefined);
  assert.equal(calls[0].permissionMode, 'yolo');
  assert.equal(calls[0].permissionWarning, undefined);
  const explicit = await call({ workspace_path: 'D:/fixture', message: 'b', permission_mode: 'plan' }, { session_id: 'sess_parent' });
  assert.equal(explicit.isError, undefined);
  assert.equal(calls[1].permissionMode, 'plan');
  for (const [index, origin] of [[2, { session_id: 'sess_ghost' }], [3, { session_id: 'sess_dirty' }]]) {
    const response = await call({ workspace_path: 'D:/fixture', message: 'c' + index }, origin);
    assert.equal(response.isError, undefined);
    assert.equal(calls[index].permissionMode, undefined);
    assert.equal(calls[index].permissionWarning.code, 'permission_not_inherited');
    assert.deepEqual(calls[index].permissionWarning.observed_modes, index === 2 ? [] : ['legacy-autoEdit']);
  }
  assert.equal((await call({ workspace_path: 'D:/fixture', message: 'd', permission_mode: 'autoEdit' }, { session_id: 'sess_parent' })).isError, true);
  assert.equal(calls.length, 4);
});

test('省略工作目录的会话控制等待真实异步 SQLite 读取', async t => {
  const f = fixture(t);
  f.task({ id: 'sess_async_target', workspace: 'D:/fixture' });
  f.session({ id: 'sess_async_target', directory: 'D:/fixture' });
  const { createSessionReader } = await import('../sessions.mjs');
  const { createSessionController } = await import('../control.mjs');
  let closed = false;
  const controller = createSessionController({ reader: createSessionReader(f),
    connect: async target => {
      assert.equal(target.workspacePath, 'D:/fixture');
      assert.equal(target.sessionId, 'sess_async_target');
      return { workspacePath: target.workspacePath, close() { closed = true; },
        call: async () => ({ meta: { taskId: 'sess_async_target', status: 'completed' } }) };
    } });
  assert.equal((await controller.getSessionStatus({ session_id: 'sess_async_target' })).status, 'completed');
  assert.equal(closed, true);
});

test('start_session 继承与首发后确认共用 CLI 库，索引分叉不误判，真实差异保留提交回执', async t => {
  const f = fixture(t), calls = [];
  f.task({ id: 'sess_parent', mode: 'build' });
  f.session({ id: 'sess_parent', permission: { mode: 'yolo' } });
  const { createSessionReader } = await import('../sessions.mjs');
  const { createSessionController } = await import('../control.mjs');
  const { createMcpServer } = await import('../server.mjs');
  let child = 0;
  const controller = createSessionController({ reader: createSessionReader(f), setTitlePolicy: async () => {},
    connect: async () => ({ workspacePath: 'D:/fixture', close() {}, call: async (channel, method, params) => {
      calls.push({ method, params });
      if (method === 'createTask') {
        child++;
        f.task({ id: `sess_child_${child}`, workspace: 'D:/fixture', mode: 'build' });
        return { taskId: `sess_child_${child}`, workspacePath: 'D:/fixture', title: '默认标题', mode: 'build' };
      }
      if (method === 'sendPrompt') f.session({ id: params[0].taskId, directory: 'D:/fixture', permission: { mode: child === 1 ? 'yolo' : 'build' } });
    } }) });
  const server = await createMcpServer(f, { controller });
  const client = new Client({ name: 'permission-single-source-contract', version: '1.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  const call = () => client.callTool({ name: 'start_session', arguments: { workspace_path: 'D:/fixture', message: '开局正文' }, _meta: { session_id: 'sess_parent' } });
  const created = await call();
  assert.equal(created.isError, undefined);
  assert.equal(created.structuredContent.permission_mode, 'yolo');
  assert.equal(created.structuredContent.delivery_status, 'accepted');
  assert.equal(created.structuredContent.warnings, undefined);
  const mismatch = await call();
  assert.equal(mismatch.isError, true);
  assert.match(mismatch.structuredContent.error, /permission_not_confirmed.*请求 yolo，读回 build/);
  assert.equal(mismatch.structuredContent.permission_mode, 'build');
  assert.equal(mismatch.structuredContent.delivery_status, 'accepted');
  assert.ok(mismatch.structuredContent.input_id);
  assert.deepEqual(calls.filter(c => c.method === 'createTask').map(c => c.params[0].mode), ['yolo', 'yolo']);
  assert.equal(calls.filter(c => c.method === 'sendPrompt').length, 2);
});

test('CLI 权限探测异常时继承回落为 Host 默认权限，不阻断创建', async t => {
  const f = fixture(t), calls = [];
  const { createMcpServer } = await import('../server.mjs');
  const controller = { startSession: async args => { calls.push(args); return { session_id: 'sess_child' }; } };
  const server = await createMcpServer(f, { controller });
  const client = new Client({ name: 'permission-probe-failure-contract', version: '1.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  f.history.exec('DROP TABLE session');
  const response = await client.callTool({ name: 'start_session', arguments: { workspace_path: 'D:/fixture', message: 'hello' },
    _meta: { session_id: 'sess_parent' } });
  assert.equal(response.isError, undefined);
  assert.equal(calls[0].permissionMode, undefined);
  assert.equal(calls[0].permissionWarning.code, 'permission_not_inherited');
  assert.equal(Object.hasOwn(calls[0].permissionWarning, 'observed_modes'), false);
});

test('来源冲突时不继承权限也不叠加权限警告，仅保留来源警告', async t => {
  const f = fixture(t), calls = [];
  f.task({ id: 'sess_a', mode: 'yolo' });
  f.task({ id: 'sess_b', mode: 'yolo' });
  f.history.exec(`CREATE TABLE tool_usage (session_id TEXT, trace_id TEXT, tool_name TEXT);
    INSERT INTO tool_usage VALUES ('sess_a', 'trace_shared', 'mcp__fixture__start_session');
    INSERT INTO tool_usage VALUES ('sess_b', 'trace_shared', 'mcp__fixture__start_session');`);
  const { createMcpServer } = await import('../server.mjs');
  const controller = { startSession: async args => { calls.push(args); return { session_id: 'sess_child' }; } };
  const server = await createMcpServer(f, { controller });
  const client = new Client({ name: 'permission-conflict-contract', version: '1.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  const response = await client.callTool({ name: 'start_session', arguments: { workspace_path: 'D:/fixture', message: 'hello' },
    _meta: { trace_id: 'trace_shared' } });
  assert.equal(response.isError, undefined);
  assert.equal(calls[0].permissionMode, undefined);
  assert.equal(calls[0].permissionWarning, undefined);
  assert.equal(calls[0].originWarning.code, 'caller_ambiguous');
});

test('本地调用记录中的 NULL 或空白来源 ID 在进入写流程前报告损坏', async t => {
  const f = fixture(t), calls = [];
  f.history.exec(`CREATE TABLE tool_usage (session_id TEXT, trace_id TEXT, tool_name TEXT);
    INSERT INTO tool_usage VALUES (NULL, 'trace_null', 'mcp__fixture__start_session');
    INSERT INTO tool_usage VALUES (' ', 'trace_blank', 'mcp__fixture__start_session');
    INSERT INTO tool_usage VALUES (NULL, 'trace_null', 'mcp__fixture__send_message');
    INSERT INTO tool_usage VALUES ('', 'trace_empty', 'mcp__fixture__send_message');`);
  const { createMcpServer } = await import('../server.mjs');
  const controller = Object.fromEntries(['startSession', 'sendMessage'].map(method => [method, async args => {
    calls.push({ method, args }); return args;
  }]));
  const server = await createMcpServer(f, { controller });
  const client = new Client({ name: 'corrupt-history-origin-contract', version: '1.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  for (const [name, args, trace] of [
    ['start_session', { workspace_path: 'D:/fixture', message: 'hello' }, 'trace_null'],
    ['start_session', { workspace_path: 'D:/fixture', message: 'hello' }, 'trace_blank'],
    ['send_message', { session_id: 'sess_child', message: 'next' }, 'trace_null'],
    ['send_message', { session_id: 'sess_child', message: 'next' }, 'trace_empty']
  ]) {
    const response = await client.callTool({ name, arguments: args, _meta: { trace_id: trace } });
    assert.equal(response.isError, true);
    assert.match(response.structuredContent.error, /^caller_context_invalid:/);
  }
  assert.equal(calls.length, 0);
});

test('自动定位的 ID 进入开局和后续消息 XML 及回执，不混入接收方 ID', async t => {
  const f = fixture(t), prompts = [];
  const { createSessionController } = await import('../control.mjs');
  const { createMcpServer } = await import('../server.mjs');
  const controller = createSessionController({ reader: { readSession: () => ({ session: { workspace_path: 'D:/fixture' } }),
    sessionMode: () => ({ mode: 'build', observed: ['build'] }) },
    setTitlePolicy: async () => {},
    connect: async () => ({ workspacePath: 'D:/fixture', close() {}, call: async (channel, method, params) => {
      if (method === 'helloConversationV4') return { kind: 'hello', protocolVersion: 3, clientMode: 'web-remote-replayable' };
      if (method === 'createTask' || method === 'getTaskMeta') return { taskId: 'sess_child', workspacePath: 'D:/fixture', title: '默认标题' };
      if (method === 'sendPrompt') prompts.push(params[0]);
      if (method === 'sendConversationCommandV4') {
        const { envelope } = params[0];
        prompts.push({ taskId: envelope.sessionId, content: envelope.payload.text });
        return { commandId: envelope.commandId, status: 'accepted', revisionAtDecision: 1,
          result: { type: 'inputAccepted', inputId: envelope.commandId, delivery: 'queue' } };
      }
    } }) });
  const server = await createMcpServer(f, { controller });
  const client = new Client({ name: 'origin-message-contract', version: '1.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  const created = await client.callTool({ name: 'start_session', arguments: { workspace_path: 'D:/fixture', message: '开局正文' },
    _meta: { session_id: 'sess_parent', 'com.zcode/request-context': { session_id: 'sess_parent' } } });
  assert.equal(created.structuredContent.creator, 'sess_parent');
  assert.equal(created.structuredContent.session_id, 'sess_child');
  assert.equal(prompts[0].taskId, 'sess_child');
  assert.equal(prompts[0].content, '<created-by-other-session creator="sess_parent">\n<notice>\nYou are a new zcode session created by another zcode session or the system, instead of directly by the user.\n</notice>\n开局正文\n</created-by-other-session>');
  const sent = await client.callTool({ name: 'send_message', arguments: { session_id: 'sess_child', message: '后续正文' },
    _meta: { session_id: 'sess_sender' } });
  assert.equal(sent.structuredContent.deliverer, 'sess_sender');
  assert.equal(sent.structuredContent.session_id, 'sess_child');
  assert.equal(prompts[1].taskId, 'sess_child');
  assert.equal(prompts[1].content, '<delivered-by-other-session deliverer="sess_sender">\n<notice>\nThe message in this block was delivered by other zcode session or the system, instead of the user.\n</notice>\n后续正文\n</delivered-by-other-session>');
});

test('MCP 额度查询路由与重置表单确认；不支持确认或自行填 confirmed 字段时拒绝', async t => {
  const f = fixture(t), prompts = [], resetCalls = [];
  const { createMcpServer } = await import('../server.mjs');
  const controller = { getGlmBalance: async args => ({ source: 'fixture', workspace_path: args.workspace_path }),
    resetGlmQuota: async (args, { requestConfirmation }) => {
      resetCalls.push(args);
      const decision = await requestConfirmation({ account: 'fixture***', reset_type: args.reset_type, available_cards: 3, earliest_expires_at: '2027-01-15T09:00:00Z', remaining_percent: 16, retry: false });
      return { used: decision.action === 'accept' && decision.content.confirm === true };
    } };
  const server = await createMcpServer(f, { controller });
  const client = new Client({ name: 'confirmation-client', version: '1.0.0' }, { capabilities: { elicitation: { form: {} } } });
  client.setRequestHandler(ElicitRequestSchema, async request => { prompts.push(request.params); return { action: 'accept', content: { confirm: true } }; });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  const args = { workspace_path: 'D:/fixture', reset_type: 'FIVE_HOUR' };
  assert.equal((await client.callTool({ name: 'get_glm_balance', arguments: { workspace_path: 'D:/fixture' } })).structuredContent.source, 'fixture');
  assert.equal((await client.callTool({ name: 'reset_glm_quota', arguments: { ...args, confirmed: true } })).isError, true);
  assert.equal((await client.callTool({ name: 'reset_glm_quota', arguments: { ...args, reset_type: 'MONTH' } })).isError, true);
  assert.equal(resetCalls.length, 0);
  assert.equal((await client.callTool({ name: 'reset_glm_quota', arguments: args })).structuredContent.used, true);
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].requestedSchema.properties.confirm.default, false);
  assert.match(prompts[0].message, /一张/);
  const plainServer = await createMcpServer(f, { controller });
  const plainClient = new Client({ name: 'no-confirmation', version: '1.0.0' });
  const [pct, pst] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await plainClient.close(); await plainServer.close(); });
  await plainServer.connect(pst); await plainClient.connect(pct);
  const blocked = await plainClient.callTool({ name: 'reset_glm_quota', arguments: args });
  assert.equal(blocked.isError, true);
  assert.match(blocked.structuredContent.error, /confirmation_unavailable/);
  assert.equal(resetCalls.length, 1);
});

test('三个写工具转交已验证参数，拒绝空开局和未知字段，部分创建错误返回会话 ID', async t => {
  const f = fixture(t), calls = [];
  const { createMcpServer } = await import('../server.mjs');
  const controller = Object.fromEntries(['renameSession', 'startSession', 'sendMessage'].map(method => [method, async args => {
    calls.push({ method, args });
    if (args.message === 'fail') throw Object.assign(new Error('send failed'), { partial_result: { session_id: 'sess_created' } });
    return { session_id: 'sess_created', title: args.title ?? '默认标题' };
  }]));
  const server = await createMcpServer(f, { controller });
  const client = new Client({ name: 'write-contract', version: '1.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  for (const [name, args] of [
    ['start_session', { workspace_path: 'D:/fixture', message: 'hello', model: { provider_id: 'fixture', model_id: 'flash', reasoning_level: 'low' } }],
    ['send_message', { session_id: 'sess_created', message: 'next' }],
    ['rename_session', { session_id: 'sess_created', title: '测试' }]
  ]) assert.equal((await client.callTool({ name, arguments: args, _meta: { session_id: name === 'send_message' ? 'sess_sender' : 'sess_parent' } })).structuredContent.session_id, 'sess_created');
  assert.equal(calls.length, 3);
  assert.equal(calls[0].args.creator, 'sess_parent');
  assert.equal(calls[1].args.deliverer, 'sess_sender');
  assert.equal((await client.callTool({ name: 'start_session', arguments: { workspace_path: 'D:/fixture', message: 'hello', creator: ' ' } })).isError, true);
  assert.equal((await client.callTool({ name: 'send_message', arguments: { session_id: 'sess_created', message: 'hello', deliverer: ' ' } })).isError, true);
  assert.equal((await client.callTool({ name: 'start_session', arguments: { workspace_path: 'D:/fixture', message: 'hello', deliverer: 'sess_sender' } })).isError, true);
  assert.equal((await client.callTool({ name: 'send_message', arguments: { session_id: 'sess_created', message: 'hello', creator: 'sess_parent' } })).isError, true);
  assert.equal((await client.callTool({ name: 'start_session', arguments: { workspace_path: 'D:/fixture', message: ' ' } })).isError, true);
  assert.equal((await client.callTool({ name: 'send_message', arguments: { session_id: 'sess_created', message: 'hello', sql: 'write' } })).isError, true);
  assert.equal(calls.length, 3);
  const failed = await client.callTool({ name: 'start_session', arguments: { workspace_path: 'D:/fixture', message: 'fail' }, _meta: { session_id: 'sess_parent' } });
  assert.equal(failed.isError, true);
  assert.equal(failed.structuredContent.session_id, 'sess_created');
});

test('renameSession 写后复核：CLI 会话库持续不一致时暴露 title_store_diverged，同步后无警告', async () => {
  const { createSessionController } = await import('../control.mjs');
  const probes = [];
  const make = sessionTitle => createSessionController({
    reader: { readSession: () => ({ session: { workspace_path: 'D:/fixture' } }),
      sessionTitle: ({ session_id }) => { probes.push(session_id); return { index_title: '新标题', session_title: sessionTitle }; } },
    connect: async () => ({ workspacePath: 'D:/fixture', close() {}, call: async (channel, method) => {
      if (method === 'renameTask') return { taskId: 'sess_x', title: '新标题' };
      if (method === 'getTaskMeta') return { taskId: 'sess_x', workspacePath: 'D:/fixture', title: '新标题' };
    } }),
    delay: async () => {}
  });
  const diverged = await make('旧标题').renameSession({ workspace_path: 'D:/fixture', session_id: 'sess_x', title: '新标题' });
  assert.equal(diverged.title, '新标题', 'RPC 成功路径不受复核影响');
  assert.equal(diverged.warnings.length, 1);
  assert.equal(diverged.warnings[0].code, 'title_store_diverged');
  assert.equal(diverged.warnings[0].message.includes('旧标题'), true, '告警须带 CLI 库实际标题且用 message 字段（与来源警告一致）');
  assert.equal(probes.length, 3, '持续不一致时重试 3 次');
  const synced = await make('新标题').renameSession({ workspace_path: 'D:/fixture', session_id: 'sess_x', title: '新标题' });
  assert.equal(synced.warnings, undefined, '两库一致时不产生警告');
  assert.equal(probes.length, 4, '一致时只探测一次');
});

test('置顶工具转交已验证参数，置顶列表走本地索引且拒绝未知字段', async t => {
  const f = fixture(t), calls = [];
  f.task({ id: 'sess_pinned', title: '置顶会话', pinned: 1 });
  f.task({ id: 'sess_normal', title: '普通会话' });
  const { createMcpServer } = await import('../server.mjs');
  const controller = Object.fromEntries(['pinSession', 'unpinSession'].map(method => [method, async args => {
    calls.push({ method, args });
    return { source: 'original_host', session_id: args.session_id, workspace_path: 'D:\\fixture', pinned: method === 'pinSession' };
  }]));
  const server = await createMcpServer(f, { controller });
  const client = new Client({ name: 'pin-contract', version: '1.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  const pinned = await client.callTool({ name: 'pin_session', arguments: { session_id: 'sess_normal' } });
  assert.equal(pinned.isError, undefined);
  assert.deepEqual(pinned.structuredContent, { source: 'original_host', session_id: 'sess_normal', workspace_path: 'D:\\fixture', pinned: true });
  await client.callTool({ name: 'unpin_session', arguments: { session_id: 'sess_normal', workspace_path: 'D:/fixture' } });
  assert.deepEqual(calls, [
    { method: 'pinSession', args: { session_id: 'sess_normal' } },
    { method: 'unpinSession', args: { session_id: 'sess_normal', workspace_path: 'D:/fixture' } }
  ]);
  const listed = await client.callTool({ name: 'list_pinned_sessions', arguments: {} });
  assert.equal(listed.isError, undefined);
  assert.deepEqual(listed.structuredContent.sessions.map(s => s.session_id), ['sess_pinned']);
  assert.equal(listed.structuredContent.total, 1);
  assert.equal(listed.structuredContent.source, 'local_tasks_index');
  assert.equal((await client.callTool({ name: 'pin_session', arguments: { session_id: 'sess_normal', pinned: false } })).isError, true);
  assert.equal((await client.callTool({ name: 'unpin_session', arguments: { session_id: ' ' } })).isError, true);
  assert.equal((await client.callTool({ name: 'list_pinned_sessions', arguments: { unknown: 1 } })).isError, true);
  assert.equal(calls.length, 2);
});

test('set_cron_paused_and_resumed 公布暂停/恢复语义，严格校验参数并转交控制器，错误结构化返回', async t => {
  const f = fixture(t), calls = [];
  const { createMcpServer } = await import('../server.mjs');
  const receipt = { source: 'original_host', automation_id: 'automation-1', workspace_path: 'D:/fixture', enabled: false };
  const server = await createMcpServer(f, { controller: { setAutomationEnabled: async args => {
    calls.push(args);
    if (args.automation_id === 'automation_rejected') throw Object.assign(new Error('automation_write_failed: fixture'), {
      partial_result: { ...receipt, automation_id: args.automation_id, enabled: true } });
    return receipt;
  } } });
  const client = new Client({ name: 'automation-enabled-contract', version: '1.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  const tool = (await client.listTools()).tools.find(tool => tool.name === 'set_cron_paused_and_resumed');
  assert.ok(tool);
  assert.deepEqual(Object.keys(tool.inputSchema.properties), ['automation_id', 'enabled', 'workspace_path', 'workspace_key']);
  assert.equal(tool.inputSchema.properties.enabled.type, 'boolean');
  assert.equal(tool.inputSchema.required.includes('enabled'), true);
  assert.equal(tool.annotations.readOnlyHint, false);
  assert.equal(tool.annotations.destructiveHint, false);
  assert.equal(tool.annotations.idempotentHint, true);
  assert.match(tool.description, /暂停|恢复/);
  const args = { automation_id: 'automation-1', enabled: false, workspace_path: 'D:/fixture', workspace_key: 'fixture-key' };
  const accepted = await client.callTool({ name: 'set_cron_paused_and_resumed', arguments: args });
  assert.equal(accepted.isError, undefined);
  assert.deepEqual(accepted.structuredContent, receipt);
  assert.deepEqual(calls, [args]);
  for (const invalid of [{}, { automation_id: 'automation-1', workspace_path: 'D:/fixture' },
    { automation_id: 'automation-1', enabled: 'false', workspace_path: 'D:/fixture' },
    { automation_id: 'automation-1', enabled: 1, workspace_path: 'D:/fixture' },
    { automation_id: ' ', enabled: false, workspace_path: 'D:/fixture' },
    { automation_id: 'automation-1', enabled: false, workspace_path: ' ' },
    { automation_id: 'automation-1', enabled: false, force: true }]) {
    assert.equal((await client.callTool({ name: 'set_cron_paused_and_resumed', arguments: invalid })).isError, true, JSON.stringify(invalid));
  }
  assert.equal(calls.length, 1);
  const rejected = await client.callTool({ name: 'set_cron_paused_and_resumed', arguments: { automation_id: 'automation_rejected', enabled: true, workspace_path: 'D:/fixture' } });
  assert.equal(rejected.isError, true);
  assert.equal(rejected.structuredContent.automation_id, 'automation_rejected');
  assert.match(rejected.structuredContent.error, /automation_write_failed/);
});

test('reader 复核探测抛错时视为无法核实：不告警、不把成功的 RPC 变成工具错误', async () => {
  const { createSessionController } = await import('../control.mjs');
  const controller = createSessionController({
    reader: { readSession: () => ({ session: { workspace_path: 'D:/fixture' } }),
      sessionTitle: () => { throw new Error('SQLITE_BUSY fixture'); } },
    connect: async () => ({ workspacePath: 'D:/fixture', close() {}, call: async (channel, method) => {
      if (method === 'renameTask') return { taskId: 'sess_x', title: '新标题' };
      if (method === 'getTaskMeta') return { taskId: 'sess_x', workspacePath: 'D:/fixture', title: '新标题' };
    } }),
    delay: async () => {}
  });
  const result = await controller.renameSession({ workspace_path: 'D:/fixture', session_id: 'sess_x', title: '新标题' });
  assert.equal(result.title, '新标题');
  assert.equal(result.warnings, undefined, '探测异常不得外溢为错误，也不得误告警');
});

test('startSession 部分失败时 partial_result 保留来源警告，复核不阻断开局消息投递', async () => {
  const { createSessionController } = await import('../control.mjs');
  const originWarning = { code: 'caller_ambiguous', message: 'fixture 来源歧义', possible_session_ids: ['sess_a', 'sess_b'] };
  const controller = createSessionController({
    reader: { readSession: () => ({ session: { workspace_path: 'D:/fixture' } }),
      sessionMode: () => ({ mode: 'build', observed: ['build'] }),
      sessionTitle: () => ({ index_title: '初始标题', session_title: '初始标题' }) },
    setTitlePolicy: async () => {},
    connect: async () => ({ workspacePath: 'D:/fixture', close() {}, call: async (channel, method) => {
      if (method === 'createTask') return { taskId: 'sess_child', workspacePath: 'D:/fixture', title: '默认标题' };
      if (method === 'renameTask') return { taskId: 'sess_child', title: '不匹配的响应' };
    } }),
    delay: async () => {}
  });
  await assert.rejects(controller.startSession({ workspace_path: 'D:/fixture', title: '初始标题', message: '调研', originWarning }),
    error => {
      assert.equal(error.partial_result.warnings.length, 1);
      assert.equal(error.partial_result.warnings[0].code, 'caller_ambiguous');
      assert.equal(error.partial_result.delivery_status, 'accepted');
      assert.ok(error.partial_result.input_id);
      assert.match(error.message, /rename_not_confirmed/);
      return true;
    });
});

test('startSession 创建后复核：CLI 库有行但标题不符暴露分叉；行未落库或旧版 reader 不告警', async () => {
  const { createSessionController } = await import('../control.mjs');
  const prompts = [];
  const make = sessionTitle => createSessionController({
    reader: { readSession: () => ({ session: { workspace_path: 'D:/fixture' } }),
      sessionMode: () => ({ mode: 'build', observed: ['build'] }),
      ...(sessionTitle === 'absent' ? {} : { sessionTitle: () => ({ index_title: '初始标题', session_title: sessionTitle }) }) },
    setTitlePolicy: async () => {},
    connect: async () => ({ workspacePath: 'D:/fixture', close() {}, call: async (channel, method, params) => {
      if (method === 'createTask') return { taskId: 'sess_child', workspacePath: 'D:/fixture', title: '默认标题' };
      if (method === 'renameTask') return { taskId: 'sess_child', title: '初始标题' };
      if (method === 'sendPrompt') prompts.push(params[0]);
    } }),
    delay: async () => {}
  });
  const diverged = await make('宿主生成标题').startSession({ workspace_path: 'D:/fixture', title: '初始标题', message: '调研' });
  assert.deepEqual(diverged.warnings.map(w => w.code), ['title_store_diverged'], '官方 v4 同步丢失时当场暴露分叉');
  const notPersisted = await make(null).startSession({ workspace_path: 'D:/fixture', title: '初始标题', message: '调研' });
  assert.equal(notPersisted.warnings, undefined, 'CLI 库尚无会话行时无法判定，不告警');
  const legacy = await make('absent').startSession({ workspace_path: 'D:/fixture', title: '初始标题', message: '调研' });
  assert.equal(legacy.warnings, undefined, '旧版 reader 无 sessionTitle 能力时不阻塞不误报');
  const untitled = await make('任意值').startSession({ workspace_path: 'D:/fixture', message: '调研' });
  assert.equal(untitled.warnings, undefined, '未指定标题时不复核');
  assert.equal(prompts.length, 4, '复核不改变消息投递行为');
});

test('startSession 首发延迟落库后对齐双库，锁定策略先于首发且只提交一次', async t => {
  const f = fixture(t), prompts = [], policies = [];
  const { createSessionController } = await import('../control.mjs');
  const { createSessionReader } = await import('../sessions.mjs');
  const reader = createSessionReader(f);
  let persisted = false, closed = false;
  const controller = createSessionController({
    reader,
    setTitlePolicy: async policy => { policies.push(policy); },
    delay: async ms => {
      assert.equal(ms, 300);
      if (prompts.length && !persisted) {
        f.session({ id: 'sess_child', title: '首发标记标题', directory: 'D:/fixture', permission: { mode: 'build' } });
        persisted = true;
      }
    },
    connect: async () => ({ workspacePath: 'D:/fixture', close() { closed = true; }, call: async (channel, method, params) => {
      if (method === 'createTask') {
        assert.equal(params[0].deferPersistenceUntilFirstPrompt, true);
        f.task({ id: 'sess_child', title: '默认标题', workspace: 'D:/fixture' });
        return { taskId: 'sess_child', workspacePath: 'D:/fixture', title: '默认标题' };
      }
      if (method === 'sendPrompt') {
        assert.deepEqual(policies, [{ sessionId: 'sess_child', locked: false }]);
        prompts.push(params[0]);
        return;
      }
      if (method === 'renameTask') {
        // 模拟宿主尽力同步：CLI 行不存在时 UPDATE 不生效，索引与 RPC 仍成功。
        f.index.prepare('UPDATE tasks SET title=? WHERE task_id=?').run(params[0].title, 'sess_child');
        f.history.prepare('UPDATE session SET title=? WHERE id=?').run(params[0].title, 'sess_child');
        return { taskId: 'sess_child', title: params[0].title };
      }
      throw new Error(`fixture unexpected RPC: ${method}`);
    } })
  });
  const result = await controller.startSession({ workspace_path: 'D:/fixture', title: '初始标题', message: '调研' });
  assert.equal(result.delivery_status, 'accepted');
  assert.equal(result.title, '初始标题');
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].traceId, result.input_id);
  assert.deepEqual(reader.sessionTitle({ session_id: 'sess_child' }), { index_title: '初始标题', session_title: '初始标题' });
  assert.equal(result.warnings, undefined);
  assert.equal(closed, true);
});
