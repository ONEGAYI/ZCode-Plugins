import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { PATCH_PROFILES, selectProfile } from '../local-only/profiles.mjs';

const identity = { exeFileVersion: '4.1.2.11125', appAsarSha256: 'c6e3d043469e62cb76045e8a896d2228d7997f026f1011c21ef81cff13108f4b' };
const select = (actual = identity) => selectProfile({ actual, platform: 'win32' });

// 原版 Windows x64 编译产物的锚点切片；不包含运行数据。
const env = 'pL=process.env.ZCODE_WEB_REMOTE_CONTROL_RELAY_WS_URL?.trim(),mL=process.env.ZCODE_WEB_REMOTE_CONTROL_URL?.trim();';
const login = 'getLogin:i(async()=>{let e=await r8(),t=await o8(e);return t?{userId:e,jwt:t.slice(7)}:void 0},"getLogin")';
const sid = 'resolveDeviceSid:i(async(Se,_t)=>(Ze=await Bd(_t,Se),t.get(h)===be&&(be.deviceSid=Ze,be.qrUrl=be.connectUrl=""),Ze),"resolveDeviceSid")';
const token = 'getToken:i(async Se=>{let _t=await tn(),pi=await m(tn,_t,()=>Od.token(_t.jwt,AbortSignal.any([de,Se])));return await tn(),e.logger.info("[web-remote-control] V2 device token acquired"),pi},"getToken")';
const auth = 'async notifyAuthStateChanged(h,b){let M=++x;if(b.state==="signed-in"){';
const manager = 'disposeWorkspaceHostAttachmentsForRemoteSession:i(e=>qs.disposeRemoteSession(e),"disposeWorkspaceHostAttachmentsForRemoteSession")});wh.current=qt;';
const source = [
  'var version=getVersion(),' + env,
  'var options={' + login + ',' + sid + ',' + token + '};',
  'class Mgr{' + auth + 'return}}}',
  'var qt=mk({' + manager + 'qt.startNotifications();',
].join('\n');

test('4.1.2 按完整包身份选档，保留十份旧档案', () => {
  const route = select();
  assert.equal(route.ok, true, route.reason);
  assert.equal(route.profile.id, 'windows-4.1.2.11125-c6e3d043');
  assert.equal(route.profile.mainEntry, 'out/main/index.js');
  assert.equal(route.profile.patchVersion, 1);
  assert.equal(route.profile.packageIdentity.appAsarBytes, 388823375);
  assert.equal(select({ ...identity, appAsarSha256: '0'.repeat(64) }).code, 'digest_mismatch');
  assert.deepEqual(PATCH_PROFILES.slice(0, 10).map(p => p.id), [
    'windows-3.16.2.8769-1f960ba2', 'windows-3.16.3.8992-21183dbf',
    'windows-3.17.1.9553-9a09f6ef', 'windows-3.17.2.9661-b11a6bc5',
    'windows-3.18.0.10300-dea4826e', 'windows-3.18.1.10376-1af9cdd8',
    'windows-3.18.2.10443-4c0b8510', 'windows-3.19.0.10774-24218509',
    'windows-3.19.1.10833-f9186044', 'windows-4.0.0.10870-99f33f89',
  ]);
  assert.equal(select({ exeFileVersion: '4.0.0.10870',
    appAsarSha256: '99f33f89fa570458d39bd56bd6f0fb84b9822d321f43a2c65ba5b1241f4253a6' }).profile.id,
  'windows-4.0.0.10870-99f33f89');
});

test('4.1.2 原版锚点唯一命中并保持 ESM 语法', () => {
  const { applyInjections } = select().profile;
  const { content, applied } = applyInjections(source);
  assert.deepEqual(applied.map(item => item.id), ['P0-fs-import', 'P1-mode-gate', 'P2-login-short-circuit',
    'P3-device-sid-short-circuit', 'P4-token-short-circuit', 'P5-signed-out-isolation', 'P6-auto-start']);
  assert.ok(content.includes('getLogin:i(async()=>{if(__LO_MODE)return{userId:"local-only-device",jwt:"local-only"};let e=await r8(),t=await o8(e)'));
  assert.ok(content.includes('resolveDeviceSid:i(async(Se,_t)=>__LO_MODE?"local-only-device":(Ze=await Bd(_t,Se)'));
  assert.ok(content.includes('getToken:i(async Se=>{if(__LO_MODE)return __LO_TOKEN();let _t=await tn()'));
  assert.ok(content.includes('()=>Od.token(_t.jwt,AbortSignal.any([de,Se]))'));
  assert.ok(content.includes('wh.current=qt;import'));
  assert.throws(() => applyInjections(content), /__LO_MODE/);
  assert.throws(() => applyInjections(source.replace(sid, '')), /P3-device-sid-short-circuit 未命中/);
  assert.throws(() => applyInjections(source + manager), /P6-auto-start 命中多次/);
  execFileSync(process.execPath, ['--input-type=module', '--check'], { input: content, stdio: ['pipe', 'pipe', 'pipe'] });
});

test('4.1.2 注入体绑定本包的压缩名，不沿用上一包的变量名', async () => {
  const { renderP1GateCode, renderP6AutoStartCode } = await import('../local-only/profiles/windows-4.1.2.11125.mjs');
  // 上一包 4.0.0 的 relay 覆盖值 mM、URL 覆盖值 fM、挂接容器 jg、manager zt 与窗口函数 Ke。
  // 本包入口里 mM 是远控用量上报函数、fM 是远控 IPC 注册函数、jg 是无关的 null 变量：
  // 沿用旧名不会抛 ReferenceError，只会静默错绑，因此逐名拒绝。
  const stale = /(?<![\w$])(mM|fM|jg|zt|Ke)(?![\w$])/;
  const gate = renderP1GateCode();
  assert.match(gate, /if\(__LO_MODE\)pL=\(function\(\)\{/);
  assert.doesNotMatch(gate, stale);
  const autoStart = renderP6AutoStartCode();
  assert.match(autoStart.body, /var w=ze\(\);/);
  assert.match(autoStart.body, /qt\.getStatus\(w\[0\]\.id\)/);
  assert.match(autoStart.body, /qt\.start\(w\[0\]\.id,\{workspacePath:__LO_WS\}\)/);
  assert.doesNotMatch(autoStart.body, stale);
});

test('4.1.2 关闭时保留官方地址，开启时只连回环并为闲置窗口启动', async () => {
  const { renderP1GateCode, renderP6AutoStartCode } = await import('../local-only/profiles/windows-4.1.2.11125.mjs');
  const gate = (mode, current, gateway) => {
    const context = { process: { env: { ZCODE_LOCAL_ONLY: mode, ZCODE_LOCAL_ONLY_GATEWAY: gateway } }, URL, pL: current };
    vm.runInNewContext(renderP1GateCode(), context);
    return context;
  };
  assert.equal(gate('0', 'wss://example.com/official').pL, 'wss://example.com/official');
  assert.equal(gate('1', 'wss://127.0.0.1@outside.example/ws', 'https://outside.example').pL, 'ws://127.0.0.1:17331/ws');
  const local = gate('1', 'wss://example.com/official', 'http://127.0.0.1:19000/path');
  assert.equal(local.pL, 'ws://127.0.0.1:19000/ws');
  assert.match(local.__LO_TOKEN(), /^[A-Za-z0-9_-]{21}A$/);

  const starts = [];
  let status = 'running';
  const context = { __LO_MODE: true, __LO_WS: 'D:/fixture', __loApp: { isReady: () => true }, ze: () => [{ id: 7 }],
    qt: { getStatus: () => ({ status }), start: (id, { workspacePath }) => starts.push([id, workspacePath]) }, setTimeout: fn => fn() };
  vm.runInNewContext(renderP6AutoStartCode().body, context);
  status = 'idle';
  vm.runInNewContext(renderP6AutoStartCode().body, context);
  context.__LO_MODE = false;
  vm.runInNewContext(renderP6AutoStartCode().body, context);
  assert.deepEqual(starts, [[7, 'D:/fixture']]);
});
