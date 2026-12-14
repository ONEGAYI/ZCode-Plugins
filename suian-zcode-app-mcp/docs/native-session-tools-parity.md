# 原生会话工具对照：ZCode 3.18 起与本插件的覆盖关系

**ZCode 3.18 起原生已有 12 个会话控制工具，本插件 20 个工具中 4 个被完全覆盖、8 个部分覆盖、8 个没有对应**。改名、置顶与归档复原已按宿主版本让位，其中归档是有意取消活跃保护的行为变更；定时任务启停因原生只能自暂停、不能恢复而保留。

2026-12-14。依据有两条：运行中宿主（Desktop 4.2.1）在人工轮会话里暴露的原生工具 schema，以及官方 [4.2.0 源码提交 `82a618d4`](https://github.com/zai-org/ZCode/commit/82a618d43999f50b22115cfba5d602ec2c6b9e8b) 的工具定义与 Host 端实现。下文行号均指向 4.2.0 源码；“已核实”指对照源码行或宿主工具面，推断与待验证单独标出。

## 原生会话控制工具面

- **清单**：App 位置是封闭的 12 个意图（[app-control/contract.ts:52-78](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/packages/shared/src/app-control/contract.ts#L52-L78)）：ListProjects、ListSessions、ReadSession、CreateSession、ForkSession、SendToSession、WaitSessions、InterruptSession、RenameSession、OpenSession、SetSessionArchived、SetSessionPinned。独立 CLI 位置注册其中 8 个，项目、打开、归档和置顶四个只在 App 位置提供（[session-control/CONTRACT.md:9](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/apps/zcode-cli/packages/core/src/tool/session-control/CONTRACT.md#L9)）。上下文压缩、当前会话识别、工件和额度不在其中。
- **版本坐标**：`v3.17.2` 快照（[`a9fe401e`](https://github.com/zai-org/ZCode/commit/a9fe401eede6e6e5e01be9048679c206fe6f02d9)，2026-11-03）尚无会话控制模块；12 个工具名在 3.18.0（[`b95ebaff`](https://github.com/zai-org/ZCode/commit/b95ebaffeab641907b38652f45c1502bd762972d)，2026-11-11）、3.18.2、4.0.0、4.2.0 四个源码快照逐字一致，注册没有功能开关（[handlers/index.ts:92](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/apps/zcode-cli/packages/core/src/tool/handlers/index.ts#L92)、[:254](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/apps/zcode-cli/packages/core/src/tool/handlers/index.ts#L254)）。Desktop 4.2.1 的工具面与之相符。
- **使用限制**（已核实源码）：写工具一律需要审批（[session-control/index.ts:217](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/apps/zcode-cli/packages/core/src/tool/session-control/index.ts#L217)）；子代理作用域直接拒绝（[:168-175](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/apps/zcode-cli/packages/core/src/tool/session-control/index.ts#L168-L175)）；目标会话须属于调用者绑定的本机 Host，远端来源只能发现（[app-control/index.ts:78-96](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/packages/services/src/app-control/index.ts#L78-L96)）。
- **上游路线**：设计文档把“自动化、目标、用量、面板”列为后续候选，未展开（[zcode-app-control-design.md:549](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/docs/architecture/zcode-app-control-design.md#L549)）。

## 对照

| 本插件工具 | 原生对应 | 判定 | 原生缺的部分 |
| --- | --- | --- | --- |
| `rename_session` | `RenameSession` | 已达到 | 不做双库标题复核 |
| `pin_session`、`unpin_session` | `SetSessionPinned` | 已达到 | 无 |
| `restore_session` | `SetSessionArchived`（`archived` 为 false） | 已达到 | 无 |
| `archive_session` | `SetSessionArchived`（`archived` 为 true） | 部分 | 没有活跃检查，也没有针对活跃会话的额外确认，仍在运行的会话同样被归档 |
| `list_sessions` | `ListSessions` | 部分 | 只按标题搜，不能按目录、ID 或未归类筛选；按更新时间排序，不置顶优先 |
| `list_pinned_sessions` | `ListSessions` | 部分 | 返回带 `pinned` 字段，没有筛选参数 |
| `read_session` | `ReadSession` 的 messages 视图 | 部分 | 只有 `id/role/text`，无附件信息；从旧到新正向翻页 |
| `list_projects` | `ListProjects` | 部分 | 只返回项目引用与名称，没有工作区根，不能按目录反查项目 |
| `start_session` | `CreateSession` | 部分 | 只能建在已注册项目；权限固定 build；没有标题与锁名、附加目录、`message_file`、父子会话工件链接 |
| `send_message` | `SendToSession` | 部分 | 固定排队投递，没有 guide 模式与 `message_file` |
| `list_crons` | `CronList` | 部分 | 只列当前工作区 |
| `compact_session`、`get_current_session`、`set_cron_paused_and_resumed`、`reset_cron_tools_visibility`、`get_artifacts`、`set_artifacts`、`get_glm_balance`、`reset_glm_quota` | 无 | 未达到 | 12 个意图中不含 |

“已达到”指原生有工具能完成同一动作，且不丢原有的保护；“部分”指原生能完成核心动作，但缺关键参数、模式、范围或保护。

依据：`ListSessions` 的过滤与排序见 [discovery.ts:254-306](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/packages/services/src/app-control/discovery.ts#L254-L306)，摘要字段见 [results.ts:11-20](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/packages/session-control/src/contract/results.ts#L11-L20)；`ReadSession` 的正向分页见 [app-control/index.ts:188-226](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/packages/services/src/app-control/index.ts#L188-L226)，消息字段见 [contract/common.ts:299-303](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/packages/session-control/src/contract/common.ts#L299-L303)；`ListProjects` 的结果见 [contract/app.ts:118-121](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/packages/session-control/src/contract/app.ts#L118-L121)；`CreateSession` 固定 build 见 [execution.ts:385-394](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/packages/services/src/app-control/execution.ts#L385-L394)，权限模式只对扩展开放见 [contract/app.ts:62-81](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/packages/session-control/src/contract/app.ts#L62-L81)；`SendToSession` 固定排队见 [execution.ts:485-490](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/packages/services/src/app-control/execution.ts#L485-L490)，guide 不在本批参数见 [zcode-app-control-design.md:594](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/docs/architecture/zcode-app-control-design.md#L594)；`CronList` 只列当前工作区见 [cron.ts:121-129](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/apps/zcode-cli/packages/core/src/tool/handlers/cron.ts#L121-L129)。

原生额外提供而本插件没有的：`ForkSession`、`InterruptSession`、`OpenSession`、`WaitSessions`；`ReadSession` 的 summary 视图（实时运行状态）；`CronCreate`、`CronUpdate`、`CronDelete`（任务绑定当前会话）；`OffPeakCreate`、`OffPeakList`；`ListModels`；对已连接远程来源的发现。

## 让位：改名、置顶与归档复原

- `server.mjs` 注册工具前调用 `hostVersionAtLeast(config.zcodeAppVersion, NATIVE_SESSION_TOOLS_SINCE)`（门槛 `[3, 18]`），为真时不注册 `rename_session`、`archive_session`、`restore_session`、`pin_session`、`unpin_session`。控制器实现与结果简报保留，供更低宿主使用；`list_pinned_sessions` 与其余工具不变。
- 版本取 Desktop 注入 CLI 运行环境的 `ZCODE_APP_VERSION`（[desktopRuntimeEnv.ts:618](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/packages/desktop/src/main/desktopRuntimeEnv.ts#L618)），MCP 子进程继承。只认点分数字，主次版本按数值比较；无法识别（非 Desktop 客户端、未注入、带预发布后缀）时不让位，清单保持不变。完整文本策略的兜底方向相反：无法识别的版本按达到门槛处理，照常写入。两者共同点是取不到版本时宁可多给。两个判定在 `tool-result.mjs` 共用同一解析。
- 归档是有意取消一项保护，不是等价去重（已核实源码）：原生归档不检查会话是否仍在运行，也不中断执行，没有针对活跃会话的额外确认，原生写工具仍走正常审批（[app-control/index.ts:230-245](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/packages/services/src/app-control/index.ts#L230-L245)），本插件 `archive_session` 的两次活跃检查、`confirmation_required` 与 `force` 许可在宿主 3.18 起不再出现，原生没有同等能力。改名是等价让位，差异只在原生经 `mutateTask({kind:"rename"})`（[execution.ts:532-553](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/packages/services/src/app-control/execution.ts#L532-L553)），不做双库标题复核，`title_store_diverged` 告警随之消失。
- 子代理内没有替代入口：原生会话控制拒绝子代理作用域（[session-control/index.ts:168-175](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/apps/zcode-cli/packages/core/src/tool/session-control/index.ts#L168-L175)），而本插件的工具对子代理可见。Desktop 4.2.1 的子代理会话里，让位前的 0.12.0 这五个工具出现在工具清单中（评审时的观察，可调用性未实测）。让位后子代理内做不了这五个动作。

## 定时任务启停为何保留

原生定时工具有五个：CronCreate、CronList、CronUpdate、CronDelete、CronPauseSelf。`CronPauseSelf` 不能替代 `set_cron_paused_and_resumed`（已核实源码与官方文档）：

- 只在任务触发的执行轮里可见，绑定会话的普通用户轮中隐藏（[turn-tool-visibility.ts:33-38](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/apps/zcode-cli/packages/core/src/runtime/methods/turn-tool-visibility.ts#L33-L38)）。
- 没有参数，目标只能是触发本轮的那个任务（[cron.ts:131-161](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/apps/zcode-cli/packages/core/src/tool/handlers/cron.ts#L131-L161)）。
- 只暂停，不恢复：官方文档写明“工具只暂停……用户可在列表页恢复”，恢复沿用列表页的 `setEnabled(true)`（[automation-edit-status.md:673-696](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/docs/automation-edit-status.md#L673-L696)、[:728-731](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/docs/automation-edit-status.md#L728-L731)）。
- `CronUpdate` 可改字段不含启停（[automation.ts:183-191](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/apps/zcode-cli/packages/contracts/src/tools/automation.ts#L183-L191)）。

所以“任务自己判断停止条件后停下”原生已覆盖，创建任务时把停止条件写进 prompt 即可；“在人工轮暂停指定任务”和“恢复”没有原生入口。[定时任务技能](../skills/automations/SKILL.md)的 PR 巡查联动（修复前暂停、推送后恢复）两步都依赖本插件工具。

## 未核实与待验证

- 源码核对到 4.2.0，Desktop 4.2.1 只核对了工具面，内部实现是否有微调未查。
- 3.18 至 4.2.0 之间的真实宿主未实测。让位的依据是四个源码快照清单一致；源码快照不等于发行包字节。
- 自动轮内用原生 `SendToSession` 给当前会话排队消息、结束本轮后能否恢复 Cron 写工具：源码上 `sendToSession` 不禁止目标为自身，只有 `WaitSessions` 有 `self_wait` 守卫（[wait.ts:42-44](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/packages/session-control/src/application/common/wait.ts#L42-L44)）；但原生没有获取当前会话 ID 的工具，该写工具在自动轮内能否通过审批也未验证。`reset_cron_tools_visibility` 与 `get_current_session` 因此保留。
- 让位前这五个工具在子代理内的可调用性未实测；“子代理内做不了这五个动作”据此成立。
- `reset_cron_tools_visibility` 描述里“官方 Cron 写工具能看见但调不动”：4.2.0 的主路径是在 provider 请求边界隐藏（[turn-tool-visibility.ts:26-32](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/apps/zcode-cli/packages/core/src/runtime/methods/turn-tool-visibility.ts#L26-L32)），handler 再拒绝一次（[cron.ts:44-63](https://github.com/zai-org/ZCode/blob/82a618d43999f50b22115cfba5d602ec2c6b9e8b/apps/zcode-cli/packages/core/src/tool/handlers/cron.ts#L44-L63)）；源码注释说明旧入口或异常 provider 仍可能提交。是否修订描述以实测为准。

## 验证

- 契约测试先红后绿。`tests/mcp.test.mjs` 经进程内 MCP 服务断言版本矩阵下的工具清单，并确认被撤工具不可调用、不触达控制器；`tests/tool-result.test.mjs` 断言门槛函数的数值比较与无法识别的版本；`tests/stdio.test.mjs` 经真实 `cli.mjs` 断言注入版本后的清单；`tests/release-package.test.mjs` 对解包后的发布产物断言 3.16.0 下十九个、3.18.0 下十四个。
- stdio 测试原先继承运行环境的 `ZCODE_APP_VERSION`，在宿主会话内跑与在干净终端里跑结果不同。现已对两种环境显式固定，两种环境下均通过。
- `origin/dev`（`ca0ca8d`）基线 253 项全过。改动后全量 256 项全过，在宿主会话环境（`ZCODE_APP_VERSION=4.2.1`）与剔除该变量的环境各跑一次，结果一致。
- 以上是代理验证口径，不是用户验收。
