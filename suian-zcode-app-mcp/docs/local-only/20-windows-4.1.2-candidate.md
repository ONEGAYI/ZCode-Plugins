# Windows 4.1.2.11125 local-only 适配

2026-12-01 核对，开发基线 `edcf253`（dev）。新增档案 `windows-4.1.2.11125-c6e3d043`，独立补丁修订号 1。setup 按实际包身份自动选档，原十份档案保留。

## 包身份

- 来源：本机 Windows x64 安装的原版运行包。未发现补丁状态、原版备份或入口注入标记；入口文件摘要与 asar 头记录一致。
- exe FileVersion：`4.1.2.11125`；asar 内的 `package.json` 版本为 `4.1.2`，ESM 入口为 `out/main/index.js`。
- 原版 `app.asar`：388823375 字节，SHA-256 `c6e3d043469e62cb76045e8a896d2228d7997f026f1011c21ef81cff13108f4b`。Electron fuse wire 为 `101000011`，asar 完整性检查关闭，补丁不修改 exe。
- 候选 `app.asar`：388825791 字节，SHA-256 `bd7e52dcb0813e01790744c469472435596d84a897ffd18d0ec4fc3b86a3197e`。候选入口 1052952 字节（原 1050500 字节，七处注入合计新增 2452 字节）。

## 注入点核对

| 注入 | 本包入口中的语义 |
| --- | --- |
| P0、P1 文件导入与模式 | 新增的导入和开关标识无同名冲突。原版在 manager 构造和 `getEndpointUrls` 中均以 `pL` 作为 relay WS 覆盖值；解析器 `Fd`（`chunk-2UP6ZT6J.js` 中的 `U3`，导出名 `na`）直接采用非空覆盖。本地模式只接受回环地址，关闭时保留原覆盖。 |
| P2 登录 | manager 的 `getLogin` 仍经 `r8` / `o8` 获取登录上下文；本地模式只使用回环专用占位值。 |
| P3、P4 设备与 token | 两个回调仍位于每会话连接选项中。设备注册调用为 `Bd`，令牌请求为 `Od.token`，两者与请求执行器 `tn` 同在 `start` 方法的 try 块内声明；本地模式不执行这两个官方请求。 |
| P5 账号事件 | `notifyAuthStateChanged(h,b)` 方法入口未变。本地模式不因非 `signed-in` 通知撤销连接；关闭时保留原路径。 |
| P6 自动启动 | 以 `wh.current=qt;` 作为挂接后的语句边界，位于 `qt.startNotifications()` 前。窗口函数 `ze()` 排除已销毁和 CUA 指示窗，只在选中窗口空闲时调用 manager 启动。 |

相对 4.0.0 的压缩名位移如下，这些名字只属于本包的字节身份：

- relay WS 覆盖值 `mM` 变为 `pL`，URL 覆盖值 `fM` 变为 `mL`
- `getLogin` 内部调用 `_5` / `M5` 变为 `r8` / `o8`
- 设备注册 `yd` 变为 `Bd`，令牌客户端 `bd` 变为 `Od`；回调形参 `xt` 变为 `_t`，结果变量 `ni` 变为 `pi`
- 挂接容器 `jg` 变为 `wh`，manager `zt` 变为 `qt`，附件管理 `Ns` 变为 `qs`，窗口函数 `Ke` 变为 `ze`，relay 解析器 `vd` 变为 `Fd`
- P5 计数器 `T` 变为 `x`；方法入口与 `getToken` 形参 `Se` 未变

本包的上一包旧名在入口中仍是有效绑定：`mM` 是远控用量上报函数，`fM` 是远控 IPC 注册函数，`jg` 是无关的 null 变量。沿用旧名不会抛 ReferenceError，只会静默错绑，因此契约测试逐名拒绝旧名。各压缩名在注入点解析到的声明另以 TypeScript 5.9.3 解析器逐个确认：`pL`、`mL`、`r8`、`o8`、`wh`、`qt` 为模块顶层声明，`ze` 是 SourceFile 直接子节点的唯一 function 声明，`Bd`、`Od`、`tn` 解析到 `start` 方法的同一 var 语句，而不是别处 bridge 闭包里的同名局部变量。

## 验证结果

| 检查 | 结果 |
| --- | --- |
| 路由与发布目录 | 精确身份用例先因未登记而失败；登记后 local-only 相关 94 项、发布构建 8 项、setup 的 local-only 相关用例 6 项通过。公共包的独立发布目录含全部十一份档案，运行其 CLI 可只读识别新原包并返回正确 `profileId`。 |
| 真实候选 | 六处替换锚点均唯一命中；源码 CLI 两次与发布目录 CLI 一次共三次准备，所得 asar 逐字节相同，`candidate.json` 除准备时间外一致；完整候选入口通过 `node --check`，摘要与长度同元数据一致。入口外 31944 个打包文件字节不变，17 个 unpacked 条目的元数据不变。 |
| 真实包副本 | 发布目录 CLI 在副本上完成 `apply → status → 重复 apply → restore → status`。状态从 `original` 到 `patched` 再回到 `original`，重复应用未写入；还原后的 asar 与原包逐字节一致，exe 和 17 个 unpacked 文件不变，无补丁状态或备份残留。日常安装目录全程只读，结束时状态仍为 `original`。 |

## 隔离原生验收

2026-12-01，在 Windows x64 `4.1.2.11125` 补丁副本上运行同一候选包、本工作树构建的 common 与 app-mcp 发布目录。**无登录的本地链路、网关断线恢复、stdio 只读工具和模式关闭对照均通过。**

| 检查 | 结果 |
| --- | --- |
| 无登录冷启动 | 全新数据根，未登录、未操作界面；启用 CDP 只用于确认主窗口存在。副本启动后约 4.4 秒网关看到连接，约 4.6 秒就绪并配对；宿主日志 `authenticating` 到 `paired` 相隔 2 毫秒。90 秒内 413 次健康采样中 `upstream_connected` 始终为 `false`，CDP 自约 6 秒起持续可见 1 个主窗口页面。`probeHost` 附着到原 Host 已打开的隔离工作区，宿主日志对应记录 `attaching workspace bridge` 与 `workspace bridge active`。 |
| 网关重启 | 保持同一 Desktop 进程。结束后网关约 0.3 秒宿主进入 `connecting`，约 1.2 秒再次 `paired`；此后 45 秒 207 次采样均已就绪、未连接上游，主进程到网关的 TCP 连接为新建。再次执行 `probeHost` 成功。 |
| stdio MCP 只读 | 以隔离环境和安装记录独立启动 app-mcp 实际发布入口，经安装记录加载 common `0.11.0`；`tools/list` 返回 20 个工具；`list_sessions` 从该宿主的索引库读回隔离工作区的空列表；MCP 进程 stderr 零输出。 |
| 关闭模式 | 移走标志，以同一补丁副本重启，CDP 自约 6 秒起持续可见 1 个主窗口页面。约 77 秒内 344 次健康采样均未连接、未就绪、未配对；宿主日志本轮没有任何远控记录；TCP 快照无副本到 lab 网关的连接。 |
| 收尾 | 结束两轮副本进程树（各 10 个进程），`teardown --purge` 清理副本与运行数据，停止 lab 网关，17331 已释放。副本改写的 5 个协议与右键菜单值按事前快照写回，筛选快照内的事前匹配项恢复后逐项一致；当时未取全量快照，事后用全量快照按本轮副本目录片段搜索为 0，因无事前全量基线，不据此宣称注册表完全恢复（做法见 K33）。日常 asar 摘要与修改时间不变，状态仍为 `original`，日常网关 17329 持续监听，日常主目录顶层文件修改时间无变化。 |

**网络边界**：副本进程树的外部连接只出现在 Chromium 网络服务子进程，目标是 TUN 代理的虚拟网段 `198.18.0.83:443`，开启与关闭模式都存在。宿主日志显示更新器 `proxy mode=direct` 并发起更新检查，时间线与这些连接吻合，未逐包确证其用途；主进程自身只有到 lab 网关的回环连接。远控连接走回环、网关未连接上游，这是无登录本地链路的证据，不代表整个应用可以完全离线。

**其它观察**：宿主错误日志在两种模式下各有两条 `[BroadcastHub]` 与 `[task-realtime]` 的消息判别器警告，不涉及远控；未与原版对照，不归因于补丁。事前快照另见两个 CLSID 的 `LocalServer32` 指向早已不存在的旧 lab 副本路径，属此前验证的残留，本轮未修改。

## 发布安装验收

2026-12-01，随 common `0.11.1` 与 app-mcp `0.12.0` 的发行（标签 `plugins-2026.12.01`）执行。资产取自公开预发布地址的匿名下载，插件 ZIP 与离线安装包的 SHA-256 都与发布记录一致。验收在隔离数据根进行，没有替换用户安装缓存，真实的安装清单在验收前后逐字节相同。

- 隔离与安装：用本机 ZCode `4.1.2.11125` 的随包 CLI（zcode `0.18.3`），从 Windows x64 离线包安装四个插件，包内便携 Node.js `24.22.3` 与 sqlite3 `3.54.1` 可用。隔离只靠子进程环境变量（`HOME`、`USERPROFILE`、`APPDATA`、`ZCODE_DATA_BASE_DIR`、`ZCODE_STORAGE_DIR`），CLI 的插件状态实际落在 `ZCODE_STORAGE_DIR` 下；安装前先只读确认 CLI 在隔离根下看不到任何已安装的业务插件。
- 版本与依赖：common `0.11.1`、title `0.5.0`、app-mcp `0.12.0`、side-editor `0.4.1` 全部启用、无诊断，安装路径与数据路径都在隔离根下；用已安装 common 的 `depcheck-hook.mjs --scan-only` 核对通过。
- local-only 选档：用已安装 common 的 `local-only/patch.mjs status --target <日常安装目录>` 只读核对本机 `4.1.2.11125` 原包，返回 `profileId` 为 `windows-4.1.2.11125-c6e3d043`、`supported: true`、`patchState: original`，发行目录含该档案文件。
- 会话 MCP：按宿主的方式注入 `ZCODE_PLUGIN_ROOT` 与 `ZCODE_PLUGIN_DATA`，经安装记录加载已安装的 common，启动已安装 app-mcp `0.12.0` 的发行入口。stdio 握手返回 `0.12.0`，`tools/list` 返回 19 个工具，比上节隔离宿主实测少一个 `list_projects`：隔离根没有桌面端任务索引库，projects 能力探测按旧宿主降级，`list_sessions` 也只覆盖到错误回执。
- GitLab MR 状态：发行入口含 `gitlabHosts` 的配置读取与两类不支持链接的回执代码。隔离环境没有 `glab` 登录态和 GitLab 实例，状态查询本身未在真实宿主验证。
- 边界：这是随包 CLI 与 stdio 的无头验收，不是桌面窗口里的会话；未把补丁应用到日常宿主，也未在 Desktop 工件面板里查看 MR 状态。

## 未执行项

- 未执行 MCP 写工具端到端、在线官方 relay、手机远控和日常安装应用。
- 未把补丁应用到日常宿主；发行与安装验收见上节。

探针输出、退出码及保留的发布目录位于忽略目录 `.scratch/lo-4.1.2/`，宿主日志与 lab 报告留档于其下 `native/lab-evidence/`，发布验收的报告在同一忽略目录的 `native/release-accept/`。原包和候选字节不入库。
