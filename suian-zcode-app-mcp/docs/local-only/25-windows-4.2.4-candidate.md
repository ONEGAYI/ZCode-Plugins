# Windows 4.2.4.14551：local-only 适配与 relay 配对修复

2026-12-31 · 基线 `origin/dev@b8b6cc0` · 独立分支 `fix/268-relay-terminal-policy` · Node.js 24.20.0，Windows x64。

[第 268 号议题](https://github.com/ONEGAYI/ZCode-Plugins/issues/268) 报告的是 **relay 模式**。修复入口为 [公共网关](../../../suian-zcode-common/gateway.mjs)，不要求用户安装 local-only 补丁。另交付 [local-only 档案](../../../suian-zcode-common/local-only/profiles/windows-4.2.4.14551.mjs)，只供主动选择本机回环的用户使用。

## relay：同一个 Desktop，切换协商结果即可复现

从 Windows 4.2.4.14551 和 4.2.3.14219 的运行包分别提取设备传输类、消息解析和序列化依赖。用回环 WebSocket 中继、合成授权回调和模拟 Host 工作区接真实网关、`connectHost`。传输类与解析规则来自原包，错误回调按管理器的处理方式调用 `dispose`；没有运行完整在线桌面或连接生产中继。报告者使用的 common 0.12.2 与基线 0.12.3 的网关和 broker 源码相同。

| 对照 | 改前 | 最终组装目录 |
| --- | --- | --- |
| 4.2.4，shared，等待手机，本地接入 | 4/4 失败，17、6、5、5 ms | 4/4 附着成功 |
| 4.2.4，不协商终端策略，同一接入 | 成功 | 成功 |
| 4.2.3，等待手机 | 协商 shared 时失败，不协商成功 | 两组均成功 |
| 4.2.4，已配对手机，本地接入 | 内部 bootstrap 无标识，测试窗口超时 | 附着成功 |
| 4.2.4，模拟手机带标识发起握手与建桥 | 首次握手成功，代发的第二次握手被忽略，未建桥 | 两次握手及建桥成功，返回初始化帧 |
| 已协商，模拟手机数据缺少终端标识 | Desktop 不处理 | 网关在进入 broker 前拒绝 |

- **断开原因**：`auth_ack` 协商 `terminal_policy=shared` 后，`matched` 需要有效的 `terminal_sid`。旧网关在等待手机时复用空标识，设备端 `confirmPairing` 返回 invalid，触发不可重试的 `relay-unavailable`。网关侧记录 `gateway_connection_closed`、来源 Desktop、1005、一个本地客户端和一个在途请求；客户端表现为 `gateway_rpc_failed`、阶段 attach。管理器在这条路径以 `v2-auth-failed` 结束运行时。恢复时要先激活修复版网关，再重新开启已停止的远控。
- **路由**：本地独用时只在回环侧分配传输标识，配对与数据保持一致；外侧只用真实终端标识。共享桥有人使用时不随手机换端而重建。错端消息在分流前丢弃；跨端请求号以配对代次区分，迟到的应答不能转给下一部手机。传输标识不替代页面归属 `terminalClientSessionId`。机器人专用策略或机器人配对不借给本地 RPC。
- **待实测**：报告未给出线上握手字段。以上是可复现路径，不能据此断言服务端何时启用了协商，也未证明报告中的首次扫码超时与第二次握手超时同因。线上验收应分别检查手机独立扫码、本地独立附着、同时使用与换端；不重放已发出的写操作。

## local-only：准确选档与补丁往返

安装器取自本机更新缓存，签名有效。解包副本与升级后的日常安装均命中 `windows-4.2.4.14551-5fb193e3`，档案修订 1，入口 `out/main/index.js`，状态格式 2。日常安装只执行 status，原版、无旧状态。副本的 Electron fuse 线值为 `101000011`，asar 完整性校验为 DISABLE，未修改 exe。

| 文件 | 字节数 | SHA-256 |
| --- | ---: | --- |
| 原版 app.asar | 389242898 | `5fb193e313783182c77cf826fd2a01915ae8f1db72b83a6c68f74fb3cc30fd6d` |
| 候选 app.asar | 389245300 | `eb981586597d88c04df1b2e8af521c5402c48fd79e6449e1de4053fc2766fdf1` |

[统一注册表](../../../suian-zcode-common/local-only/profiles.mjs) 追加第 15 份档案，旧档案保持不变。源码和发布目录分别 prepare，候选摘要一致。P0 在首部引入文件读取函数；其余六个锚点各命中一次。下列偏移沿用 prepare 记录，指每步替换前的 JS 字符位置，包含先前注入的偏移。

| 点位 | 偏移 | 本包绑定与行为 |
| --- | ---: | --- |
| P1 | 1055924 | `cN/lN` 声明后、`BN` 前；构造器及端点回调均用 `wu` 读取 `cN`，开启时校验回环地址 |
| P2 | 1058669 | `getLogin` 的 `UX/WX` 回调，开启时使用本机占位值 |
| P3 | 600177 | `resolveDeviceSid` 新增 `Tw.list` 重验；关闭时保留设备仍在、`device-removed` 拒绝、`l0` 注册和 `Ue.deviceSid` 回写 |
| P4 | 599976 | `vn` 与 `Tw.token` 所在回调；开启时仅生成回环占位值 |
| P5 | 602729 | `notifyAuthStateChanged(h,b)`，本地连接不因登出撤销 |
| P6 | 1061484 | `ww.current=rr;` 后、`rr.startNotifications()` 前；`Xe()` 排除销毁窗与 CUA 指示窗，再检查并启动空闲管理器 |

候选入口 `node --check` 通过。对隔离副本执行 apply → status（patched，备份匹配）→ 原生验收 → restore → status（original）。31,960 个条目顺序一致，31,942 个其余打包文件逐字节一致，17 个 unpacked 条目的元数据一致；只有主入口内容改变。还原后原包摘要一致，状态和备份已清理。

## 原生副本与回归

- 独立数据根、工作区、专用 local-only 网关，启动前 lab 检查 21 项通过。无登录冷启动 2,597 ms 就绪，重启网关两次分别在 2,268 和 4,239 ms 后就绪（含 350 ms 停机），三次 `probeHost` 均成功。关闭标志并以同一补丁副本启动，主进程存活，约 21 秒内 60 个样本均未接入。网关无上游；应用进程在两次抽样中分别有 5 和 4 条外部连接，未验证应用完全离线。
- app-mcp 0.13.0 从隔离安装记录加载 common。stdio 初始化及工具列表成功（20 项），`list_sessions`、`list_projects` 成功。无调用会话的 `get_artifacts` 返回 `caller_unknown`。临时驱动把所有 isError 都算失败，原生汇总退出码为 1；对照[身份契约](../../tests/artifacts.test.mjs#L269)按工具逐项核验原始响应通过，MCP 进程退出码为 0。未执行真实会话写入。
- 副本退出后只恢复经确认的 5 个注册值：目录和盘符的右键命令与图标、协议打开命令。限定子树重新全量快照，值和键均无差异，无采集错误。
- [档案与生命周期测试](../../../suian-zcode-common/tests/local-only-4.2.4.test.mjs)等 93 项、Windows setup 相关 13 项、[网关与发布目录测试](../../../suian-zcode-common/tests/gateway-rpc.test.mjs)等 125 项通过。未跑发布全量。原生验收后仅调整了协商模式下请求编号与在用桥标签的保留，未改动补丁档案；最终组装目录另跑两版传输类对照和只读选档。
- 工作树本地日志在 `.scratch/268/logs/`：`baseline.log`、`pkg-transport.log`、`patch-green.log`、`setup.log`、`final-gateway.log`、`native.log`、`stdio-contract.log`、`compare-asar.log`、`restore.log`、`final-diff.log`。运行包和注册表快照不入库。
