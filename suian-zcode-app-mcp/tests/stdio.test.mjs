import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { fixture, testZcodePluginData } from './fixtures.mjs';

// 手动接入的外部客户端没有 Desktop 注入的应用版本；宿主会话内跑测试时环境带着 ZCODE_APP_VERSION，
// 不剔除会让公布的工具清单随运行环境变化
const withoutHostVersion = env => Object.fromEntries(Object.entries(env).filter(([name]) => name !== 'ZCODE_APP_VERSION'));

test('外置配置提供数据库路径，显式 CLI 参数仍优先，不写原生插件缓存',async t=>{
  const f=fixture(t),configFile=join(dirname(f.indexDbPath),'native-config.json');
  f.task({id:'sess_native_config',updated:1});
  await writeFile(configFile,JSON.stringify({indexDbPath:f.indexDbPath,sessionDbPath:'missing-supplied-db',gatewayConfigPath:join(dirname(f.indexDbPath),'missing-gateway.json')}));
  const transport=new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../cli.mjs',import.meta.url)),'--config',configFile,'--session-db',f.sessionDbPath],stderr:'pipe',env:{...process.env,ZCODE_PLUGIN_DATA:testZcodePluginData}});
  const client=new Client({name:'native-config-contract',version:'1.0.0'});
  t.after(()=>client.close());
  await client.connect(transport);
  const listed=await client.callTool({name:'list_sessions',arguments:{}});
  assert.equal(listed.structuredContent.sessions[0].session_id,'sess_native_config');
  await client.close();
});

test('独立 stdio 进程完成握手、分页、消息读取与错误反馈，双库字节不变', async t => {
  const f = fixture(t);
  f.task({ id: 'sess_alpha', updated: 10 }); f.session({ id: 'sess_alpha' });
  f.task({ id: 'sess_beta', workspace: 'D:\\work\\beta', updated: 20 });
  f.message({ id: 'msg_user', sequence: 0, parts: [{ type: 'text', text: '读取目标' }] });
  const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex');
  const before = [digest(f.indexDbPath), digest(f.sessionDbPath)];
  const transport = new StdioClientTransport({ command: process.execPath,
    args: [fileURLToPath(new URL('../cli.mjs', import.meta.url)), '--index-db', f.indexDbPath, '--session-db', f.sessionDbPath, '--gateway-config', join(dirname(f.indexDbPath), 'missing-gateway.json')],
    stderr: 'pipe', env: { ...withoutHostVersion(process.env), ZCODE_PLUGIN_DATA: testZcodePluginData } });
  let stderr = '';
  transport.stderr.on('data', chunk => { stderr += chunk; });
  const client = new Client({ name: 'stdio-contract', version: '1.0.0' });
  t.after(() => client.close());
  await client.connect(transport);
  assert.equal((await client.listTools()).tools.length, 19);
  const first = (await client.callTool({ name: 'list_sessions', arguments: { limit: 1 } })).structuredContent;
  assert.equal(first.sessions[0].session_id, 'sess_beta');
  const second = (await client.callTool({ name: 'list_sessions', arguments: { limit: 1, offset: first.next_offset } })).structuredContent;
  assert.equal(second.sessions[0].session_id, 'sess_alpha');
  const chat = await client.callTool({ name: 'read_session', arguments: { session_id: 'sess_alpha' } });
  assert.equal(chat.structuredContent.messages[0].text, '读取目标');
  const missing = await client.callTool({ name: 'read_session', arguments: { session_id: 'sess_missing' } });
  assert.equal(missing.isError, true);
  assert.match(missing.structuredContent?.error ?? '', /session_not_found/);
  assert.match(missing.content[0].text, /操作失败.*session_not_found/);
  const invalid = await client.callTool({ name: 'list_sessions', arguments: { limit: -1 } });
  assert.equal(invalid.isError, true);
  const extra = await client.callTool({ name: 'read_session', arguments: { session_id: 'sess_alpha', sql: 'DROP TABLE session' } });
  assert.equal(extra.isError, true);
  const unauthorized = await client.callTool({ name: 'send_message', arguments: { session_id: 'sess_alpha', message: 'hello', workspace_path: 'D:/fixture' }, _meta: { session_id: 'sess_sender' } });
  assert.equal(unauthorized.isError, true);
  assert.match(unauthorized.structuredContent.error, /公共网关尚未配置/);
  assert.match(unauthorized.content[0].text, /操作失败/);
  assert.deepEqual([digest(f.indexDbPath), digest(f.sessionDbPath)], before);
  await client.close();
  const [{ at, ...record }] = stderr.trim().split('\n').map(JSON.parse);
  assert.ok(Number.isFinite(Date.parse(at)));
  assert.deepEqual(record, { event: 'tool_error', tool: 'send_message', stage: 'config', reasonCode: 'gateway_not_configured' });
  assert.equal(stderr.trim().split('\n').length, 1);
  assert.equal(stderr.includes('sess_sender'), false);
  assert.equal(stderr.includes('hello'), false);
});

test('独立 stdio 进程按注入的应用版本决定是否公布原生已覆盖的会话工具', async t => {
  const f = fixture(t);
  f.task({ id: 'sess_alpha', updated: 10 });
  for (const [zcodeAppVersion, total] of [[undefined, 19], ['3.17.2', 19], ['3.18.0', 14], ['4.2.1', 14]]) {
    const transport = new StdioClientTransport({ command: process.execPath,
      args: [fileURLToPath(new URL('../cli.mjs', import.meta.url)), '--index-db', f.indexDbPath, '--session-db', f.sessionDbPath, '--gateway-config', join(dirname(f.indexDbPath), 'missing-gateway.json')],
      stderr: 'pipe', env: { ...withoutHostVersion(process.env), ZCODE_PLUGIN_DATA: testZcodePluginData, ...(zcodeAppVersion === undefined ? {} : { ZCODE_APP_VERSION: zcodeAppVersion }) } });
    const client = new Client({ name: 'stdio-native-session-tools-contract', version: '1.0.0' });
    t.after(() => client.close());
    await client.connect(transport);
    const tools = (await client.listTools()).tools.map(tool => tool.name);
    const label = String(zcodeAppVersion);
    assert.equal(tools.length, total, label);
    assert.equal(tools.includes('pin_session'), total === 19, label);
    assert.equal(tools.includes('rename_session'), total === 19, label);
    assert.equal(tools.includes('list_pinned_sessions'), true, label);
    await client.close();
  }
});

test('授权配置入口从 stdin 保存当前用户 DPAPI 密文，不启动 MCP、不输出链接', { skip: process.platform !== 'win32' }, async t => {
  const f = fixture(t), dir = join(dirname(f.indexDbPath), 'auth');
  const secret = 'https://zcode.z.ai/remote/v4?sid=fixture&hash=fixture-hash&mid=fixture-mid';
  const child = execFile(process.execPath, [fileURLToPath(new URL('../cli.mjs', import.meta.url)), '--save-authorization', '--auth-data-dir', dir], { windowsHide: true, env: { ...process.env, ZCODE_PLUGIN_DATA: testZcodePluginData } });
  child.stdin.end(JSON.stringify({ authorization_url: secret }));
  const completed = await new Promise((resolve, reject) => {
    let stdout = ''; child.stdout.on('data', chunk => { stdout += chunk; });
    child.on('error', reject); child.on('exit', code => code === 0 ? resolve(stdout) : reject(new Error('save auth exit ' + code)));
  });
  assert.deepEqual(JSON.parse(completed), { ok: true, authorization: 'saved' });
  assert.ok(!completed.includes(secret));
  const { loadAuthorization } = await import('../../suian-zcode-common/auth-store.mjs');
  assert.equal(await loadAuthorization({ dataDir: dir }), secret);
  assert.ok(!readFileSync(join(dir, 'remote.blob'), 'utf8').includes('fixture-hash'));
});
