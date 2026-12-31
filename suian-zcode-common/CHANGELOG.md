# 更新日志

## [0.12.4] - 2026-12-31

本次只需更新 common。使用在线 relay 的用户不需要打 local-only 补丁。更新插件后，在 common 的 setup 中重载网关，核对运行版本为 `0.12.4`；若桌面远控已经停止，请再关开一次「远程控制」。

### Bug 修复

- 修复 V2 relay 协商共享终端策略后，无手机时本地 RPC 刚接入就断线、已配对时网关代发的建桥握手被忽略的问题。手机换端时保留正在使用的本地桥，迟到的回复不转给新手机。机器人专用通道不与本地调用混用。[#268](https://github.com/ONEGAYI/ZCode-Plugins/issues/268) · [#269](https://github.com/ONEGAYI/ZCode-Plugins/pull/269)
- 用 Windows 4.2.3、4.2.4 原包传输代码和回环中继验证。4.2.4 无手机时由 4 次全断变为 4 次全部附着成功；模拟手机完成握手和建桥。线上中继与真实手机扫码仍待实测。

### 新增

- local-only 增加 Windows x64 `4.2.4.14551` 精确档案，保留原有 14 份。隔离副本已通过无登录冷启动、网关重启恢复、关闭开关对照和还原。[验证记录](../suian-zcode-app-mcp/docs/local-only/25-windows-4.2.4-candidate.md)

## [0.12.3] - 2026-12-29

local-only 新增 Windows x64 ZCode `4.2.3.14219` 适配，并更正了跨版本残留时补丁命令的拒绝原因。新包在隔离宿主通过了无登录本地链路、网关重启恢复、stdio 只读查询和关闭模式对照。

### 新增

**Windows 4.2.3.14219 适配（[#265](https://github.com/ONEGAYI/ZCode-Plugins/pull/265)）**

- setup 按 exe 完整版本和原版 `app.asar` 摘要自动选档，十三份旧档案保持可用。
- 本包的 `resolveDeviceSid` 回调由逗号表达式改为块语句，并在设备注册前新增 `relay-unavailable` 检查；本地模式的短路改为在块首返回常量，开关关闭时保留该检查与原注册路径。
- 六处替换锚点与压缩名映射按发行包的编译产物逐个核对，并用解析器确认注入点的名字都解析到预期声明；上一包的旧名在新包里仍是别的有效绑定，契约测试逐名拒绝。
- 隔离宿主通过无登录冷启动（约 2.4 秒完成配对）、两次网关重启后重配对、`probeHost` 附着、stdio 只读查询和关闭模式的对照；真实包副本通过补丁应用和逐字节还原。

### Bug 修复

- 跨版本残留且可清理时，`prepare`、`apply`、`restore` 的拒绝原因不再误报“未登记该原包摘要”，改为说明补丁状态记录属于另一个安装包并给出 forget 出路；退出码分类与 `staleState` 字段不变。

> **联网边界**：local-only 的远控链路走回环。ZCode 自身的更新检查、配置拉取与遥测仍会产生到外部 443 的连接，主进程另有周期性短连接，用途未确证。本轮未验证完全离线、在线 relay、手机远控或 MCP 写工具。

> **使用说明**：升级 common 不会改写 ZCode。启用 local-only 时，先用 setup 生成命令，退出目标 Desktop 后再应用。

> **发布验证**：在候选提交 `004b463` 上根级发布工具契约测试 94 项、common 完整测试 541 项各运行一次，全部通过。插件 ZIP 与 Windows x64 四插件离线包已通过匿名下载核验，另用不带凭据的下载独立核对，摘要与发布记录一致。离线包素材优先取本地缓存，只有 app-mcp 0.13.0 的 ZIP 未命中、下载后摘要一致并写回。隔离数据根验收：用包内便携 Node.js 与随包 `zcode.cjs` 从离线包安装四插件，版本、启用状态与依赖检查通过；已安装的 common 0.12.3 与本轮构建一致，对本机 `4.2.3.14219` 原包只读选档正确（`windows-4.2.3.14219-b83a5db5`），状态为原版，发行目录含十四份档案。未在日常宿主升级插件或应用补丁，未调用 MCP 写工具，未用在线 relay 与手机远端验证。

## [0.12.2] - 2026-12-15

local-only 新增 Windows x64 ZCode `4.2.1.11467` 适配，并在隔离宿主验证了无登录本地链路和网关重连。

### 新增

**Windows 4.2.1.11467 适配（[#261](https://github.com/ONEGAYI/ZCode-Plugins/pull/261)）**

- setup 按 exe 完整版本和原版 `app.asar` 摘要自动选档，十二份旧档案保持可用。
- 上游公开源码没有 4.2.1 对应的提交，六处替换锚点与压缩名映射按发行包的编译产物逐个核对后登记。新包的压缩名相对 4.2.0 整体位移，沿用上一包的旧名不会报错、只会静默错绑，契约测试逐名拒绝。
- 隔离宿主通过无登录冷启动（约 2.5 秒完成配对）、网关重启后重配对、stdio 只读查询和关闭模式的对照；真实包副本通过补丁应用和逐字节还原。

### 其他改进

- 隔离调试技能的已知坑位索引回填该包的四条记录（网关重启的恢复判定、对外连接的判读、注册表写回名单的筛选判据、lab 自检的执行时机）。索引位于仓库的调试技能目录，不进发布目录（[#261](https://github.com/ONEGAYI/ZCode-Plugins/pull/261)）。

> **联网边界**：local-only 的远控链路走回环。ZCode 自身的更新检查、配置拉取与遥测仍会产生到外部 443 的连接，主进程另有周期性短连接，用途未确证。本轮未验证完全离线、在线 relay、手机远控或 MCP 写工具。

> **使用说明**：升级 common 不会改写 ZCode。启用 local-only 时，先用 setup 生成命令，退出目标 Desktop 后再应用。

> **发布验证**：在候选提交 `fdd31a2` 上根级发布工具契约测试 94 项、common 完整测试 535 项各运行一次，全部通过。插件 ZIP 与 Windows x64 四插件离线包已通过匿名下载核验，另用不带凭据的下载独立核对，摘要与发布记录一致。隔离数据根验收：用包内便携 Node 与随包 `zcode.cjs` 从离线包安装四插件，版本、启用状态与依赖检查通过；已安装的 common 0.12.2 与本轮构建一致，对本机 `4.2.1.11467` 原包只读选档正确（`windows-4.2.1.11467-38617e26`），状态为原版，发行目录含十三份档案。未在日常宿主应用补丁，未用真实手机与官方 relay 验证。

## [0.12.1] - 2026-12-10

修复网关在本地 RPC 客户端接入时的两个问题：短调用结束后 Desktop 与上游连接闪断，本地客户端接入会结束手机或已离开客户端仍在使用的 Host 桥。两个修复都有契约测试覆盖，闪断修复另做了隔离宿主端测；都没有用真实手机与官方 relay 验证。

### Bug 修复

**本地客户端接入不再结束手机或已离开客户端仍在使用的 Host 桥**（[#255](https://github.com/ONEGAYI/ZCode-Plugins/issues/255)）

- Stop 命名在附着阶段偶发以 `gateway_rpc_protocol_error` 失败，诊断是 `bridge-degraded / terminal-owner-ended`。#162 修的是空闲后复用旧桥；这里失效通知命中的是网关正在使用的桥。原因在网关：它对 Desktop 侧终端归属的记录，与它实际持有的桥不同步。Desktop 收到带不同身份的 bootstrap 就换归属并结束当前桥，下一个带新归属的握手因此打断了在用的桥。
- 入口之一：手机不带页面身份建桥时，网关没有归属可继承，而此前只在有本地客户端时才生成归属，于是发出不带身份的握手与建桥，留下一座无主桥。#176 覆盖的是本地先接入、手机后重连，没有覆盖手机先建桥、本地后接入。入口之二：本地客户端在内部会话查询未结束时离开，#162 的修复让桥保留到查询结束，归属却在最后一个本地连接离开时就被释放。手机更换终端但保持配对，也会造成同样的不同步。
- 现在，网关自己发起的握手与建桥没有归属可继承时认领一个，不再留下无主桥。Desktop 侧归属与物理桥同生命周期：网关仍持有桥时归属冻结；手机失配、出错或更换终端，或本地连接离开且手机未配对时，桥已释放且没有本地客户端才释放归属，由下一次握手建立新归属。不带身份的手机 bootstrap 仍不带身份转给 Desktop，无本地使用者时照旧由真实手机 bootstrap 恢复页面身份换代。不重放模型或改名调用。

> **验证范围**：线上依据是两次失败（Desktop 4.1.2 与 4.2.0）当天的 Desktop 主进程日志，两次形态相同：失败时手机在线并持有一座桥，从那座桥建立到命名失败（相隔 14 秒与 4 分 54 秒）没有传输状态切换，也没有运行时失败或停止窗口运行时的记录。Desktop 结束终端归属的调用点共四处，据此只剩“bootstrap-request 带了与当前归属不同的身份”。手机页面当时是否不带页面身份没有直接采集，是由“命名一侧的 bootstrap 确实让 Desktop 结束了手机的桥”反推的。契约测试按 Desktop 的这一行为（收到带不同身份的 bootstrap-request 就结束当前桥）复现。它与线上 44 次同码记录的关系分开写：阶段、载荷类型、原因、`localClients=1` 与桥就绪状态这些字段在 44 次里全部相同；`rpcInFlight=1` 与其中 43 次相同；`clientPhase=attach` 只与其中 38 次相同，另 6 次是 rpc 阶段，其中 5 次在 10 月，早于 attach 阶段的首次失败。证据只有按字段各自的统计，没有做逐条对应，同码记录也不据此归为同一根因：根因定位只依据上面两次失败的日志，它们也只支持这两次的触发路径。入口之二也能复现，但诊断是 `rpcInFlight=2`，线上 44 次里没有这个值，它在线上的占比没有证据。新增契约 12 项（11 个用例加 1 个矩阵父用例）：6 项在未修复代码上失败、修复后通过；5 项修复前后都通过，其中任务导航、纯本地并发与中继 `INTERNAL` 对应的 4 项单独不触发，只在叠加“手机未带归属建桥”或“中途退出”时失败，另 1 项是保护性用例。受网关改动影响的 8 个测试文件 92 项通过，`gateway-rpc` 93 项通过；common 完整测试没有重跑。没有用隔离宿主、真实手机或官方 relay 验证。Desktop 3.17.2 时期的 37 次同码失败没有 Desktop 日志，触发路径未核实。逐项数据见[证据](docs/terminal-owner-bridge-evidence.json)。

**本地 RPC 短调用不再让网关断开 Desktop 与上游连接**（[#256](https://github.com/ONEGAYI/ZCode-Plugins/pull/256)）

- V2 下，本地 RPC 客户端接入时网关向 Desktop 宣告虚拟配对，Desktop 随即向“手机”发出 data；没有配对手机时这类 data 没有接收方：回环对照里，官方源码自带的 fake-relay-v2 对它回 `error INTERNAL`，此前的网关把 `INTERNAL` 一律转发给 Desktop，Desktop（4.2.0 实测）收到后关闭连接重连，每次短调用结束约 50ms 后 Desktop 与上游同时断开，约 1–2 秒后恢复，期间开始的本地调用以 `gateway_desktop_offline` 失败。线上的闪断日志签名与之一致，原因据此推定，线上 relay 的实际应答没有直接采集。这不是 0.12.0 引入的：虚拟配对自 2026-10-08 起就有，本地日志里 2026-10-20 起就有同签名失败。
- 现在 V2 下已鉴权、没有手机配对也没有本地客户端时，网关不再把这个 `INTERNAL` 转发给 Desktop。这一处理只在回环对照里验证过：此时 Desktop 发往手机的 data 没有接收方，官方源码自带的 fake-relay-v2 对这类 data 回 `INTERNAL`，转发它会让 Desktop 关闭连接重连。它不表示该状态下的 `INTERNAL` 都无害：线上应答的来源、同码的其它故障、与真实手机共存都没有验证；网关对被忽略的 `INTERNAL` 不写日志，排障时看不到这类记录。有本地客户端时沿用原路径（重发配对宣告，不截断正在执行的本地 RPC）；手机配对期间的 `INTERNAL` 与失配通知照旧处理。真实手机失配后，Desktop 发往手机的晚到 data 得到的 `INTERNAL` 同样不再转发；V1 路径没有改动。

> **验证范围**：新增契约 3 项。回归用例先红后绿；另两项是保护性用例（手机上线后 data 照常转发、V1 路径不变），在未修复代码上同样通过。common 完整测试 518 项通过；审查修正后只跑了启动真实网关的四个测试文件，92 项通过。隔离宿主端测用 ZCode 4.2.0 补丁副本与按 V2 契约回应的回环中继夹具（无配对手机，对 data 回 `INTERNAL`）：未修复的 0.12.0 部署构建 17 轮全部闪断，紧跟调用间隔 100ms 的 6 轮全部以 `gateway_desktop_offline` 失败；修复后网关 40 轮零闪断、紧跟调用全部成功、网关错误日志为空，期间中继共回了 160 个 `INTERNAL`；切回未修复网关后闪断随即恢复。端测之后网关源码只做了两处在 V2 下行为等价的调整（提前返回移入 error 分支、限定 V2），由契约测试覆盖，没有重跑端测。真实官方 relay 的应答没有直接采集（线上 error 的具体代码因日志脱敏未读到，按官方源码自带的 fake-relay-v2 对无对端 data 回 `INTERNAL` 推定）；与真实手机配对共存只有契约测试覆盖。逐组数据见[端测证据](docs/gateway-relay-internal-evidence.json)。

> **使用说明**：更新 common 不会替换正在运行的网关。更新后按 setup 的升级步骤重新执行 Status，出现候选待激活（`candidate_pending_activation`）时重载网关（Restart），两个修复才生效；可在网关诊断里核对 `gatewayBuildId` 是否为含本修复的构建。

> **发布验证**：在候选提交 `e8f43f2` 上根级发布工具契约测试 94 项通过；common 完整测试 531 项是在加入离线包素材缓存之前的候选提交 `2f249c1` 上跑的，此后 common 的源码和测试没有变化，只补跑了读取 `docs` 目录的 11 个测试文件共 159 项，全部通过。插件 ZIP 与 Windows x64 四插件离线包已通过匿名下载核验。隔离数据根验收：用包内便携 Node 与随包 `zcode.cjs` 从离线包安装四插件，版本、启用状态与依赖检查通过；已安装的 common 0.12.1 与本轮构建一致，对本机 `4.2.0.11320` 原包只读选档正确，`forget` 预演返回 `no_stale_state`；已安装 title 0.5.2 的发布入口 `status` 与 `doctor` 返回 `not_configured`，`install --check-only` 通过。未在日常宿主应用补丁，未用真实手机与官方 relay 验证。

## [0.12.0] - 2026-12-09

local-only 新增 Windows x64 ZCode `4.2.0.11320` 适配，并为 Desktop 自升级或卸载重装后挡住新包的旧补丁状态补上清理入口 `forget`；原版备份存在但读不了时，各命令改为返回带原因的回执、不再抛系统错误。固定协议库 `vendor/conversation-wire.js` 重建到 ZCode 4.2.0 公开源码，选区引用不再受 8 条上限限制、4.2.0 新增的可选字段在解码后保留，重建过程脚本化并固化为契约测试。

### 新增

**Windows 4.2.0.11320 适配**（[#242](https://github.com/ONEGAYI/ZCode-Plugins/pull/242)）

- setup 按 exe 完整版本和原版 `app.asar` 摘要自动选档，十一份旧档案保持可用。
- 新包的压缩名相对 4.1.2 整体位移，六个注入锚点按新包逐个核对后登记；沿用上一包的旧名不会报错、只会静默错绑，契约测试对此逐名拒绝。
- 隔离宿主通过无登录冷启动（约 2.4 秒配对）、网关重启后重配对、stdio 只读查询和关闭模式的对照；真实包副本通过补丁应用和逐字节还原。

**跨版本残留的清理入口** `forget`（[#247](https://github.com/ONEGAYI/ZCode-Plugins/issues/247)）

- 补丁状态记录与原版备份不在上游安装清单里，Desktop 自升级或卸载重装后会留在安装目录并挡住新版本的选档。此前 `status` 只报“摘要不符”，容易被读成新版本不支持；现在把这种情形单列为 `staleState`，并按当前安装包报告 `original`。
- 新增 `forget` 子命令：默认只预演将删除与将保留的文件，加 `--yes` 才删除；只在当前 `app.asar` 是已登记原版时可用，从不改动 `app.asar`。备份摘要与状态记录不符时，该文件连同它的状态记录一起保留并提示人工核对，原样重试不会把它当成可删的孤儿备份；没有可清理的残留时退出码 18。
- 不显式清理时 `prepare`、`apply`、`restore` 仍照旧拒绝，拒绝原因里给出清理步骤。同版本卸载重装留下的状态仍属于当前包，不算残留；新包尚未登记或同版本被外部改写时不提供清理。
- setup 的 local-only 预检遇到可清理的残留会停下并给出 `forget` 的步骤，不自动删除；`Status` 的 `local_only_patch` 透出 `staleState`；外部应用命令遇到残留以退出码 11 拒绝，外部还原命令照常恢复网关模式并在回执里标注残留。
- 只剩备份、状态记录已不在时识别为孤儿备份：摘要属于已登记原版的可以清理，未登记的保留待人工核对。
- 残留备份存在但读不了（例如位置被同名目录占用）时不再抛出系统错误：`status` 照常报告，并在 `backup` 与 `staleState.backup` 标出 `unreadable`；没有状态记录的按未登记的孤儿备份保留，有状态记录的与状态记录一起保留，都提示人工核对。

> **验证范围（local-only）**：补丁工具新增契约 11 项、安装脚本新增 2 项，均先红后绿；审查修复后本地补丁全部契约测试与发布构建测试 129 项通过，安装脚本未受审查修复影响、沿用实现时的 59 项全量记录。在 4.2.0 原版副本上手工放入旧版状态记录完成冒烟，清理后重新打补丁并还原，日常安装目录全程只读；冒烟先于审查修复，其中“备份不符”三步的结论已变，见[清理入口记录](../suian-zcode-app-mcp/docs/local-only/22-stale-state-forget.md)。本机没有旧版安装包，状态记录为手工构造，未在真实经历过自更新的安装目录上验证。

### Bug 修复

**原版备份读不了时不再抛系统错误**（[#251](https://github.com/ONEGAYI/ZCode-Plugins/issues/251)）

- 原版备份 `app.asar.lo02bak` 存在但读不了（例如位置被同名目录占用）时，为旧修订补丁生成升级候选的 `prepare`、`apply`（全新应用、重复应用与升级）和已应用状态的 `restore` 原先直接抛出系统错误，用户只看到一段堆栈。现在都返回结构化回执，不改动任何文件：需要依赖备份才能继续的四个入口（`prepare` 的升级候选，`apply` 的全新应用与升级，已应用状态的 `restore`）返回 `digest_mismatch`（退出码 11），原因写明“存在但无法读取”及该位置的情况（目录或错误码）；重复应用见下一条。这几个入口原先也都在写文件之前中止，这次改的是把原因说清楚。
- 目标已是该补丁版时重复 `apply` 沿用“不拒绝、只在回执里报告”的既有口径，回执注明还原前需人工核对。
- `status` 在 `backup` 标出 `unreadable: true` 和 `path`；备份不存在、可读且相符、可读但不符三种情形下各命令的回执与改动前逐字一致。
- 外部应用命令在调用补丁工具之前按 `status` 拒绝并指出路径（退出码 11），不激活开关；目标已是当前补丁版、不需要调用 `apply` 时不拦，问题留到还原时由补丁工具报告。外部还原命令沿用既有失败分支：输出原因，保持网关模式与开关不变。

> **验证范围（原版备份读不了）**：新增契约测试 `tests/local-only-unreadable-backup.test.mjs` 23 项——备份位置被同名目录占用时五个入口在改动前失败，备份不存在、可读且相符、可读但不符三种情形的期望值由改动前的模块实际算出、改动后逐字一致；安装脚本新增 3 项外部命令用例，其中提前拒绝的那项改动前失败（桩回执的退出码 12 而非 11），另两项守住既有口径。改动后本地补丁全部契约测试与发布构建测试 152 项、安装脚本全量 62 项通过；收尾时微调拒绝文案与外部命令的一条提示、补一条断言后，重跑本地补丁全部契约测试 144 项与安装脚本的 3 个新用例，均通过。“读不了”只实测了同名目录占用，没有读取权限与读取中途出错未测；改动前命令行入口的输出形态按代码推断，未实跑。

### 其他改进

**固定协议库重建到 ZCode 4.2.0**（[#244](https://github.com/ONEGAYI/ZCode-Plugins/issues/244)）

- `vendor/conversation-wire.js` 从提交 `b95ebaf`（3.18.0）重建到 `82a618d4`（4.2.0）：第一方输入由 55 个变为 56 个，11 个内容有变，新增 `media-preview.ts`。V4 wire 版本仍为 3，六个导出与 `PROTOCOL_V4_LIMITS` 不变。
- 选区引用上限随上游取消。带 9 条以上 `conversationQuotes` 的 userInput 行原先在快照尾窗与分页结果里被降级为 `unreadable`、该行文本丢失，在增量 `row.appended` 里整帧被拒；现在三种输入都放行且文本保留。
- 4.2.0 新增的可选字段（`inputKind`、`fileChanges` 的 `version` 与 `discontinuous`、`activeWorks[].clientId`、`parked`、`activityAvatarDismissed`、`latestFileChanges` 等）原先被旧 schema 剥离，现在在快照、增量与分页结果里保留。闭集取新值、信封多键、未知 delta op 三个反向对照仍被拒，故障码不变。
- 新增 `vendor-build/`：入口垫片与重建脚本 `conversation-wire.mjs` 以固定 esbuild 选项构建并生成清单，`--check` 只读核对现有产物、逐个输入、提交来源与内存重建。清单的输入改按 git blob 字节登记，每条含 `gitBlobSha1`、`bytes` 与 `sha256`，LF 与 CRLF 检出得到同一结果；产物的 `outputBytes` 与 `outputSha256` 同样按 LF 字节。重建工具不进发布目录。
- 重建工具核对构建源与声明的提交：源码根在 Git 仓库内时，`--ref` 须能解析到提交，且每个输入等于该提交下同一路径的 blob，清单记 `sourceVerified: "git"`；不在 Git 仓库内（例如导出目录）时默认拒绝，加 `--allow-unverified-source` 才继续并记为 `"unverified"`。`--check` 如实报告提交来源是否核实，空输入清单不再给出成功。带工具链重建时，清单的来源核实标记随核实环境变化（导出目录上必然记为未核实），不计入清单比对；本次是否核实与标记是否不同分别报告，清单另有差异时仍然不通过。
- 新增契约测试 `tests/vendor-conversation-wire.test.mjs`，覆盖选区引用、反向对照故障码、新增可选字段保留、导出面与清单自洽；`tests/vendor-build-source.test.mjs` 覆盖来源核对、空清单拒绝与重建比对。

> **验证范围（conversation-wire）**：重建脚本先对 3.18.0 提交逐字节复现已入库的旧产物，再构建 4.2.0 产物，56 个输入的 git blob 标识、字节数与 SHA-256 已逐条对照上游仓库；来源核对加入后在上游提交的 Git 源码根上重建，产物逐字节不变，清单记为经 Git 核实，错误的提交号与被改动的输入都在写文件之前被拒；同一提交导出到不含 `.git` 的目录后带工具链核对，只差来源核实标记时通过并如实报未核实，清单另有差异时仍然不通过。common、app-mcp、side-editor、title 四个包的 `npm test` 各运行一次并全部通过（side-editor 未含 `test:browser`），common 发布目录另经仓库根的发布校验函数核对。契约测试使用手工构造的快照、增量与分页结果，不代替 4.2.0 发行包里的真实会话；side-editor 评论状态流在真实 4.2.0 会话里的验收待用户手动操作。与 local-only 变更合并进 dev 前，在合并后的树上重跑了两边受影响的契约测试与发布构建测试共 156 项；四包全量没有在合并后的树上重跑。

> **使用说明**：升级 common 不会改写 ZCode。Desktop 自升级或卸载重装后，若 setup 的 local-only 预检提示有可清理的旧补丁状态，先运行补丁工具的 `forget` 预演并核对清单，确认后加 `--yes` 清理，再重新 setup；`forget` 从不改动 `app.asar`。

> **发布验证**：在候选提交 `95d9bfd` 上四个包各运行一次 `npm test`，共 992 项（side-editor 未含 `test:browser`）；其中 3 项时限很短的子进程用例在四包并行时超时，低负载下重跑所在的两个测试文件全部通过，所在模块本轮没有改动。插件 ZIP 与 Windows x64 四插件离线包已通过匿名下载核验。隔离数据根验收：用随包 `zcode.cjs` 从离线包安装四插件，版本、启用状态与依赖检查通过；已安装的 common 对本机 `4.2.0.11320` 原包只读选档正确，`forget` 预演返回 `no_stale_state`。未在日常宿主应用补丁，未在真实经历过自更新的安装目录上验证。

## [0.11.2] - 2026-12-04

修复非 Windows 平台运行依赖完整性检查 Hook 时的错误通知路径，并强化 Linux SSH 远端接入的公共安装引导。

### Bug 修复

- 非 Windows 平台执行 `depcheck-hook` 发现发布包缺失时，只将结果落盘 `depcheck-last.json` 并返回 `logged_non_windows`，不再尝试注册或弹出 Windows Toast 通知（[#239](https://github.com/ONEGAYI/ZCode-Plugins/pull/239)）。

### 其他改进

- `setup` 技能补齐 Linux Source Server 远端检查与交接流程：核对插件安装与全局启用状态、执行 `depcheck-hook.mjs --scan-only`，并引导衔接命名插件完成配置与终检门禁（[#239](https://github.com/ONEGAYI/ZCode-Plugins/pull/239)）。

> **验证范围**：Windows 通知分支（`win32`）与非 Windows 跳过分支（`linux`）均已在契约测试中显式覆盖；已通过随包 `zcode.cjs` 隔离数据根离线包安装与 `depcheck-hook --scan-only` 验收（4 插件齐全、`ok: true`）。真实 Linux SSH 远端环境与 Windows 弹窗表现待真机验收。

## [0.11.1] - 2026-12-01

local-only 新增 Windows x64 ZCode `4.1.2.11125` 适配，并在隔离宿主验证了无登录本地链路和网关重连。

### 新增

**Windows 4.1.2.11125 适配（[#234](https://github.com/ONEGAYI/ZCode-Plugins/pull/234)）**

- setup 按 exe 完整版本和原版 `app.asar` 摘要自动选档，十份旧档案保持可用。
- 新包的压缩名相对 4.0.0 整体位移，六个注入锚点按新包逐个核对后登记。
- 隔离宿主通过无登录冷启动（约 4.6 秒完成配对）、网关重启后重配对、stdio 只读查询和关闭模式的对照；真实包副本通过补丁应用和逐字节还原。

### 其他改进

- 隔离调试技能补充同用户验收的注册表备份、核对与恢复做法：在限定的子树做全量快照与前后差，内容筛选只用于定位。配套工具不进发布目录（[#234](https://github.com/ONEGAYI/ZCode-Plugins/pull/234)）。

> **联网边界**：local-only 的远控链路走回环，ZCode 更新检查仍可直连。本轮未验证完全离线、在线 relay、手机远控或 MCP 写工具。

> **验收范围**：发行包已在隔离数据根从离线包安装，版本与依赖检查通过；已安装的 common 对本机 `4.1.2.11125` 原包只读选档正确。未在日常宿主应用补丁。

> **使用说明**：升级 common 不会改写 ZCode。启用 local-only 时，先用 setup 生成命令，退出目标 Desktop 后再应用。

## [0.11.0] - 2026-11-25

为 Linux Source Server 提供同机连接，让 SSH 远程项目不经 Windows 桌面网关也能自动命名。

### 新增

**Linux Source Server 原生通道（#226、#228）**

- 命名插件可在远端读取模型目录、生成标题，并通过原 Host 写回对应会话。
- 只有显式使用 Source Server 的命名流程走新通道；本地 Windows 和其他业务插件的连接方式不变。

## [0.10.8] - 2026-11-23

local-only 新增 Windows x64 ZCode `4.0.0.10870` 适配，并在隔离宿主验证了无登录本地链路和网关重连。

### 新增

**Windows 4.0.0.10870 适配（[#222](https://github.com/ONEGAYI/ZCode-Plugins/pull/222)）**

- setup 按 exe 完整版本和原版 `app.asar` 摘要自动选档，九份旧档案保持可用。
- 真实副本通过补丁应用和逐字节还原；隔离宿主通过无登录冷启动、原 Host 附着、网关重连和 stdio 只读查询。
- 关闭 local-only 后，隔离副本不再接入回环网关。

### 其他改进

- 研究用官方源码锚点同步到 4.0.0。源码核查未发现需要修改现有插件接口的变化；桌面首轮可能先于 MCP 工具就绪（[#222](https://github.com/ONEGAYI/ZCode-Plugins/pull/222)）。

> **联网边界**：local-only 的远控链路走回环，ZCode 更新检查仍可直连。本轮未验证完全离线、在线 relay 或 MCP 写工具。

> **使用说明**：升级 common 不会改写 ZCode。启用 local-only 时，先用 setup 生成命令，退出目标 Desktop 后再应用。

## [0.10.7] - 2026-11-21

local-only 新增 Windows x64 ZCode `3.19.1.10833` 的补丁档案。setup 可识别该发行包并在本机生成补丁候选。

### 新增

**Windows 3.19.1.10833 适配（[#219](https://github.com/ONEGAYI/ZCode-Plugins/pull/219)）**

- 按 exe 完整版本与原版 `app.asar` 摘要自动选档，保留八份旧档案。
- 两次候选生成结果一致；在真实包副本上验证了应用与逐字节还原。

> **验证范围**：新版隔离宿主的无登录冷启动、网关重连、MCP 往返与在线 relay 尚未实测。

> **使用说明**：更新 common 不会改写 ZCode。需要启用 local-only 时，用 setup 生成命令，退出目标 Desktop 后再应用。

## [0.10.6] - 2026-11-19

local-only 新增 Windows x64 ZCode `3.19.0.10774` 适配。setup 可识别该发行包并在本机生成补丁候选。

### 新增

**Windows 3.19.0.10774 适配（[#215](https://github.com/ONEGAYI/ZCode-Plugins/pull/215)）**

- 按 exe 完整版本与原版 `app.asar` 摘要自动选档，保留七份旧档案。
- 隔离副本已验证无登录冷启动、网关重启后自动重连、只读 MCP 查询与副本还原。MCP 写操作与在线 relay 未验。

### 其他改进

- 研究用官方源码快照更新到 ZCode 3.18.2，并记录多工作区的 AGENTS 加载规则（[#214](https://github.com/ONEGAYI/ZCode-Plugins/pull/214)）。3.19 的适配依据是 Windows 发行包。

> **使用说明**：更新 common 不会改写 ZCode。需要启用 local-only 时，用 setup 生成命令，退出目标 Desktop 后再应用。

## [0.10.5] - 2026-11-12

local-only 新增 Windows ZCode `3.18.2.10443` 适配，setup 可按实际安装包自动选档。

### 新增

**Windows 3.18.2.10443 适配（[#212](https://github.com/ONEGAYI/ZCode-Plugins/pull/212)）**

- 按 exe 完整版本和原版 `app.asar` 摘要识别安装包，保留六份旧档案。
- 隔离宿主已验证无登录启动、MCP 创建和读回，以及网关重启后自动重连并续发。

### 其他改进

- 研究用源码锚点同步到公开的 ZCode 3.18.1；核对范围内的插件业务接口无需调整（[#211](https://github.com/ONEGAYI/ZCode-Plugins/pull/211)）。

> **使用说明**：更新 common 不会改写 ZCode。需要启用 local-only 时，用 setup 生成命令，退出目标 Desktop 后再应用。

## [0.10.4] - 2026-11-12

local-only 新增 Windows ZCode `3.18.1.10376` 适配，setup 可为这一发行包自动选档。

### 新增

**Windows 3.18.1.10376 适配（#206）**

- 按 exe 完整版本和原版 `app.asar` 摘要精确识别运行包，并在本机生成补丁候选。
- 保留五份旧档案，继续支持既有包的识别、应用和还原。

> **使用说明**：更新 common 不会改写 ZCode 安装包。需要启用时按 setup 生成命令，退出目标 Desktop 后再应用。

> **验证范围**：已在隔离宿主验证无登录启动、本地网关连接、MCP 创建和发信以及历史读回；已核对副本还原。网关重启恢复与在线 relay 未验。

## [0.10.3] - 2026-11-11

公共插件可以识别 ZCode 3.18 的原生工作树会话，让业务插件按正确的目录读文件和调用宿主。

### Bug 修复

**原生工作树会话的目录与协议（#204）**

- 区分原项目的宿主路由和工作树里的执行目录；不扩大原会话获准访问的文件范围。
- 同步 3.18 官方 V4 解码契约，识别「已创建 worktree」时间线标记及新版会话快照。

## [0.10.2] - 2026-11-11

新增 Windows 3.18.0.10300 运行包的 local-only 适配档案，安装与诊断按原版摘要自动路由新版本。

### 新增

**Windows 3.18.0.10300 适配档案（#202）**

- 新增原版运行包档案 `windows-3.18.0.10300-dea4826e`（独立修订号 1）：status / prepare / apply / restore 按本机 exe 版本与原版 asar 摘要自动识别并选择该档案，现场生成补丁候选。
- 本次适配以 v3.17.1 源码与 3.18.0 编译产物逐锚点核对语义：relay WS 覆盖等六处变量映射更新（`kx→I_`、`Ix→E_`、`Bt→Gt`、`rg→xg`、`Ne→Ge` 等）；开关载体与注入行为语义不变。
- relay URL 解析器的内部实现换文件，但覆盖非空即整体直用的语义一致；关闭开关时原覆盖值保留，开启时改写为回环网关 WS。
- 旧档案（3.16.2 / 3.16.3 / 3.17.1 / 3.17.2）字节不变，历史状态识别、同包升级与还原不受影响。

> **验证范围**：local-only 73 项、setup / release-build 65 项测试通过；真实包两次 prepare 候选字节一致，副本 apply → restore 恢复摘要与原包逐字节一致，发布目录 CLI 可独立路由新档案。新版无登录冷启动、官方远控不可达、网关重启恢复与 MCP 闭环等原生运行验收未执行，该档案状态为适配候选。

## [0.10.1] - 2026-11-05

修复已登记的本地项目没有出现在 Desktop 工作区列表时，网关拒绝创建会话的问题。

### Bug 修复

**项目会话创建（#197）**

- 收到显式项目 ID 时，网关可请原 Host 定位项目，不再要求目标项目主目录事先出现在工作区列表里。
- 有已建立的 Host 连接时，复用该连接查询项目目录。主目录与本机索引不一致时，在创建会话前报错。

> **升级注意**：更新 common 后，按其 setup 技能升级运行中的网关，再配合 app-mcp 0.11.6 使用。

## [0.10.0] - 2026-11-04

共享通知支持定位自动命名插件恢复的提示词文档。

### 新增

**提示词恢复通知（#192、#193）**

- 通知按钮在资源管理器中定位恢复后的提示词，方便查看同目录的备份。
- 恢复通知绕过普通故障冷却，仍遵守通知互斥和用户的免打扰设置。
- 自动命名插件在恢复前核对已登记的通知路径。通知资产未就绪时保留原稿，并提示运行 setup。

## [0.9.2] - 2026-11-02

新增 Windows 3.17.2.9661 运行包的 local-only 适配档案，安装与诊断按原版摘要自动路由新版本。

### 新增

**Windows 3.17.2.9661 适配档案（#187）**

- 新增原版运行包档案 `windows-3.17.2.9661-b11a6bc5`（独立修订号 1）：status / prepare / apply / restore 按本机 exe 版本与原版 asar 摘要自动识别并选择该档案，现场生成补丁候选。
- 本次适配以 v3.17.1 源码与 3.17.2 编译产物逐锚点核对语义：relay WS 覆盖等六处变量映射更新，manager、窗口函数与 P5/P6 锚点原样；开关载体与注入行为语义不变。
- 旧档案（3.16.2 / 3.16.3 / 3.17.1）字节不变，历史状态识别、同包升级与还原不受影响。

> **验证范围**：local-only 71 项、setup / release-build 65 项测试通过；真实包两次 prepare 候选字节一致，副本 apply → restore 恢复摘要与原包逐字节一致。新版无登录冷启动、官方远控不可达、网关重启恢复与 MCP 闭环等原生运行验收未执行，该档案状态为适配候选。

## [0.9.1] - 2026-10-30

修复手机远控重连时可能中断会话自动命名的问题。

### Bug 修复

**手机重连与本地调用共存（#176、#182）**

- 本地客户端使用共享桥期间，手机页面重新认证时保留 Desktop 侧终端归属，避免中断在途标题生成与改名调用。
- 无本地客户端时，手机页面换代仍由 Desktop 释放旧页面的终端资源；不自动重放可能已执行的业务调用。

> **验证范围**：网关回归覆盖模拟手机重连与终端资源释放；最终版本的真实手机重连尚未复测。

## [0.9.0] - 2026-10-30

共享通知新增免打扰，并修复手机远控与本地插件共用网关时的终端身份问题。

### 新增

**通知免打扰（#178）**

- 公共依赖和自动命名提醒提供 24 小时免打扰按钮，各插件分别保存状态。
- 到期后恢复通知，并继续遵守原有两小时冷却。

### Bug 修复

**手机远控与共享桥共存（#176、#177）**

- 内部握手与共享桥继承当前已配对手机的终端身份，避免建立本地调用时结束手机的终端归属。
- 身份失配、终端更换或 relay 错误后清除旧身份；虚拟配对与迟到消息不恢复旧身份。

> **验证范围**：Windows Desktop 3.17.1.9553 隔离副本、relay V2 与真实手机普通会话已验证命名成功；真实手机回退后继续输入的完整场景仍待验收。Toast 按钮尚未在真实 Windows 桌面验收。

## [0.8.1] - 2026-10-30

登记 Windows 3.17.1.9553 原版运行包的 local-only 适配档案：升级到该版本的 ZCode 仍可经统一补丁 CLI 自动路由识别，setup 现场生成候选。

### 新增

**3.17.1 发行包适配（#172）**

- 新增档案 `windows-3.17.1.9553-9a09f6ef`（修订号 1）：七处注入（P0-P6）逐锚点重建，原版 app.asar 摘要精确匹配路由；旧档案（3.16.2/3.16.3）字节与状态契约不变。
- 适配 3.16.x → 3.17.1 编译产物变化：注入注册处移至每会话连接 options、getToken 新增单飞包装，短路语义不变。
- 静态锚点核对、候选确定性与实际包副本 apply/restore 往返已验证；新版原生运行验收待隔离 lab 补做。

## [0.8.0] - 2026-10-25

为网关增加周期看护拉起与受限日志留存：网关非正常退出后自动恢复，运行日志按启动批次留存 7 天并自包含版本溯源。设计与决策见 [看护拉起与日志留存规格](docs/keepalive-log-retention-spec.md) 与 [ADR 0001](docs/adr/0001-keepalive-trigger-and-log-retention.md)。

### 新增

**看护拉起（keepalive pull-up）**

- 计划任务在登录触发之外新增每 30 分钟重复的时间触发器（`setup.ps1 -KeepaliveIntervalMin` 可配 5-1440，写入 config.json，重跑未传参时沿用已装值）。
- 幂等两层：任务 `MultipleInstances IgnoreNew` 之上，启动器拉起前探测 `/health`，健康即退出（fail-open，探测异常不阻断拉起）。
- 存量安装重跑 setup Install/Restart 时按触发器形状比对自动重注册（Status 新增 `keepalive_interval_min` 与 `keepalive_trigger_ok`）；健康网关上的 Install 同样自愈触发器形状与间隔（任务缺失或启动动作一致而不符时原地重注册，不打断运行实例，先改任务再写配置，回执间隔即任务实际间隔）；旧启动链动作切换仍只报告待升级、交给安全重载，该场景下显式改间隔被拒绝并引导以同参 Restart 应用（0.8 之前无间隔字段的旧配置视为无已装间隔，任何间隔写入均拒绝），不写入未生效配置。
- 触发器间隔识别按完整 ISO 8601 duration 换算总分钟：任务计划程序登记的 `PT1H`/`PT1H30M`/`P1D` 与等值分钟写法视为同一形状，不误报、不反复重注册。
- 候选失败回退路径同样保持双触发器形状。

**日志留存与自包含**

- 网关 stdout/stderr 改为 `DataDir/logs/gateway-<yyyyMMdd-HHmmss>.{out,error}.log` 按启动批次命名成对文件，拉起前清理 7 天窗口外批次并迁移删除旧根目录单文件日志。
- 网关启动横幅升级为自描述 JSON（启动时刻、模式、端口、协议版本、build id 与部署路径、插件版本、Node 版本、pid、config 路径），作为每个批次 out.log 的首行。
- `hook` 与 `toast-action` 两族 jsonl 事件日志按天滚动（`<族>-<yyyyMMdd>.log.jsonl`），每行内嵌插件版本字段（`v`），写入点自清理 7 天窗口外日文件并删除旧单文件；Toast 执行器部署文本经占位符注入版本。

### 已知限制

- 进程存活但不监听的僵尸场景不在自动看护范围，需手动 Restart；注销后任务不运行（Interactive 会话语义不变）。
- PS 5.1 不接受无限重复时长，看护触发器以 10 年近似无限；最坏自愈延迟等于看护间隔。

## [0.7.3] - 2026-10-23

修复空闲后重新连接 Host 的一条间歇性协议错误路径，并补齐网关与调用方可关联的安全诊断。

### Bug 修复

**空闲后重新附着（Windows 3.16.3 隔离宿主）（[#162](https://github.com/ONEGAYI/ZCode-Plugins/issues/162)）**

- 最后一个使用者及内部查询结束后释放旧 Host 桥，下次附着建立新身份。
- 消费退役桥迟到的 `terminal-owner-ended` 通知，避免它破坏新连接或泄露物理桥身份；在线客户端仍共用 Host 桥。
- 保留请求取消顺序和已提交操作结果可能未知的语义，不自动重试业务写入。

### 其他改进

**失败诊断（网关、公共客户端与业务调用方）（[#162](https://github.com/ONEGAYI/ZCode-Plugins/issues/162)）**

- 失败日志记录 UTC 时间、诊断 ID、阶段、帧序号、桥失效原因、关闭来源及实际运行版本和 buildId。
- 客户端保留健康检查、附着与 RPC 阶段；字段按白名单传递，不记录正文、凭据或会话标识。
- 诊断模块随网关部署闭包打包并纳入运行指纹。

> **验证范围**：3.16.3.8992 真实隔离副本及回环 relay 夹具已重复验证；已验证的修复构建在 relay/local-only 各 216 次调用中无失败，发布前另补手机导航失败路径的契约验证。官方在线 relay 与真实手机组合仍待验收，不把这条复现归因为所有同码故障，见[验证记录](../suian-zcode-app-mcp/docs/issue-162-idle-bridge-verification.md)。

## [0.7.2] - 2026-10-23

追加 Windows ZCode 3.16.3.8992 的 local-only 适配档案，沿用 setup 自动路由与现场补丁准备流程。

### 其他改进

- 按新版 exe 版本与原版 asar 摘要选择独立修订号 1 的注入规则，保留 3.16.2 档案。
- 发布包携带新档案，无须下载完整宿主或手选补丁；业务插件不联动升版。
- 新旧补丁 50 项测试及 2 项 setup 契约通过，实际包副本应用/还原摘要一致。

> **验收边界**：3.16.3 原生无登录冷启动、官方远控不可达、网关重连与 MCP 闭环仍待验收；本版提供适配候选，不代表新版完整兼容验收通过。

## [0.7.1] - 2026-10-23

补齐安装与升级路径的 local-only 补丁引导：已有 local-only 配置的机器升级后不再静默保留不可用状态。仅修订技能指引，无运行时代码变化，业务插件无需联动升版。

### 其他改进

- setup 升级流程（[#158](https://github.com/ONEGAYI/ZCode-Plugins/pull/158)）：已有 local-only 配置时补核补丁状态（`local_only_patch`）并向用户交付三选一决策（补丁迁移 / 完整还原保持 relay / 明确暂缓），补丁未应用不得汇报升级完成
- setup 升级流程：local-only 完成判据改为重开后 `desktop_ready` 与原 Host 探针通过，网关健康检查通过不等于 Desktop 已连上本地网关
- setup 首次安装：部署网关前确认连接模式，local-only 受支持包直接走补丁安装完整流程，不在 relay 装成后再改
- configuration：补全"原配置 local-only 且应用升级到 3.16"的双分支引导，受支持包走补丁迁移、不受支持包完整还原切 relay

## [0.7.0] - 2026-10-22

新增指定 Windows 3.16.2 运行包的 local-only 安装流程，并为后续版本适配建立自动路由。业务插件继续复用公共网关，无需联动升版。

### 新功能

**3.16.2 本地远控（Windows）（[#152](https://github.com/ONEGAYI/ZCode-Plugins/pull/152)）**

- setup 可选择 local-only：Agent 预检并准备外部命令，用户关闭 ZCode 后执行补丁，继续使用原快捷方式。
- 受支持包可在无 ZCode 登录态、官方远控不可达时冷启动，并在网关重启后恢复连接。
- 切回 relay 时保留补丁并关闭本地开关；完整还原命令恢复原包及本功能管理的 relay 配置。
- 提供隔离测试环境、操作指南和 MCP、Stop 命名、侧栏评论的开发验证记录。

**补丁自动路由（[#153](https://github.com/ONEGAYI/ZCode-Plugins/pull/153)）**

- 按平台、exe 版本和原版 asar 摘要选择随包适配档案；新增档案时保留旧档案和独立补丁修订号。
- 兼容历史候选与状态记录，支持同包补丁升级和还原。
- 应用前拒绝跨包候选、补丁降级及损坏记录；未知包明确报告不支持。

> **支持范围**：真实支持限定 Windows 3.16.2.8769 的既定发行包，不泛化为整个 3.16 系列。新版本需追加适配档案并单独验收；自动路由不等于自动适配未知版本。

> **升级安排**：补丁应用由用户保存工作、退出目标 ZCode 全部实例后在外部 PowerShell 执行。插件升级本身不会改写 Desktop，默认 relay 模式保留。

> **联网边界**：local-only 免除官方远控连接，模型服务与套餐查询仍需相应服务可达。日常安装与在线 relay 的实际用户验收独立于隔离开发验证。

<!-- 变更链接 -->
[0.12.4]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.12.29...plugins-2026.12.31
[0.12.3]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.12.15...plugins-2026.12.29
[0.12.2]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.12.10...plugins-2026.12.15
[0.12.1]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.12.09...plugins-2026.12.10
[0.12.0]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.12.04...plugins-2026.12.09
[0.11.2]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.12.01...plugins-2026.12.04
[0.11.1]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.11.25...plugins-2026.12.01
[0.11.0]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.11.23...plugins-2026.11.25
[0.10.8]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.11.21...plugins-2026.11.23
[0.10.7]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.11.19...plugins-2026.11.21
[0.10.6]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.11.12.2...plugins-2026.11.19
[0.10.5]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.11.12.1...plugins-2026.11.12.2
[0.10.4]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.11.11.1...plugins-2026.11.12
[0.10.3]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.11.11...plugins-2026.11.11.1
[0.10.1]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.11.04...plugins-2026.11.05
[0.10.0]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.11.02.1...plugins-2026.11.04
[0.9.2]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.10.30.2...plugins-2026.11.02.1
[0.9.1]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.10.30.1...plugins-2026.10.30.2
[0.9.0]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.10.30...plugins-2026.10.30.1
[0.8.1]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.10.25...plugins-2026.10.30
[0.8.0]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.10.23.3...plugins-2026.10.25
[0.7.3]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.10.23.1...plugins-2026.10.23.2
[0.7.2]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.10.23...plugins-2026.10.23.1
[0.7.1]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.10.22...plugins-2026.10.23
[0.7.0]: https://github.com/ONEGAYI/ZCode-Plugins/compare/plugins-2026.10.21...plugins-2026.10.22
