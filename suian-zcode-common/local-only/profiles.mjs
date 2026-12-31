// 本地随包注册表：新版本追加档案并保留旧档案，不按版本范围或列表顺序兜底。
import { SUPPORTED_PACKAGE, PATCH_VERSION, MAIN_ENTRY, applyInjections } from './profiles/windows-3.16.2.8769.mjs';
import * as windows3163 from './profiles/windows-3.16.3.8992.mjs';
import * as windows3171 from './profiles/windows-3.17.1.9553.mjs';
import * as windows3172 from './profiles/windows-3.17.2.9661.mjs';
import * as windows3180 from './profiles/windows-3.18.0.10300.mjs';
import * as windows3181 from './profiles/windows-3.18.1.10376.mjs';
import * as windows3182 from './profiles/windows-3.18.2.10443.mjs';
import * as windows3190 from './profiles/windows-3.19.0.10774.mjs';
import * as windows3191 from './profiles/windows-3.19.1.10833.mjs';
import * as windows400 from './profiles/windows-4.0.0.10870.mjs';
import * as windows412 from './profiles/windows-4.1.2.11125.mjs';
import * as windows420 from './profiles/windows-4.2.0.11320.mjs';
import * as windows421 from './profiles/windows-4.2.1.11467.mjs';
import * as windows423 from './profiles/windows-4.2.3.14219.mjs';
import * as windows424 from './profiles/windows-4.2.4.14551.mjs';

export const TARGET_LAYOUT = Object.freeze({ exeName: 'ZCode.exe', appAsarRelativePath: 'resources/app.asar' });
export const PATCH_PROFILES = Object.freeze([
  Object.freeze({ id: 'windows-3.16.2.8769-1f960ba2', platform: 'win32', packageIdentity: SUPPORTED_PACKAGE, patchVersion: PATCH_VERSION, mainEntry: MAIN_ENTRY, applyInjections }),
  Object.freeze({ id: 'windows-3.16.3.8992-21183dbf', platform: 'win32', packageIdentity: windows3163.SUPPORTED_PACKAGE, patchVersion: windows3163.PATCH_VERSION, mainEntry: windows3163.MAIN_ENTRY, applyInjections: windows3163.applyInjections }),
  Object.freeze({ id: 'windows-3.17.1.9553-9a09f6ef', platform: 'win32', packageIdentity: windows3171.SUPPORTED_PACKAGE, patchVersion: windows3171.PATCH_VERSION, mainEntry: windows3171.MAIN_ENTRY, applyInjections: windows3171.applyInjections }),
  Object.freeze({ id: 'windows-3.17.2.9661-b11a6bc5', platform: 'win32', packageIdentity: windows3172.SUPPORTED_PACKAGE, patchVersion: windows3172.PATCH_VERSION, mainEntry: windows3172.MAIN_ENTRY, applyInjections: windows3172.applyInjections }),
  Object.freeze({ id: 'windows-3.18.0.10300-dea4826e', platform: 'win32', packageIdentity: windows3180.SUPPORTED_PACKAGE, patchVersion: windows3180.PATCH_VERSION, mainEntry: windows3180.MAIN_ENTRY, applyInjections: windows3180.applyInjections }),
  Object.freeze({ id: 'windows-3.18.1.10376-1af9cdd8', platform: 'win32', packageIdentity: windows3181.SUPPORTED_PACKAGE, patchVersion: windows3181.PATCH_VERSION, mainEntry: windows3181.MAIN_ENTRY, applyInjections: windows3181.applyInjections }),
  Object.freeze({ id: 'windows-3.18.2.10443-4c0b8510', platform: 'win32', packageIdentity: windows3182.SUPPORTED_PACKAGE, patchVersion: windows3182.PATCH_VERSION, mainEntry: windows3182.MAIN_ENTRY, applyInjections: windows3182.applyInjections }),
  Object.freeze({ id: 'windows-3.19.0.10774-24218509', platform: 'win32', packageIdentity: windows3190.SUPPORTED_PACKAGE, patchVersion: windows3190.PATCH_VERSION, mainEntry: windows3190.MAIN_ENTRY, applyInjections: windows3190.applyInjections }),
  Object.freeze({ id: 'windows-3.19.1.10833-f9186044', platform: 'win32', packageIdentity: windows3191.SUPPORTED_PACKAGE, patchVersion: windows3191.PATCH_VERSION, mainEntry: windows3191.MAIN_ENTRY, applyInjections: windows3191.applyInjections }),
  Object.freeze({ id: 'windows-4.0.0.10870-99f33f89', platform: 'win32', packageIdentity: windows400.SUPPORTED_PACKAGE, patchVersion: windows400.PATCH_VERSION, mainEntry: windows400.MAIN_ENTRY, applyInjections: windows400.applyInjections }),
  Object.freeze({ id: 'windows-4.1.2.11125-c6e3d043', platform: 'win32', packageIdentity: windows412.SUPPORTED_PACKAGE, patchVersion: windows412.PATCH_VERSION, mainEntry: windows412.MAIN_ENTRY, applyInjections: windows412.applyInjections }),
  Object.freeze({ id: 'windows-4.2.0.11320-102f6bfa', platform: 'win32', packageIdentity: windows420.SUPPORTED_PACKAGE, patchVersion: windows420.PATCH_VERSION, mainEntry: windows420.MAIN_ENTRY, applyInjections: windows420.applyInjections }),
  Object.freeze({ id: 'windows-4.2.1.11467-38617e26', platform: 'win32', packageIdentity: windows421.SUPPORTED_PACKAGE, patchVersion: windows421.PATCH_VERSION, mainEntry: windows421.MAIN_ENTRY, applyInjections: windows421.applyInjections }),
  Object.freeze({ id: 'windows-4.2.3.14219-b83a5db5', platform: 'win32', packageIdentity: windows423.SUPPORTED_PACKAGE, patchVersion: windows423.PATCH_VERSION, mainEntry: windows423.MAIN_ENTRY, applyInjections: windows423.applyInjections }),
  Object.freeze({ id: 'windows-4.2.4.14551-5fb193e3', platform: 'win32', packageIdentity: windows424.SUPPORTED_PACKAGE, patchVersion: windows424.PATCH_VERSION, mainEntry: windows424.MAIN_ENTRY, applyInjections: windows424.applyInjections }),
]);

export function selectProfile({ actual, state = null, profiles = PATCH_PROFILES, platform = process.platform }) {
  const originalSha = String(state?.originalAsarSha256 ?? actual.appAsarSha256).toLowerCase();
  const matches = profiles.filter(p => p.platform === platform
    && p.packageIdentity.exeFileVersion === actual.exeFileVersion
    && p.packageIdentity.appAsarSha256.toLowerCase() === originalSha);
  if (matches.length !== 1) {
    const sameVersion = profiles.some(p => p.platform === platform && p.packageIdentity.exeFileVersion === actual.exeFileVersion);
    return { ok: false, code: sameVersion ? 'digest_mismatch' : 'unsupported_package', reason: matches.length > 1
      ? '多个适配档案命中相同包身份，拒绝选择'
      : sameVersion ? 'app.asar SHA-256 不符：未登记该原包摘要' : `exe 版本不符或平台未适配：${platform} / ${actual.exeFileVersion}` };
  }
  const profile = matches[0];
  if (state && ((state.profileId !== undefined && state.profileId !== profile.id)
    || (state.platform !== undefined && state.platform !== platform)
    || state.targetExeFileVersion !== actual.exeFileVersion)) {
    return { ok: false, code: 'digest_mismatch', reason: '状态记录的档案、平台或 exe 版本与目标不符' };
  }
  return { ok: true, profile };
}
