import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { PATCH_PROFILES, selectProfile } from '../local-only/profiles.mjs';

const identity = { exeFileVersion: '4.2.3.14219', appAsarSha256: 'b83a5db503fbb398f15e8aa01784c5a2dadbef0c7cce8afcacae1415f9165c8f' };
const select = (actual = identity) => selectProfile({ actual, platform: 'win32' });

// 原版 Windows x64 编译产物的锚点切片；不包含运行数据。
const env = 'cN=process.env.ZCODE_WEB_REMOTE_CONTROL_RELAY_WS_URL?.trim(),lN=process.env.ZCODE_WEB_REMOTE_CONTROL_URL?.trim();';
const login = 'getLogin:i(async()=>{let e=await DX(),t=await NX(e);return t?{userId:e,jwt:t.slice(7)}:void 0},"getLogin")';
const token = 'getToken:i(async xe=>{let Ht=await Ta(),Lr=await m(Ta,Ht,()=>a0.token(Ht.jwt,AbortSignal.any([fe,xe])));return await Ta(),e.logger.info("[web-remote-control] V2 device token acquired"),Lr},"getToken")';
// 本包的 resolveDeviceSid 由逗号表达式改为块体，并在注册前新增 relay-unavailable 检查（L 为 start 的授权对象参数，gu 为 terminal 配对后的持久化回调）。
const sid = 'resolveDeviceSid:i(async(xe,Ht)=>{if(Ht&&(L||gu))throw new Me("relay-unavailable");return Cn=await c0(Ht,xe),t.get(h)===Le&&(Le.deviceSid=Cn),Cn},"resolveDeviceSid")';
const auth = 'async notifyAuthStateChanged(h,b){let L=++T;if(b.state==="signed-in"){';
const manager = 'disposeWorkspaceHostAttachmentsForRemoteSession:i(e=>ba.disposeRemoteSession(e),"disposeWorkspaceHostAttachmentsForRemoteSession")});bw.current=tr;';
// 本包在 relay 覆盖值的 var 语句之后紧跟函数声明：P1 注入体落在语句结束与该声明之间。
const source = [
  'var version=getVersion(),' + env,
  'function BN(e){return e}i(BN,"extractOpenWorkspacePathFromDeepLinkUrl")',
  'var options={' + login + ',' + token + ',' + sid + '};',
  'class Mgr{' + auth + 'return}}}',
  'var tr=mk({' + manager + 'tr.startNotifications();',
].join('\n');

test('4.2.3 按完整包身份选档，保留十三份旧档案', () => {
  const route = select();
  assert.equal(route.ok, true, route.reason);
  assert.equal(route.profile.id, 'windows-4.2.3.14219-b83a5db5');
  assert.equal(route.profile.mainEntry, 'out/main/index.js');
  assert.equal(route.profile.patchVersion, 1);
  assert.equal(route.profile.packageIdentity.appAsarBytes, 389226232);
  assert.equal(select({ ...identity, appAsarSha256: '0'.repeat(64) }).code, 'digest_mismatch');
  assert.deepEqual(PATCH_PROFILES.slice(0, 13).map(p => p.id), [
    'windows-3.16.2.8769-1f960ba2', 'windows-3.16.3.8992-21183dbf',
    'windows-3.17.1.9553-9a09f6ef', 'windows-3.17.2.9661-b11a6bc5',
    'windows-3.18.0.10300-dea4826e', 'windows-3.18.1.10376-1af9cdd8',
    'windows-3.18.2.10443-4c0b8510', 'windows-3.19.0.10774-24218509',
    'windows-3.19.1.10833-f9186044', 'windows-4.0.0.10870-99f33f89',
    'windows-4.1.2.11125-c6e3d043', 'windows-4.2.0.11320-102f6bfa',
    'windows-4.2.1.11467-38617e26',
  ]);
  assert.equal(select({ exeFileVersion: '4.2.1.11467',
    appAsarSha256: '38617e26ec69dc92c448d32209fc02cd29e09718b173f9aabf09885059335aa4' }).profile.id,
  'windows-4.2.1.11467-38617e26');
  // 4.2.2 没有登记过：同代号的其它构建仍按未适配处理。
  assert.equal(select({ exeFileVersion: '4.2.2.11467', appAsarSha256: identity.appAsarSha256 }).code, 'unsupported_package');
});

test('4.2.3 原版锚点唯一命中并保持 ESM 语法', () => {
  const { applyInjections } = select().profile;
  const { content, applied } = applyInjections(source);
  assert.deepEqual(applied.map(item => item.id), ['P0-fs-import', 'P1-mode-gate', 'P2-login-short-circuit',
    'P3-device-sid-short-circuit', 'P4-token-short-circuit', 'P5-signed-out-isolation', 'P6-auto-start']);
  assert.ok(content.includes(env + 'var __LO_MODE=(function(){try{'));
  assert.ok(content.includes('function BN(e){return e}'));
  assert.ok(content.includes('getLogin:i(async()=>{if(__LO_MODE)return{userId:"local-only-device",jwt:"local-only"};let e=await DX(),t=await NX(e)'));
  // 块体回调不能沿用旧包的“条件?:”拼法：短路语句插在块首，关闭时保留本包新增的检查与注册路径。
  assert.ok(content.includes('resolveDeviceSid:i(async(xe,Ht)=>{if(__LO_MODE)return "local-only-device";if(Ht&&(L||gu))throw new Me("relay-unavailable");return Cn=await c0(Ht,xe)'));
  assert.ok(content.includes('getToken:i(async xe=>{if(__LO_MODE)return __LO_TOKEN();let Ht=await Ta()'));
  assert.ok(content.includes('()=>a0.token(Ht.jwt,AbortSignal.any([fe,xe]))'));
  assert.ok(content.includes('async notifyAuthStateChanged(h,b){if(__LO_MODE&&b&&b.state!=="signed-in")return;let L=++T;'));
  assert.ok(content.includes('bw.current=tr;import'));
  assert.throws(() => applyInjections(content), /__LO_MODE/);
  assert.throws(() => applyInjections(source.replace(sid, '')), /P3-device-sid-short-circuit 未命中/);
  assert.throws(() => applyInjections(source + manager), /P6-auto-start 命中多次/);
  execFileSync(process.execPath, ['--input-type=module', '--check'], { input: content, stdio: ['pipe', 'pipe', 'pipe'] });
});

test('4.2.3 设备注册与令牌在开启时短路，关闭时保留本包新增的 relay-unavailable 检查', async () => {
  const { applyInjections } = select().profile;
  const { renderP1GateCode } = await import('../local-only/profiles/windows-4.2.3.14219.mjs');
  const { content } = applyInjections(source);
  const at = content.indexOf('var options={');
  const segment = content.slice(at, content.indexOf('};\n', at) + 1);
  // 先运行真实的 P1 门控（定义 __LO_MODE / __LO_TOKEN 并按开关覆写 cN），再运行注入后的连接选项段。
  const run = (mode, { pending, authorization = null, paired = null }) => {
    const calls = [];
    const context = {
      process: { env: { ZCODE_LOCAL_ONLY: mode ? '1' : '0' } }, URL, cN: 'wss://example.com/official',
      __loExists: () => false, __loRead: () => '',
      i: fn => fn, AbortSignal: { any: signals => signals[0] },
      Me: class RelayError extends Error { constructor(code) { super(code); this.code = code; } },
      L: authorization, gu: paired, Cn: '',
      c0: async () => { calls.push('register'); return 'registered-sid'; },
      t: new Map(), h: 'w', Le: { deviceSid: '' },
      Ta: async () => ({}), m: async (single, value, factory) => factory(),
      a0: { token: async () => { calls.push('token'); return 'official-token'; } }, fe: {},
      e: { logger: { info() {} } },
    };
    // 原版只在当前会话映射到 Le 时才回写 deviceSid：让映射指向同一个 Le 对象。
    context.t.set('w', context.Le);
    vm.runInNewContext(renderP1GateCode(), context);
    vm.runInNewContext(segment, context);
    return { calls, options: context.options, context, relay: context.cN };
  };
  const on = run(true, { pending: true, authorization: {}, paired: async () => {} });
  assert.equal(on.relay, 'ws://127.0.0.1:17331/ws');
  assert.equal(await on.options.resolveDeviceSid({}, true), 'local-only-device');
  assert.match(await on.options.getToken({}), /^[A-Za-z0-9_-]{21}A$/);
  assert.deepEqual(on.calls, []);
  assert.equal(on.context.Le.deviceSid, '');

  const blocked = run(false, { pending: true, authorization: {} });
  assert.equal(blocked.relay, 'wss://example.com/official');
  await assert.rejects(blocked.options.resolveDeviceSid({}, true), /relay-unavailable/);
  assert.deepEqual(blocked.calls, []);

  const off = run(false, { pending: false });
  assert.equal(await off.options.resolveDeviceSid({}, false), 'registered-sid');
  assert.equal(await off.options.getToken({}), 'official-token');
  assert.deepEqual(off.calls, ['register', 'token']);
  assert.equal(off.context.Le.deviceSid, 'registered-sid');
});

test('4.2.3 注入体绑定本包的压缩名，不沿用上一包的变量名', async () => {
  const { renderP1GateCode, renderP6AutoStartCode } = await import('../local-only/profiles/windows-4.2.3.14219.mjs');
  // 上一包 4.2.1 的 relay 覆盖值 IL、URL 覆盖值 PL、挂接容器 xh、manager jt 与窗口函数 Ge 在本包全部位移。
  // 本包入口里 IL 是面板窗口工厂、PL 是平台子进程轮询、xh 是数值常量 120、jt 是 CDP send、Ge 是 chunk 导入别名：
  // 沿用旧名不会抛 ReferenceError，只会静默错绑，因此逐名拒绝。
  const stale = /(?<![\w$])(IL|PL|xh|jt|Ge)(?![\w$])/;
  const gate = renderP1GateCode();
  assert.match(gate, /var w=local\(cN,\["ws:","wss:"\]\);if\(w\)return w\.href;/);
  assert.match(gate, /if\(__LO_MODE\)cN=\(function\(\)\{/);
  assert.doesNotMatch(gate, stale);
  const autoStart = renderP6AutoStartCode();
  assert.match(autoStart.body, /var w=Ze\(\);/);
  assert.match(autoStart.body, /tr\.getStatus\(w\[0\]\.id\)/);
  assert.match(autoStart.body, /tr\.start\(w\[0\]\.id,\{workspacePath:__LO_WS\}\)/);
  assert.doesNotMatch(autoStart.body, stale);
});

test('4.2.3 关闭时保留官方地址，开启时只连回环并为闲置窗口启动', async () => {
  const { renderP1GateCode, renderP6AutoStartCode } = await import('../local-only/profiles/windows-4.2.3.14219.mjs');
  const gate = (mode, current, gateway) => {
    const context = { process: { env: { ZCODE_LOCAL_ONLY: mode, ZCODE_LOCAL_ONLY_GATEWAY: gateway } }, URL, cN: current };
    vm.runInNewContext(renderP1GateCode(), context);
    return context;
  };
  assert.equal(gate('0', 'wss://example.com/official').cN, 'wss://example.com/official');
  assert.equal(gate('1', 'wss://127.0.0.1@outside.example/ws', 'https://outside.example').cN, 'ws://127.0.0.1:17331/ws');
  const local = gate('1', 'wss://example.com/official', 'http://127.0.0.1:19000/path');
  assert.equal(local.cN, 'ws://127.0.0.1:19000/ws');
  assert.match(local.__LO_TOKEN(), /^[A-Za-z0-9_-]{21}A$/);

  const starts = [];
  let status = 'running';
  const context = { __LO_MODE: true, __LO_WS: 'D:/fixture', __loApp: { isReady: () => true }, Ze: () => [{ id: 7 }],
    IL: undefined, PL: undefined, xh: undefined, jt: undefined, Ge: undefined,
    tr: { getStatus: () => ({ status }), start: (id, { workspacePath }) => starts.push([id, workspacePath]) }, setTimeout: fn => fn() };
  vm.runInNewContext(renderP6AutoStartCode().body, context);
  status = 'idle';
  vm.runInNewContext(renderP6AutoStartCode().body, context);
  context.__LO_MODE = false;
  vm.runInNewContext(renderP6AutoStartCode().body, context);
  assert.deepEqual(starts, [[7, 'D:/fixture']]);
});
