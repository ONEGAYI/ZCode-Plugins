import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { PATCH_PROFILES, selectProfile } from '../local-only/profiles.mjs';

const identity = { exeFileVersion: '4.2.4.14551', appAsarSha256: '5fb193e313783182c77cf826fd2a01915ae8f1db72b83a6c68f74fb3cc30fd6d' };
const select = (actual = identity) => selectProfile({ actual, platform: 'win32' });

// 原版 Windows x64 编译产物的锚点切片；不包含运行数据。
const env = 'cN=process.env.ZCODE_WEB_REMOTE_CONTROL_RELAY_WS_URL?.trim(),lN=process.env.ZCODE_WEB_REMOTE_CONTROL_URL?.trim();';
const login = 'getLogin:i(async()=>{let e=await UX(),t=await WX(e);return t?{userId:e,jwt:t.slice(7)}:void 0},"getLogin")';
const token = 'getToken:i(async Ie=>{let $t=await vn(),qt=await m(vn,$t,()=>Tw.token($t.jwt,AbortSignal.any([ae,Ie])));return await vn(),e.logger.info("[web-remote-control] V2 device token acquired"),qt},"getToken")';
const sid = 'resolveDeviceSid:i(async(Ie,$t)=>{if($t){let qt=await vn();if((await m(vn,qt,()=>Tw.list(qt.jwt,AbortSignal.any([ae,Ie])))).some(u0=>u0.device_sid===En))return En;if(L||gu)throw new Re("device-removed")}return En=await l0($t,Ie),t.get(h)===Ue&&(Ue.deviceSid=En),En},"resolveDeviceSid")';
const auth = 'async notifyAuthStateChanged(h,b){let L=++T;if(b.state==="signed-in"){';
const manager = 'disposeWorkspaceHostAttachmentsForRemoteSession:i(e=>Sa.disposeRemoteSession(e),"disposeWorkspaceHostAttachmentsForRemoteSession")});ww.current=rr;';
// 本包在 relay 覆盖值的 var 语句之后紧跟函数声明：P1 注入体落在语句结束与该声明之间。
const source = [
  'var version=getVersion(),' + env,
  'function BN(e){return e}i(BN,"extractOpenWorkspacePathFromDeepLinkUrl")',
  'var options={' + login + ',' + token + ',' + sid + '};',
  'class Mgr{' + auth + 'return}}}',
  'var rr=mk({' + manager + 'rr.startNotifications();',
].join('\n');

test('4.2.4 按完整包身份选档，保留十四份旧档案', () => {
  const route = select();
  assert.equal(route.ok, true, route.reason);
  assert.equal(route.profile.id, 'windows-4.2.4.14551-5fb193e3');
  assert.equal(route.profile.mainEntry, 'out/main/index.js');
  assert.equal(route.profile.patchVersion, 1);
  assert.equal(route.profile.packageIdentity.appAsarBytes, 389242898);
  assert.equal(select({ ...identity, appAsarSha256: '0'.repeat(64) }).code, 'digest_mismatch');
  assert.deepEqual(PATCH_PROFILES.slice(0, 14).map(p => p.id), [
    'windows-3.16.2.8769-1f960ba2', 'windows-3.16.3.8992-21183dbf',
    'windows-3.17.1.9553-9a09f6ef', 'windows-3.17.2.9661-b11a6bc5',
    'windows-3.18.0.10300-dea4826e', 'windows-3.18.1.10376-1af9cdd8',
    'windows-3.18.2.10443-4c0b8510', 'windows-3.19.0.10774-24218509',
    'windows-3.19.1.10833-f9186044', 'windows-4.0.0.10870-99f33f89',
    'windows-4.1.2.11125-c6e3d043', 'windows-4.2.0.11320-102f6bfa',
    'windows-4.2.1.11467-38617e26', 'windows-4.2.3.14219-b83a5db5',
  ]);
  assert.equal(select({ exeFileVersion: '4.2.1.11467',
    appAsarSha256: '38617e26ec69dc92c448d32209fc02cd29e09718b173f9aabf09885059335aa4' }).profile.id,
  'windows-4.2.1.11467-38617e26');
  // 4.2.2 没有登记过：同代号的其它构建仍按未适配处理。
  assert.equal(select({ exeFileVersion: '4.2.2.11467', appAsarSha256: identity.appAsarSha256 }).code, 'unsupported_package');
});

test('4.2.4 原版锚点唯一命中并保持 ESM 语法', () => {
  const { applyInjections } = select().profile;
  const { content, applied } = applyInjections(source);
  assert.deepEqual(applied.map(item => item.id), ['P0-fs-import', 'P1-mode-gate', 'P2-login-short-circuit',
    'P3-device-sid-short-circuit', 'P4-token-short-circuit', 'P5-signed-out-isolation', 'P6-auto-start']);
  assert.ok(content.includes(env + 'var __LO_MODE=(function(){try{'));
  assert.ok(content.includes('function BN(e){return e}'));
  assert.ok(content.includes('getLogin:i(async()=>{if(__LO_MODE)return{userId:"local-only-device",jwt:"local-only"};let e=await UX(),t=await WX(e)'));
  assert.ok(content.includes('ww.current=rr;import'));
  assert.throws(() => applyInjections(content), /__LO_MODE/);
  assert.throws(() => applyInjections(source.replace('Tw.list', 'Tw.changed')), /P3-device-sid-short-circuit 未命中/);
  assert.throws(() => applyInjections(source + manager), /P6-auto-start 命中多次/);
  execFileSync(process.execPath, ['--input-type=module', '--check'], { input: content, stdio: ['pipe', 'pipe', 'pipe'] });
});

test('4.2.4 本地回环不查设备列表；关闭时保留设备重验、移除拒绝、重新注册和令牌请求', async () => {
  const { content } = select().profile.applyInjections(source);
  const segment = content.slice(content.indexOf('var options={'), content.indexOf('};\nclass Mgr') + 1);
  const run = (mode, listed, authorized) => {
    const calls = [];
    const context = {
      __LO_MODE: mode, __LO_TOKEN: () => 'fixture', i: fn => fn,
      UX: async () => 'user', WX: async () => 'Bearer fixture-login',
      Re: Error, L: authorized, gu: null, En: 'current', Ue: {}, h: 1, t: new Map(),
      m: async (_, __, factory) => factory(), vn: async () => ({}),
      ae: {}, AbortSignal: { any: signals => signals[0] }, e: { logger: { info() {} } },
      Tw: { list: async () => { calls.push('list'); return listed ? [{ device_sid: 'current' }] : []; },
        token: async () => { calls.push('token'); return 'remote'; } },
      l0: async () => { calls.push('register'); return 'new-device'; },
    };
    context.t.set(1, context.Ue);
    vm.runInNewContext(segment, context);
    return { calls, options: context.options, context };
  };
  const on = run(true, false, true);
  assert.equal((await on.options.getLogin()).userId, 'local-only-device');
  assert.equal(await on.options.resolveDeviceSid({}, true), 'local-only-device');
  assert.equal(await on.options.getToken({}), 'fixture');
  assert.deepEqual(on.calls, []);
  const existing = run(false, true, true);
  assert.equal(await existing.options.resolveDeviceSid({}, true), 'current');
  assert.deepEqual(existing.calls, ['list']);
  const removed = run(false, false, true);
  await assert.rejects(removed.options.resolveDeviceSid({}, true), /device-removed/);
  assert.deepEqual(removed.calls, ['list']);
  const off = run(false, false, false);
  assert.equal((await off.options.getLogin()).userId, 'user');
  assert.equal(await off.options.resolveDeviceSid({}, true), 'new-device');
  assert.equal(off.context.Ue.deviceSid, 'new-device');
  assert.equal(await off.options.getToken({}), 'remote');
  assert.deepEqual(off.calls, ['list', 'register', 'token']);
});

test('4.2.4 关闭时保留官方地址，开启时只连回环并为闲置窗口启动', async () => {
  const { renderP1GateCode, renderP6AutoStartCode } = await import('../local-only/profiles/windows-4.2.4.14551.mjs');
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
  const context = { __LO_MODE: true, __LO_WS: 'D:/fixture', __loApp: { isReady: () => true }, Xe: () => [{ id: 7 }],
    Ze: undefined, tr: undefined,
    rr: { getStatus: () => ({ status }), start: (id, { workspacePath }) => starts.push([id, workspacePath]) }, setTimeout: fn => fn() };
  vm.runInNewContext(renderP6AutoStartCode().body, context);
  status = 'idle';
  vm.runInNewContext(renderP6AutoStartCode().body, context);
  context.__LO_MODE = false;
  vm.runInNewContext(renderP6AutoStartCode().body, context);
  assert.deepEqual(starts, [[7, 'D:/fixture']]);
});
