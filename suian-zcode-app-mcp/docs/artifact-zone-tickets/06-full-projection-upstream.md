# 工件区完整版：每请求唯一最新尾部状态投影

GitHub Issue：[#36](https://github.com/ONEGAYI/ZCode-Plugins/issues/36)，标签 enhancement、wait-for-upstreaming。

本地标识：AZ-06。状态：等待上游，尚未实施。Blocked by：ZCode 提供正式的请求级临时状态槽，并具名确定支持版本。demo 的 #28–#31 不以本票为前置条件。

## 问题与目标

demo 接受用户提交时的管理提示词和统计在运行时上下文中累积，完整列表通过 get_artifacts 读取。完整版要求每个适用模型请求都携带一份最新完整工件状态，旧自动投影不随历史再次发送。

本票保留原 #29 的严格请求投影目标，避免把 demo 的摘要放宽当作完整版已解决。历史断点分叉采用已确认的 SQLite 快照规则，不再要求在点击原生分叉时冻结父最新状态。

## 所需上游契约与验收

- [ ] 正式插件入口在每个适用模型请求装配时读取当前会话最新状态，有稳定的状态槽/来源 ID。
- [ ] 同一最终请求只附一份自动工件投影，包含管理说明、revision 与完整条目；空状态同样可见。
- [ ] Provider 序列化后仍位于约定的 messages 数组末端，工具调用/结果配对及顺序合法。
- [ ] set 成功后的工具续跑、重试、连续输入、压缩和恢复按已定义请求范围刷新，不复用旧状态。
- [ ] 自动投影不写入权威运行时历史、聊天持久化或恢复快照；保留正常用户文本、工具参数及工具回执，不靠删除同名文本实现唯一性。
- [ ] 读取或生成失败能明确阻止请求携带未知/旧状态；诊断日志的保存边界另作明确说明。
- [ ] 固定支持版本和加载产物，用隔离 Host 捕获实际最终请求、运行时历史和持久数据验收，不能只凭 Hook 输出或 formatter 单测解除等待标签。

## 已知边界

#27 的 3.14.5.7961 隔离运行已证实 UserPromptSubmit.additionalContext 会过时、累积且不是最终请求尾部。3.15.1 的 UI 插件与原生侧栏不提供请求级唯一替换槽；当前七类 Hook 和运行时追加路径仍不能作为上述严格契约的替代。

固定源码：[Hook 枚举](https://github.com/zai-org/ZCode/blob/aac4755666d09fdcd70272fcf063c077a639015f/apps/zcode-cli/packages/contracts/src/hooks/index.ts#L7)、[Hook 上下文追加](https://github.com/zai-org/ZCode/blob/aac4755666d09fdcd70272fcf063c077a639015f/apps/zcode-cli/packages/core/src/runtime/methods/hooks.ts#L106)、[3.15.1 UI 文档](https://github.com/zai-org/ZCode/blob/aac4755666d09fdcd70272fcf063c077a639015f/UI_PLUGIN.md)。

本票建在本仓库记录依赖；没有向 ZCode 上游发票、修改其源码或替换运行时。demo 规格附于 #28；#27 保留原始严格规格与历史验证记录。

## 上游核查记录

### 2026-12-01：仍未满足

**结论：上游仍未提供请求级临时状态槽**，本票继续保持等待上游。票面、标签与验收项均未改动。本记录已作为 [#36 的评论](https://github.com/ONEGAYI/ZCode-Plugins/issues/36#issuecomment-7316520883)发布，两处内容一致。

#### 核查对象

- 公开源码：从本票钉定的 `aac4755666`（v3.15.1，2026-10-10）到 zai-org/ZCode 的最新提交 `a4b4445141`（v4.0.0，2026-11-23），之后共 8 个同步提交。
- 发行产物：ZCode 4.1.2.11125 的 `resources/glm/zcode.cjs`（CLI 运行时），15,913,634 字节，SHA-256 `4d21a0e0fce9d961c80de5f11045cf56d7ccc890aae76f513f3437901e284b1d`。公开源码没有 4.1.x，这个版本只能核对产物。
- 随包文档：`zcode-guide-plugin` 的 `skills/diagnosing-hooks/SKILL.md`。

#### 源码依据（固定到 `a4b4445141`）

**本票基线之后的变化**

1. 生命周期 Hook 的附加上下文改为先写库再进历史，冷恢复时原样回放（[source.ts L133-L135](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/apps/zcode-cli/packages/core/src/system-reminder/source.ts#L133-L135)）。3.15.1 时这个描述符是 `per_current_turn`，注入函数只写内存。UserPromptSubmit 的上下文现在由输入附件收集持久化后提交，并且只在本轮第一次收集时写入（[turn-loop.ts L424-L434](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/apps/zcode-cli/packages/core/src/runtime/methods/turn-loop.ts#L424-L434)）。验收项要求的不写入运行时历史、聊天持久化与恢复快照，因此比 3.15.1 更难满足。
2. compaction 之后以 `compact` 重跑 SessionStart，结果作为 compaction 附件的最后一项写入（[hooks.ts L169-L198](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/apps/zcode-cli/packages/core/src/runtime/methods/hooks.ts#L169-L198)）。它只覆盖压缩这一种情况，并且进入历史。
3. 新增扩展宿主，[能力表](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/packages/shared/src/extension-host/capabilities.ts#L94-L407)共 34 项：上下文用量与模型列表只读、会话读写、预填草稿、设置、通知、视图，没有一项作用于模型请求的装配；设计文档的[第五阶段要点](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/docs/plugins/extension-host.md#L713)也不含。最接近的两项是 `workbench.startDraft`，只预填草稿、不自动发送（[capabilities.ts L145-L153](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/packages/shared/src/extension-host/capabilities.ts#L145-L153)）；以及 `sessions.sendToSession`，以“来自插件”的消息身份进入会话。

**未变的既有边界**

4. Hook 事件仍是七类，`additionalContext` 仍只是可选字符串，没有来源 ID 或替换语义（[contracts/hooks/index.ts L7-L15](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/apps/zcode-cli/packages/contracts/src/hooks/index.ts#L7-L15)）；七类以外的事件被诊断为 `plugin_hook_unsupported_event`（[adapters/plugins/index.ts L556-L566](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/apps/zcode-cli/packages/adapters/src/plugins/index.ts#L556-L566)）。`runUserPromptSubmitHooks` 在运行时只有一个调用点（[turn.ts L596](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/apps/zcode-cli/packages/core/src/runtime/methods/turn.ts#L596)），工具续跑与重试不会重跑。
5. `ui/update-model-context` 只存在于 composer 草稿与 prompt 尾块，用户可见、可删（[pluginUiModelContext.ts L4-L7](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/packages/ui/src/plugin-ui/domain/pluginUiModelContext.ts#L4-L7)），随发送清空（[ConversationComposer.tsx L987](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/packages/ui/src/v4/ConversationComposer.tsx#L987)），单条上限 16K 字符（[pluginUiModelContext.ts L24](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/packages/ui/src/plugin-ui/domain/pluginUiModelContext.ts#L24)）。它随用户下一次发送进入对话，不覆盖工具续跑期间的请求。原来的 `plugin_ui_state` 提醒源已在 2026-09-12 删除（[source.ts L229](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/apps/zcode-cli/packages/core/src/system-reminder/source.ts#L229)）。
6. 每请求来源 10 项全部是宿主内部源（[source.ts L53-L64](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/apps/zcode-cli/packages/core/src/system-reminder/source.ts#L53-L64)）；请求前公告只有指令文件、会话上下文和日期三类（[context-refresh.ts L369-L392](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/apps/zcode-cli/packages/core/src/runtime/methods/context-refresh.ts#L369-L392)）；插件组件仍只装配命令、Hook、MCP 与 Skill（[adapters/plugins/index.ts L426-L454](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/apps/zcode-cli/packages/adapters/src/plugins/index.ts#L426-L454)）。
7. Hook 自身出错时缺省放行，`deny` 只对 PreToolUse 生效（[contracts/hooks/index.ts L29-L39](https://github.com/zai-org/ZCode/blob/a4b4445141eb7d3b3e99eada9292775383bfc44e/apps/zcode-cli/packages/contracts/src/hooks/index.ts#L29-L39)）。

#### 产物依据（4.1.2.11125）

先校验上述 SHA-256，再按范围读取。偏移是 UTF-8 文件字节偏移，0-based，左闭右开；压缩后的变量名只对该哈希的产物有效。

| `zcode.cjs` 字节范围 | 内容 |
| --- | --- |
| `[1409961, 1410169)` | Hook 事件枚举，恰好七类 |
| `[5191676, 5191854)` | 每请求来源列表，10 项，与 4.0.0 源码逐项一致 |
| `[5193112, 5193181)` | `hook_context` 描述符为 `current_turn` / `resume_history` |
| `4440785`、`4577459` | 诊断码 `plugin_hook_unsupported_event` |

随包文档写明事件“恰好七类”，并点名 `Notification`、`SubagentStop`、`PreCompact` 不受支持。

有两个名字在排查时容易误判，均已排除。`BeforeModelRequest` 的 11 处出现全部是 `providerRuntimeHeadersPort` 的 `shouldRefreshBeforeModelRequest` 与 `refreshBeforeModelRequest` 方法名。`SubagentStop` 抽查的前 5 处命中的都是内部事件 `SubagentStopped`。两者都不是 Hook。

#### 对照验收项

| 验收项 | 现状 |
| --- | --- |
| 请求装配时读取最新状态，有稳定的状态槽或来源 ID | 没有任何入口 |
| 同一请求只附一份，空状态可见 | UserPromptSubmit 每轮只在用户提交时生成一次，不随每个请求刷新 |
| Provider 序列化后位于 messages 末端 | 只保证落在本轮输入附件批次末尾，不覆盖工具续跑后的请求 |
| 续跑、重试、连续输入、压缩和恢复后刷新 | 续跑与重试不重跑 Hook，连续输入会把旧投影留在历史里；压缩后只重跑 SessionStart，且写入历史 |
| 不写入运行时历史、持久化或恢复快照 | Hook 上下文先写库再进历史；`update-model-context` 进入用户消息 |
| 读取或生成失败时阻止请求携带旧状态 | Hook 出错缺省放行 |
| 固定支持版本和加载产物，用隔离 Host 验收 | 没有可验收的契约，也没有具名版本 |

#### 限制

- 只做了静态核查，没有按第七条用隔离 Host 捕获实际请求。判断“没有出现新入口”不依赖实跑；将来要解除等待标签，仍须按第七条实跑。
- 4.1.2.11125 只核对了 CLI 产物的上述范围和随包文档，没有审计桌面端 `app.asar`，也不是全量字节审计。
- 上游仓库已禁用 Issues，v4.0.0 的发布说明只有构建信息，已查阅的 `docs/plugins` 文档中也没有相关计划，因此无法具名支持版本。
