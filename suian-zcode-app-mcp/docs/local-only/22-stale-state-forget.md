# 跨版本残留的清理入口 forget

2026-12-09 核对，开发基线 `e49954f`（dev），对应 [#247](https://github.com/ONEGAYI/ZCode-Plugins/issues/247)。**升级或卸载重装后挡住新包选档的旧补丁状态，现在由 `status` 单独识别，并由新增的 `forget` 子命令清理**；不清理时写命令照旧拒绝。

## 残留从哪来

补丁工具在安装目录 `resources/` 内留下两个文件：原版备份 `app.asar.lo02bak` 与状态记录 `app.asar.lo02state.json`。它们不在上游的安装清单里。

- 上游自更新替换 `app.asar`，这两个文件原样留下。
- 4.2.0 起 Windows 卸载改为[按安装清单清理](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/packages/desktop/build/installer.nsh#L426-L427)，[清单外的文件保留](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/docs/desktop/windows-installer-preserve-files.md#L23-L26)，卸载重装后同样留下。4.2.0 之前只有自更新这一条路径。

## 改动前的实际表现

本机没有旧版安装包。做法是从日常安装目录只读复制 4.2.0.11320 的 exe 与 `app.asar` 到隔离副本，手工写入一份 4.1.2.11125 身份的状态记录（格式 2，档案、exe 版本与原包摘要取自 4.1.2 档案；补丁版摘要为占位值），再用改动前的补丁工具操作该副本：

| 命令 | 退出码 | 回执 |
| --- | --- | --- |
| `status` | 0 | `ok:true`、`supported:false`、`patchState:"conflict"`，没有任何字段说明这是旧版本留下的记录 |
| `prepare` | 11 | `digest_mismatch`：“app.asar SHA-256 不符：未登记该原包摘要” |
| `restore` | 11 | 同上 |

三个命令都在档案选择处被拒。议题里引用的“exe 版本与状态记录不一致，拒绝恢复”那条检查在这条路径上走不到，因为档案选择先一步失败。只看回执很容易把它读成“新版本不支持”。

## 现在的行为

`status` 新增 `staleState` 字段（没有残留时为 `null`），三种情形：

| 情形 | `status` | `prepare` / `apply` / `restore` | `forget` |
| --- | --- | --- | --- |
| 换过包，当前 `app.asar` 是已登记原版（`kind: stale_state`，`cleanupAvailable: true`） | 按当前包选档，报 `original`，`profileId` 为新包档案 | 仍以 `digest_mismatch` 拒绝，原因里给出清理步骤 | 默认预演；加 `--yes` 删除状态记录，备份摘要等于记录的原包摘要时一并删除 |
| 换过包，新包尚未登记（`cleanupAvailable: false`） | `supported:false`，`staleState.reason` 提示等待适配 | 原样拒绝 | `unsupported_package` |
| exe 版本没变，`app.asar` 被外部改写（`kind: foreign_state`） | `supported:false`、`conflict`，与改动前一致 | 原样拒绝 | `digest_mismatch` |
| 只剩备份、状态记录已不在（`kind: orphan_backup`） | 按当前包报告，单列残留 | 备份会挡住 `apply`（改动前即如此） | 备份摘要属于已登记原版时可删；否则 `digest_mismatch`，保留待人工核对 |

补充规则：

- 同版本卸载重装留下的状态仍属于当前包，不算残留：`staleState` 为 `null`，现有 `apply` 可直接使用。
- 备份摘要与状态记录的原包摘要不符时，`forget` 把该文件和它的状态记录一起列入保留清单并报人工核对，退出码 11；状态记录是这份备份唯一的来历凭证，原样重试不会把它当成可删的孤儿备份。人工删除或更正该备份后再执行 `forget`，才会清掉状态记录。
- 没有可清理的残留时 `forget` 退出码 18（`no_stale_state`）。
- 任何命令都不自动删除，`forget` 从不改动 `app.asar`。
- setup 的 local-only 预检遇到可清理的残留会停下（`local-only preflight stopped: stale patch state …`）并给出 `forget` 的步骤；`Status` 的 `local_only_patch` 透出 `staleState`；外部应用命令遇到残留以退出码 11 拒绝；外部还原命令跳过补丁还原、照常恢复网关模式，回执的 `stale_patch_state` 标注残留。

## 验证结果

| 检查 | 结果 |
| --- | --- |
| 补丁工具契约 | 新增 `local-only-stale-state.test.mjs` 11 项，先红后绿。实现时 9 项在红阶段全部失败（现状报 `conflict`、没有 `staleState`、没有 `patchForget`、用法不含 `forget`），实现后通过；审查修复时改写 1 项、新增 2 项，同样先红后绿。覆盖升级残留的识别、写命令仍拒绝、预演不写、确认后清理并可重新打补丁、备份不符时两者都保留且原样重复结论不变、新包未登记与同版本被改写拒绝、同版本重装不算残留、孤儿备份两种、备份位置被目录占用、格式 1 状态、CLI 用法与退出码表 |
| 本地补丁与发布构建回归 | `local-only-*.test.mjs` 全部文件（含逐包档案）与 `release-build.test.mjs` 实现时 127 项通过，审查修复后 129 项通过 |
| 安装脚本 | `setup.test.mjs` 新增 2 项，先红后绿：改动前预检不拒绝、外部应用命令走到 `apply`（桩回执退出码 12 而非 11）。全文件 59 项通过 |
| 隔离副本冒烟 | 见下表，21 步全部通过 |
| 日常安装目录 | 操作前后 `app.asar` 与 exe 的 SHA-256、大小、修改时间一致，`resources/` 一级文件清单一致 |

隔离副本冒烟使用本工作树的补丁工具和默认系统边界（真实读取 exe 版本、fuse 与进程枚举），不启动 Desktop：

| 步骤 | 结果 |
| --- | --- |
| 原版副本 `status` | `original`，档案 `windows-4.2.0.11320-102f6bfa`，`staleState` 为 `null` |
| 写入手工状态后 `status` | `supported:true`、`original`、新包档案；`staleState.kind: stale_state`，记录版本 `4.1.2.11125`，`cleanupAvailable: true`，备份不存在 |
| `prepare`、`restore` | 均退出码 11、`digest_mismatch`，原因含 `forget` |
| `forget`（预演） | 退出码 0，只列出状态文件；文件未改动 |
| 放入摘要不符的占位备份后 `forget`（预演）（审查修复前） | 退出码 11：删 1 留 1，保留项为占位备份。结论已变，见下一节 |
| `forget --yes`（审查修复前） | 退出码 11：状态记录已删，占位备份原样保留。结论已变，见下一节 |
| `status`（审查修复前） | `staleState.kind: orphan_backup`、`cleanupAvailable: false`；再次 `forget --yes` 以 `digest_mismatch` 拒绝。结论已变，见下一节 |
| 人工移除占位备份后 `prepare` → `apply` | 候选属于新包档案；补丁版 `app.asar` 的 SHA-256 为 `75ce445deb33eb2187fa54e9b5f35f0e8a532468d4ad78befcf95df0317fd853`，与 [4.2.0 适配记录](21-windows-4.2.0-candidate.md)一致 |
| `status` → `restore` → `status` | `patched` 且 `staleState` 为 `null`；还原后的摘要等于原包 `102f6bfa…`；状态记录与备份均已不存在 |

## 审查修复

PR 审查（[#248](https://github.com/ONEGAYI/ZCode-Plugins/pull/248)）对 `forget` 提出两条，均已修复：

| 问题 | 修复 | 回归 |
| --- | --- | --- |
| 备份与记录不符时，确认清理保留了备份却先删掉了状态记录。文件原样再预演，这份备份被当成没有状态的孤儿备份，摘要属于已登记原版就会进删除清单 | 两者一起列入保留清单，不删除任何文件；人工删除或更正备份后再执行 `forget` 才清掉状态记录。备份与记录相符、备份不存在、真正没有状态的孤儿备份，判定不变 | 当前包、状态记录、备份分属三个已登记原包，同一输入连续预演、确认、再预演、再确认，删除清单始终为空，三个文件逐字节不变；同一份备份在没有状态记录时仍可清理 |
| 备份位置被同名目录占用时，`status` 与清理预演直接抛 `EISDIR` | 备份存在但读不了时如实标出 `backup.unreadable`，不再抛系统错误：没有状态记录的按未登记的孤儿备份保留；有状态记录的与记录一起保留 | 两种情形下 `status`、预演、确认都返回结构化结果，目录原样保留，`app.asar` 与状态记录逐字节不变；位置空出来后状态记录照常可以清理 |

上面冒烟表的“占位备份”三步先于审查修复，冒烟没有重跑，这三步以本节为准。

未改的相邻表现：同样现场下 `apply`（没有状态记录的已登记原版、对已应用补丁重复应用）与已应用状态的 `restore` 仍会抛 `EISDIR`，都在写文件之前中止、不改动任何文件。这三条不在审查点名范围内，是否并入由维护者决定。

## 过程中的一次失误

验证安装脚本时，新增用例起初直接执行了外部还原脚本。该脚本内部会再调用 `setup.ps1 -Action Restart`，直接执行等于用真实系统边界跑了一遍（参数指向测试临时目录），而既有用例都是经测试桩包装执行的。事后只读核对：计划任务仍在运行且动作指向日常启动器，网关进程的启动时间仍是数日前，启动器、活动记录、网关配置的修改时间未变，用户环境变量仍是日常值。那次执行被 `setup.ps1` 自身的检查挡住：任务在运行而健康不可达时不改配置。

已修正：还原脚本改为经测试桩包装执行，并加了两道断言守住前提——直接执行前确认脚本不会再调用 `setup.ps1`，包装执行前确认还原脚本确实会调用。同类验证请沿用这个写法。

## 未执行项

- 真实经历过一次自更新的安装目录。本机没有旧版安装包，状态记录为手工构造。
- “摘要匹配的旧版备份被自动删除”只在契约测试里用合成档案覆盖，副本冒烟用的是摘要不符的占位备份。
- 未启动打补丁后的副本做原生验收；补丁字节与 [4.2.0 适配记录](21-windows-4.2.0-candidate.md)相同，那一份已有原生验收。

冒烟脚本、改动前工具的回执与逐步输出位于忽略目录 `.scratch/lo-stale/`。原包字节不入库。
