# Windows 4.2.3.14219 local-only 适配

2026-12-29 核对，开发基线 `2f069de`（dev）。新增档案 `windows-4.2.3.14219-b83a5db5`，独立补丁修订号 1。setup 按实际包身份自动选档，原十三份档案保留。隔离原生验收见下文：无登录冷启动、网关重启恢复、stdio 只读工具与关闭模式对照均通过。同一变更另更正了补丁 CLI 在跨版本残留时的拒绝文案。

本次没有用上游源码解释语义，注入点全部依据发行包编译产物逐处核对。

## 包身份

- 来源：本机 Windows x64 安装的原版运行包（PE 机器类型 `0x8664`）。未发现补丁状态、原版备份或入口注入标记；入口文件摘要与 asar 头记录一致。
- exe FileVersion：`4.2.3.14219`；asar 内的 `package.json` 版本为 `4.2.3`，ESM 入口为 `out/main/index.js`。
- 原版 `app.asar`：389226232 字节，SHA-256 `b83a5db503fbb398f15e8aa01784c5a2dadbef0c7cce8afcacae1415f9165c8f`。Electron fuse wire 为 `101000011`，asar 完整性检查关闭，补丁不修改 exe。
- 原版入口：1091120 字节，SHA-256 `bfc0be05f3ab1e9a52585741467c34bcd25220c9b0c5003fa11350a8caa88742`。
- 候选 `app.asar`：389228634 字节，SHA-256 `32b76fece57a8fc2ed3393a2fb7d7b1779642048e8913a52218ab8a4d565f777`。候选入口 1093582 字节（原 1091120 字节，七处注入合计新增 2462 字节），SHA-256 `4c7bbbd16cc950399ca95c25e255579668c6436867ad24cebde3d92759a5bd88`。候选比原包净增 2402 字节：入口多 2462 字节，重新序列化的头 JSON 少 60 字节。

## 注入点核对

| 注入 | 本包入口中的语义 |
| --- | --- |
| P0、P1 文件导入与模式 | 新增的导入和开关标识无同名冲突。原版在 manager 构造和 `getEndpointUrls` 中均以 `cN` 作为 relay WS 覆盖值；解析器 `wu`（`chunk-LNYW5JZB.js` 中的 `hV`，导出名 `S`，即 `resolveWebRemoteControlRelayWsUrl`）对非空覆盖值 trim 后直接返回，空值才以 endpointOrigin 构造 `/api/v1/remote/ws2`。本地模式只接受回环地址，关闭时保留原覆盖。`cN` 所在的模块顶层 `var` 语句之后紧随函数声明 `BN`（`extractOpenWorkspacePathFromDeepLinkUrl`），注入体落在语句结束与该声明之间。 |
| P2 登录 | manager 的 `getLogin` 仍经 `DX` / `NX` 获取登录上下文；本地模式只使用回环专用占位值。 |
| P3 设备标识 | 本包回调体由逗号表达式改为块语句，并在注册前新增 `relay-unavailable` 检查：`registrationPending` 为真且带授权对象（`start` 的第三个参数 `L`）或已 terminal 配对（`gu`）时拒绝重新注册。这是官方 relay 的规则。本地模式在块首返回常量 device_sid，跳过该检查与 HTTP 设备注册（`resolveRegistration`）；关闭时保留检查与原注册路径。块语句不是表达式，旧包的“条件?:”拼法在这里无法解析，短路改为在块首插入 `if` 语句。 |
| P4 token | 回调仍位于每会话连接选项中。令牌请求为 `a0.token`，经 `createWebRemoteControlV2Http` 走 HTTP，与设备注册 `c0`、请求执行器 `Ta` 同在 `start` 方法块内声明；本地模式不执行这两个官方请求，内部单飞包装 `m` 短路后不执行。 |
| P5 账号事件 | `notifyAuthStateChanged(h,b)` 方法入口未变。本地模式不因非 `signed-in` 通知撤销连接；关闭时保留原路径。 |
| P6 自动启动 | 以 `bw.current=tr;` 作为挂接后的语句边界，位于 `tr.startNotifications()` 前。窗口函数 `Ze()`（`getApplicationWindowsExcludingCuaIndicator`）排除已销毁和 CUA 指示窗，只在选中窗口空闲时调用 manager 启动。 |

相对 4.2.1 的压缩名位移如下，这些名字只属于本包的字节身份：

- relay WS 覆盖值 `IL` 变为 `cN`，URL 覆盖值 `PL` 变为 `lN`
- P1 锚点之后紧随的函数声明 `YL` 变为 `BN`
- `getLogin` 内部调用 `t8` / `r8` 变为 `DX` / `NX`
- 回调形参 `Se` / `Lt` 变为 `xe` / `Ht`
- 挂接容器 `xh` 变为 `bw`
- manager `jt` 变为 `tr`，附件管理 `Qs` 变为 `ba`，窗口函数 `Ge` 变为 `Ze`
- relay 解析器的来源由 `chunk-366W2CJW.js` 的 `aY` 变为 `chunk-LNYW5JZB.js` 的 `hV`
- 设备注册 `$d` 变为 `c0`，令牌客户端 `Hd` 变为 `a0`，请求执行器 `sn` 变为 `Ta`，信号 `de` 变为 `fe`，当前会话 `be` 变为 `Le`，结果变量 `Ze` 变为 `Cn`
- P5 计数器 `x` 变为 `T`
- 未变：P5 方法签名 `notifyAuthStateChanged(h,b)`、P4 中的单飞包装 `m` 与日志文案

本包的上一包旧名在入口中仍是有效绑定：`IL` 是面板窗口工厂，`PL` 是平台子进程轮询，`xh` 是数值常量 120，`jt` 是 CDP send，`Ge` 是 chunk 导入别名。沿用旧名不会抛 ReferenceError，只会静默错绑，因此契约测试逐名拒绝。

各压缩名在注入点解析到的声明另以 Node 24.20.0 内置的 acorn 8.18.0 解析器对原版和注入后的完整入口逐个确认：`cN`、`lN`、`tr`、`bw`、`ba`、`DX`、`NX` 为模块顶层 `var` 声明，`Ze` 是模块顶层唯一的 function 声明，`wu` 与 `Me` 是从 `chunk-LNYW5JZB.js` 导入的别名；`Ta`、`a0`、`c0`、`fe`、`Cn`、`Le`、`gu` 解析到 `start` 方法块内的同一组 `let` 声明，`L` 与 `h` 是 `start` 方法的形参，而不是别处 bridge 闭包里的同名局部变量。P1 锚点末尾的 `;` 与所在 `var` 语句的结尾重合，注入的四条语句（两条 `var`、一条 `if`、一条 `var`）都位于模块顶层，其后紧随函数声明 `BN`；P6 锚点末尾的 `;` 与顶层表达式语句 `bw.current=tr;` 的结尾重合，其后是注入的 `electron` import 与 `if` 语句。注入语句没有落入声明或表达式的中间。注入后模块顶层绑定由 3213 增至 3219，新增的恰是 `__LO_MODE`、`__LO_WS`、`__LO_TOKEN`、`__loExists`、`__loRead`、`__loApp` 六个，它们在原包入口中均未出现。

本包 manager 的 `start(h,b,L)` 以窗口 id、选项和授权对象为参数，方法自身只清理令牌并断言 featureGate，不要求先授权；IPC 处理器仍经 `authorizeStart`、`startAuthorized` 调用 `start`，一次性授权令牌在 `startAuthorized` 内消费。P6 与既有档案一样直接调用 `start`，未改调用方式；原生运行中自动启动完成了配对，见下文。

## 验证结果

| 检查 | 结果 |
| --- | --- |
| 路由与发布目录 | 精确身份用例先因未登记而失败（`exe 版本不符或平台未适配：win32 / 4.2.3.14219`，档案模块缺失），登记后转绿；local-only 相关 154 项（含本次新增 5 项与拒绝文案更正的 1 项）、发布构建 8 项、setup 的 local-only 相关用例 5 项通过。公共包的独立发布目录含全部十四份档案，运行其 CLI 可只读识别日常安装的原包并返回正确 `profileId`，状态为 `original`，`staleState` 为 `null`。 |
| 真实候选 | 六处替换锚点在 1091120 字节的真实入口中均唯一命中；源码 CLI 一次与发布目录 CLI 两次共三次准备，所得 asar 逐字节相同，`candidate.json` 除准备时间外一致；完整候选入口通过 `node --check`，摘要与长度同元数据一致。候选与原版逐条目比对实际字节：31960 个条目路径顺序一致，入口外 31942 个打包文件字节不变，17 个 unpacked 条目的元数据不变。 |
| 真实包副本 | 发布目录 CLI 在完整安装目录的副本上完成 `status → apply → status → 重复 apply → restore → status`。状态从 `original` 到 `patched` 再回到 `original`，重复应用未写入；还原后的 asar 与原包逐字节一致，副本前后 3581 个文件的大小与摘要全部相同，无补丁状态或备份残留。日常安装目录全程只读，结束时 asar 与 exe 的大小、修改时间不变，状态仍为 `original`。 |
| 跨版本残留 | 在还原后的副本上放置一条 4.2.1.11467 的补丁状态记录（无备份）模拟升级遗留：`status` 选中本包档案、状态 `original`，单列 `staleState`（`stale_state`，记录版本 4.2.1.11467，`cleanupAvailable: true`）；`prepare` 以 `digest_mismatch` 拒绝并提示先 forget，未生成候选；`forget` 默认预演只列出该状态文件且文件仍在，加 `--yes` 后删除；此后 `status` 的 `staleState` 为 `null`，再次 `forget` 返回 `no_stale_state`。 |

## 拒绝文案更正

跨版本残留（旧包已打补丁后升级换入新包原版）时，`prepare`、`apply`、`restore` 原先把 `selectProfile` 的“app.asar SHA-256 不符：未登记该原包摘要”拼在原因前面。记录里的旧包原版摘要其实早已登记，选档失败是因为记录属于另一个安装包，原文案会把用户引向“等待适配”而不是清理。可清理的残留现在改为“补丁状态记录属于另一个安装包（记录 X），当前安装的 Y 是已登记原版，与记录不符；先执行 forget 清理（默认预演，加 --yes 删除），再重新操作”。退出码分类（`digest_mismatch`）、`staleState` 字段、`apply` 自身的前缀与不可清理分支的文案都不变；setup 的 local-only 预检只消费 `staleState` 字段，不受影响。`local-only-stale-state.test.mjs` 新增 1 项契约，先红后绿。

## 隔离原生验收

2026-12-29，在 Windows x64 `4.2.3.14219` 补丁副本上运行同一候选包、本工作树构建的 common 与 app-mcp 发布目录。**无登录的本地链路、网关断线恢复、stdio 只读工具和模式关闭对照均通过。**

lab 以本工作树 `local-only/lab.mjs` 搭建，显式传入已核实的 4.2.3 包身份：setup 身份匹配，打补丁前 `check` 21 项全过；补丁由发布目录 CLI 应用，副本 asar 为候选摘要 `32b76fec…`。网关为发布目录的 `gateway.mjs`（common `0.12.2`），lab 独立配置 local-only、V2、端口 17331。

| 检查 | 结果 |
| --- | --- |
| 无登录冷启动 | 全新数据根，未登录、未操作界面，启用 CDP 只用于确认主窗口存在。副本进程 14:18:13.998 启动，宿主日志 14:18:16.349、.356、.359 依次记录 `connecting`、`authenticating`、`paired`（首尾相隔 10 毫秒），自进程启动至配对约 2.36 秒。健康采样 117.9 秒内 379 次全部可达，连接、就绪、配对在采样开始后 7.48 秒同时成立（采样器比启动早约 3 秒），其后 356 次保持稳态、没有状态回落；`upstream_connected` 与 `upstream_paired` 始终为 `false`。CDP 自启动后 20 秒、60 秒与 110 秒各见 1 个主窗口页面与 4 个 worker。宿主日志的远控记录只有这三个设备状态，取令牌、设备注册与 `/api/v1/remote` 的记录为 0 条。稳态 45 秒按秒采样中，主进程到 lab 网关每个采样秒都是同一条 ESTABLISHED 连接，本地端口未变。 |
| 网关重启 | 保持同一 Desktop 进程，执行两次，均经网关带鉴权的空闲结束指令退出后以同一配置重启。第一次：结束指令 14:22:45.483，新网关 0.23 秒后开始监听，宿主日志在指令后 26 毫秒记录 `connecting`、再过 380 毫秒 `paired`；健康序列只有一个 527 毫秒的中断段（1 次不可达、1 次可达未连接），其后 267 次采样（约 67 秒）稳态。第二次：结束指令 14:24:51.442，新网关 0.47 秒后开始监听，宿主日志在指令后 24 毫秒记录 `connecting`，首次连接撞上网关尚未就绪留下 1 条 `V2 socket error`，1.43 秒后 `paired`；健康序列一个 1267 毫秒的中断段（2 次不可达、3 次可达未连接），其后 208 次采样（约 52 秒）稳态。第二次同步的 TCP 采样显示主进程到网关的连接本地端口由 54486 变为 50739，为新建连接。两次 `upstream_*` 均始终为 `false`。 |
| probeHost | 重启恢复后经发布目录的 `dist/client.mjs` 对隔离工作区执行两次，40 毫秒与 45 毫秒，`hostReachable`、`workspaceFound`、`sessionFound` 均为 `true`，`paired: true`，`upstreamPaired: false`；宿主日志对应两组 `attaching workspace bridge` 与 `workspace bridge active`。 |
| stdio MCP 只读 | 在 lab 内独立的插件数据根（与副本宿主使用的 storage 分开）建立安装记录，以只含系统级变量与 lab 隔离值的环境（24 个键）独立启动 app-mcp `0.13.0` 发布入口，经安装记录加载 common `0.12.2` 发布目录；`install.mjs --native-plugin` 的运行前提检查通过，退出码 0。`tools/list` 返回 20 个工具；`list_sessions` 与 `list_projects` 从该宿主的任务索引读回空列表；不带发起会话标识的 `get_artifacts` 返回 `caller_unknown`，属于既有的身份校验。MCP 进程 stderr 零输出，stdin 关闭后自行退出。 |
| 关闭模式 | teardown 后 home 连同标志文件一起删除，以同一补丁副本重启。85 秒健康采样窗内 273 次采样全部可达但没有一次连接、就绪或配对，没有状态变化；宿主日志本轮没有任何远控记录；80 秒 TCP 采样窗内主进程到 lab 网关的连接为 0 次。主窗口自启动后约 20 秒起持续可见，应用自身的更新检查照常完成。 |
| 收尾 | 三轮副本进程树（各 10 个进程）由 teardown 结束，`teardown --purge` 清理副本与运行数据，手工删除不在清理列表内的补丁候选并移除 lab 目录，停止 lab 网关，17331 与调试端口已无监听。副本改写的 5 个值（`zcode:` 协议命令 1 个、右键菜单命令 2 个、图标 2 个）先无名单预览（零写入），再按双向包含名单写回 5 项，无跳过、无名单外改动；写回后的第三次全量快照与事前快照比对为零差异（两次快照各含 3147 个值、301 个键，均完整）。日常 asar 与 exe 的大小、修改时间不变，asar 摘要不变，状态仍为 `original`，日常网关 17329 保持 relay 模式且上游已连接；日常主目录的 `tools`、`skills` 与 title 目录在验收窗口内没有写入。 |

**网络边界**：远控连接走回环、网关未连接上游，这是无登录本地链路的证据，不代表应用不访问官方域名。按秒采样 TCP 并按进程类型归属：贯穿采样窗的到 `28.0.1.168:443` 的连接来自 Chromium 网络服务子进程（`--type=utility` 的 NetworkService）；主进程自身在稳态 45 秒窗内有两段 3 至 4 秒的 443 短连接（`28.0.1.168`、`59.110.96.221`），关闭模式下另有 NodeService 子进程到 `28.0.1.169:443` 的连接与主进程到 `8.130.222.211:443` 的 6 秒连接。`28.0.0.x` 本地地址与 `28.0.1.x` 目标是本机 TUN 的 fake-ip 段。两种模式各采样一次，未与原版对照，不把连接目标上的差别归因于开关或补丁。

**其它观察**：开启模式的宿主告警只有第 2 次网关重启时的 1 条 `V2 socket error`，它出现在网关重新监听之前，随后重试即配对。冷启动窗口的 TCP 采样器因路径写法（正斜杠）没有匹配到副本进程，启动初期的 TCP 时序没有采到，以稳态 45 秒采样与 lab report 补充；第一次重启没有同步采 TCP。这两项是本轮探针脚本的缺陷，不是宿主行为。

## 未执行项

- 未执行 MCP 写工具端到端、在线官方 relay、手机远控和日常安装应用。
- 未在新包上做负向构造的原生验证（非回环 relay 覆盖与带 userinfo 的网关地址被拒），只有契约测试覆盖 URL 回环校验。
- 冷启动初期的 TCP 时序未采到，第一次网关重启未采 TCP。
- Electron 与 Chromium 的精确版本未提取。
- 跨版本残留的其余情形（备份不符、新包未登记、同版本被改写、同版本重装、孤儿备份）与原版备份读不了的情形，只有 `local-only-stale-state.test.mjs`、`local-only-unreadable-backup.test.mjs` 的合成包契约覆盖，未在真实副本上实测。

探针输出、退出码、每步 CLI 输出、健康与 TCP 采样序列、宿主日志、注册表三次快照与差异、副本前后清单和保留的发布目录位于忽略目录 `.scratch/local-patch-4.2.3/`，隔离原生验收的文件在其下 `native/`。原包和候选字节不入库。
