import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { PATCH_PROFILES, selectProfile } from '../local-only/profiles.mjs';

const identity = { exeFileVersion: '4.2.1.11467', appAsarSha256: '38617e26ec69dc92c448d32209fc02cd29e09718b173f9aabf09885059335aa4' };
const select = (actual = identity) => selectProfile({ actual, platform: 'win32' });

// 原版 Windows x64 编译产物的锚点切片；不包含运行数据。
const env = 'IL=process.env.ZCODE_WEB_REMOTE_CONTROL_RELAY_WS_URL?.trim(),PL=process.env.ZCODE_WEB_REMOTE_CONTROL_URL?.trim();';
const login = 'getLogin:i(async()=>{let e=await t8(),t=await r8(e);return t?{userId:e,jwt:t.slice(7)}:void 0},"getLogin")';
const token = 'getToken:i(async Se=>{let Lt=await sn(),hi=await m(sn,Lt,()=>Hd.token(Lt.jwt,AbortSignal.any([de,Se])));return await sn(),e.logger.info("[web-remote-control] V2 device token acquired"),hi},"getToken")';
const sid = 'resolveDeviceSid:i(async(Se,Lt)=>(Ze=await $d(Lt,Se),t.get(h)===be&&(be.deviceSid=Ze,be.qrUrl=be.connectUrl=""),Ze),"resolveDeviceSid")';
const auth = 'async notifyAuthStateChanged(h,b){let M=++x;if(b.state==="signed-in"){';
const manager = 'disposeWorkspaceHostAttachmentsForRemoteSession:i(e=>Qs.disposeRemoteSession(e),"disposeWorkspaceHostAttachmentsForRemoteSession")});xh.current=jt;';
// 本包在 relay 覆盖值的 var 语句之后紧跟函数声明：P1 注入体落在语句结束与该声明之间。
const source = [
  'var version=getVersion(),' + env,
  'function YL(e){return e}i(YL,"extractOpenWorkspacePathFromDeepLinkUrl")',
  'var options={' + login + ',' + token + ',' + sid + '};',
  'class Mgr{' + auth + 'return}}}',
  'var jt=mk({' + manager + 'jt.startNotifications();',
].join('\n');

test('4.2.1 按完整包身份选档，保留十二份旧档案', () => {
  const route = select();
  assert.equal(route.ok, true, route.reason);
  assert.equal(route.profile.id, 'windows-4.2.1.11467-38617e26');
  assert.equal(route.profile.mainEntry, 'out/main/index.js');
  assert.equal(route.profile.patchVersion, 1);
  assert.equal(route.profile.packageIdentity.appAsarBytes, 389107495);
  assert.equal(select({ ...identity, appAsarSha256: '0'.repeat(64) }).code, 'digest_mismatch');
  assert.deepEqual(PATCH_PROFILES.slice(0, 12).map(p => p.id), [
    'windows-3.16.2.8769-1f960ba2', 'windows-3.16.3.8992-21183dbf',
    'windows-3.17.1.9553-9a09f6ef', 'windows-3.17.2.9661-b11a6bc5',
    'windows-3.18.0.10300-dea4826e', 'windows-3.18.1.10376-1af9cdd8',
    'windows-3.18.2.10443-4c0b8510', 'windows-3.19.0.10774-24218509',
    'windows-3.19.1.10833-f9186044', 'windows-4.0.0.10870-99f33f89',
    'windows-4.1.2.11125-c6e3d043', 'windows-4.2.0.11320-102f6bfa',
  ]);
  assert.equal(select({ exeFileVersion: '4.2.0.11320',
    appAsarSha256: '102f6bfa260f5e1d81df8949bfed8aca0ded03b9db1ab92dbaadf06ea213a506' }).profile.id,
  'windows-4.2.0.11320-102f6bfa');
});

test('4.2.1 原版锚点唯一命中并保持 ESM 语法', () => {
  const { applyInjections } = select().profile;
  const { content, applied } = applyInjections(source);
  assert.deepEqual(applied.map(item => item.id), ['P0-fs-import', 'P1-mode-gate', 'P2-login-short-circuit',
    'P3-device-sid-short-circuit', 'P4-token-short-circuit', 'P5-signed-out-isolation', 'P6-auto-start']);
  assert.ok(content.includes(env + 'var __LO_MODE=(function(){try{'));
  assert.ok(content.includes('function YL(e){return e}'));
  assert.ok(content.includes('getLogin:i(async()=>{if(__LO_MODE)return{userId:"local-only-device",jwt:"local-only"};let e=await t8(),t=await r8(e)'));
  assert.ok(content.includes('resolveDeviceSid:i(async(Se,Lt)=>__LO_MODE?"local-only-device":(Ze=await $d(Lt,Se)'));
  assert.ok(content.includes('getToken:i(async Se=>{if(__LO_MODE)return __LO_TOKEN();let Lt=await sn()'));
  assert.ok(content.includes('()=>Hd.token(Lt.jwt,AbortSignal.any([de,Se]))'));
  assert.ok(content.includes('async notifyAuthStateChanged(h,b){if(__LO_MODE&&b&&b.state!=="signed-in")return;let M=++x;'));
  assert.ok(content.includes('xh.current=jt;import'));
  assert.throws(() => applyInjections(content), /__LO_MODE/);
  assert.throws(() => applyInjections(source.replace(sid, '')), /P3-device-sid-short-circuit 未命中/);
  assert.throws(() => applyInjections(source + manager), /P6-auto-start 命中多次/);
  execFileSync(process.execPath, ['--input-type=module', '--check'], { input: content, stdio: ['pipe', 'pipe', 'pipe'] });
});

test('4.2.1 注入体绑定本包的压缩名，不沿用上一包的变量名', async () => {
  const { renderP1GateCode, renderP6AutoStartCode } = await import('../local-only/profiles/windows-4.2.1.11467.mjs');
  // 上一包 4.2.0 的 relay 覆盖值 vL、URL 覆盖值 EL 与挂接容器 Ah；manager jt 与窗口函数 Ge 本包未变，继续使用。
  // 本包入口里 vL 是 node:path 的 resolve 导入别名、EL 是运行时进程环境准备结果、Ah 是任务实时性 hostId 映射的 Map：
  // 沿用旧名不会抛 ReferenceError，只会静默错绑，因此逐名拒绝。
  const stale = /(?<![\w$])(vL|EL|Ah)(?![\w$])/;
  const gate = renderP1GateCode();
  assert.match(gate, /var w=local\(IL,\["ws:","wss:"\]\);if\(w\)return w\.href;/);
  assert.match(gate, /if\(__LO_MODE\)IL=\(function\(\)\{/);
  assert.doesNotMatch(gate, stale);
  const autoStart = renderP6AutoStartCode();
  assert.match(autoStart.body, /var w=Ge\(\);/);
  assert.match(autoStart.body, /jt\.getStatus\(w\[0\]\.id\)/);
  assert.match(autoStart.body, /jt\.start\(w\[0\]\.id,\{workspacePath:__LO_WS\}\)/);
  assert.doesNotMatch(autoStart.body, stale);
});

test('4.2.1 关闭时保留官方地址，开启时只连回环并为闲置窗口启动', async () => {
  const { renderP1GateCode, renderP6AutoStartCode } = await import('../local-only/profiles/windows-4.2.1.11467.mjs');
  const gate = (mode, current, gateway) => {
    const context = { process: { env: { ZCODE_LOCAL_ONLY: mode, ZCODE_LOCAL_ONLY_GATEWAY: gateway } }, URL, IL: current };
    vm.runInNewContext(renderP1GateCode(), context);
    return context;
  };
  assert.equal(gate('0', 'wss://example.com/official').IL, 'wss://example.com/official');
  assert.equal(gate('1', 'wss://127.0.0.1@outside.example/ws', 'https://outside.example').IL, 'ws://127.0.0.1:17331/ws');
  const local = gate('1', 'wss://example.com/official', 'http://127.0.0.1:19000/path');
  assert.equal(local.IL, 'ws://127.0.0.1:19000/ws');
  assert.match(local.__LO_TOKEN(), /^[A-Za-z0-9_-]{21}A$/);

  const starts = [];
  let status = 'running';
  const context = { __LO_MODE: true, __LO_WS: 'D:/fixture', __loApp: { isReady: () => true }, Ge: () => [{ id: 7 }],
    vL: undefined, EL: undefined, Ah: undefined,
    jt: { getStatus: () => ({ status }), start: (id, { workspacePath }) => starts.push([id, workspacePath]) }, setTimeout: fn => fn() };
  vm.runInNewContext(renderP6AutoStartCode().body, context);
  status = 'idle';
  vm.runInNewContext(renderP6AutoStartCode().body, context);
  context.__LO_MODE = false;
  vm.runInNewContext(renderP6AutoStartCode().body, context);
  assert.deepEqual(starts, [[7, 'D:/fixture']]);
});
