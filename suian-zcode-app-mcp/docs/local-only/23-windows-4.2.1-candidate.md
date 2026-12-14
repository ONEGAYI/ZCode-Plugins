# Windows 4.2.1.11467 local-only 适配

2026-12-14 核对，开发基线 `2580072`（dev）。新增档案 `windows-4.2.1.11467-38617e26`，独立补丁修订号 1。setup 按实际包身份自动选档，原十二份档案保留。**本记录只到适配候选**：没有在打补丁的新包上做隔离原生运行验收，见文末未执行项。

上游公开源码最新是 4.2.0 的同步提交，没有 4.2.1 对应的源码提交。本次没有用上游源码解释语义，注入点全部依据发行包编译产物逐处核对。

## 包身份

- 来源：本机 Windows x64 安装的原版运行包（PE 机器类型 `0x8664`）。未发现补丁状态、原版备份或入口注入标记；入口文件摘要与 asar 头记录一致。
- exe FileVersion：`4.2.1.11467`；asar 内的 `package.json` 版本为 `4.2.1`，ESM 入口为 `out/main/index.js`。
- 原版 `app.asar`：389107495 字节，SHA-256 `38617e26ec69dc92c448d32209fc02cd29e09718b173f9aabf09885059335aa4`。Electron fuse wire 为 `101000011`，asar 完整性检查关闭，补丁不修改 exe。
- 原版入口：1054553 字节，SHA-256 `371694b0cbe8b31c11da8227d8f8dee0d601293b8fb972a266b319c90a1afa9a`。
- 候选 `app.asar`：389109911 字节，SHA-256 `0c30a22be99b6f0fcc44cd1542054bab0da577c7aab7a1924720892401814040`。候选入口 1057005 字节（原 1054553 字节，七处注入合计新增 2452 字节），SHA-256 `54e721ed83eab689c4b62ea28d6debac6c7c935f4b6325b65dc9f1f6698ff94b`。候选比原包净增 2416 字节：入口多 2452 字节，重新序列化的头 JSON 少 36 字节。

## 注入点核对

| 注入 | 本包入口中的语义 |
| --- | --- |
| P0、P1 文件导入与模式 | 新增的导入和开关标识无同名冲突。原版在 manager 构造和 `getEndpointUrls` 中均以 `IL` 作为 relay WS 覆盖值；解析器 `Kd`（`chunk-366W2CJW.js` 中的 `aY`，导出名 `ta`，即 `resolveWebRemoteControlRelayWsUrl`）对非空覆盖值 trim 后直接返回，空值才以 endpointOrigin 构造 `/api/v1/remote/ws2`。本地模式只接受回环地址，关闭时保留原覆盖。`IL` 所在的模块顶层 `var` 语句之后紧随函数声明 `YL`（`extractOpenWorkspacePathFromDeepLinkUrl`），注入体落在语句结束与该声明之间。 |
| P2 登录 | manager 的 `getLogin` 仍经 `t8` / `r8` 获取登录上下文；本地模式只使用回环专用占位值。 |
| P3、P4 设备与 token | 两个回调仍位于每会话连接选项中。设备注册调用为 `$d`，令牌请求为 `Hd.token`，两者与请求执行器 `sn` 同在 `start` 方法 `try` 块内的一条 `let` 语句中声明；本地模式不执行这两个官方请求。 |
| P5 账号事件 | `notifyAuthStateChanged(h,b)` 方法入口未变。本地模式不因非 `signed-in` 通知撤销连接；关闭时保留原路径。 |
| P6 自动启动 | 以 `xh.current=jt;` 作为挂接后的语句边界，位于 `jt.startNotifications()` 前。窗口函数 `Ge()`（`getApplicationWindowsExcludingCuaIndicator`）排除已销毁和 CUA 指示窗，只在选中窗口空闲时调用 manager 启动。 |

相对 4.2.0 的压缩名位移如下，这些名字只属于本包的字节身份：

- relay WS 覆盖值 `vL` 变为 `IL`，URL 覆盖值 `EL` 变为 `PL`
- P1 锚点之后紧随的函数声明 `ZL` 变为 `YL`
- `getLogin` 内部调用 `e8` / `t8` 变为 `t8` / `r8`
- 回调形参 `Mt` 变为 `Lt`
- 挂接容器 `Ah` 变为 `xh`
- relay 解析器的来源由 `chunk-HB6RLGT7.js` 的 `Z9` 变为 `chunk-366W2CJW.js` 的 `aY`
- 未变：manager `jt`、窗口函数 `Ge`、附件管理 `Qs`、relay 解析器的导入名 `Kd`、设备注册 `$d`、令牌客户端 `Hd`、请求执行器 `sn`、结果变量 `hi`、P5 计数器 `x`

本包的上一包旧名在入口中仍是有效绑定：`vL` 是 `node:path` 的 `resolve` 导入别名，`EL` 是运行时进程环境准备结果（由 `takeRuntimeProcessEnvPreparation` 取走），`Ah` 是任务实时性 hostId 映射的 `Map`。沿用旧名不会抛 ReferenceError，只会静默错绑，因此契约测试逐名拒绝。

各压缩名在注入点解析到的声明另以 Node 24.20.0 内置的 acorn 8.18.0 解析器对注入后的完整入口逐个确认：`IL`、`t8`、`r8`、`jt` 为模块顶层 `var` 声明，`Ge` 是模块顶层唯一的 function 声明，`$d`、`Hd`、`sn` 解析到 `start` 方法 `try` 块内的同一 `let` 语句，而不是别处 bridge 闭包里的同名局部变量。P1 锚点末尾的 `;` 与所在 `var` 语句的结尾重合，注入的四条语句（两条 `var`、一条 `if`、一条 `var`）都位于模块顶层；P6 锚点末尾的 `;` 与顶层表达式语句 `xh.current=jt;` 的结尾重合，其后是注入的 `electron` import 与 `if` 语句。注入语句没有落入声明或表达式的中间。新增的六个顶层绑定 `__LO_MODE`、`__LO_WS`、`__LO_TOKEN`、`__loExists`、`__loRead`、`__loApp` 在原包入口中均未出现。

本包的 IPC 处理器仍经 `authorizeStart`、`startAuthorized` 调用 `start`，一次性授权令牌在 `startAuthorized` 内消费；`start` 方法自身只清理令牌并断言 featureGate，不要求先授权。P6 与既有档案一样直接调用 `start`，未改调用方式。本包没有原生运行记录，自动启动能否完成配对未实测。

## 验证结果

| 检查 | 结果 |
| --- | --- |
| 路由与发布目录 | 精确身份用例先因未登记而失败（`exe 版本不符或平台未适配：win32 / 4.2.1.11467`，档案模块缺失），登记后转绿；local-only 相关 148 项（含本次新增 4 项）、发布构建 8 项、setup 的 local-only 相关用例 11 项通过。公共包的独立发布目录含全部十三份档案，运行其 CLI 可只读识别日常安装的原包并返回正确 `profileId`，状态为 `original`，`staleState` 为 `null`。 |
| 真实候选 | 六处替换锚点在 1054553 字节的真实入口中均唯一命中；源码 CLI 一次与发布目录 CLI 两次共三次准备，所得 asar 逐字节相同，`candidate.json` 除准备时间外一致；完整候选入口通过 `node --check`，摘要与长度同元数据一致。候选与原版逐条目比对实际字节：31963 个条目路径顺序一致，入口外 31945 个打包文件字节不变，17 个 unpacked 条目的元数据不变。 |
| 真实包副本 | 发布目录 CLI 在完整安装目录的副本上完成 `status → apply → status → 重复 apply → restore → status`。状态从 `original` 到 `patched` 再回到 `original`，重复应用未写入；还原后的 asar 与原包逐字节一致，副本前后 3581 个文件的大小与摘要全部相同，无补丁状态或备份残留。日常安装目录全程只读，结束时 asar 与 exe 的大小、修改时间不变，状态仍为 `original`。 |

## 未执行项

- 未在打补丁的 4.2.1.11467 副本上做隔离原生运行验收：无登录冷启动配对、网关重启恢复、stdio MCP 闭环和关闭模式对照均未实测。路由命中、prepare 成功、语法检查和副本还原都不能替代原生运行，因此本记录是适配候选，不宣称新版完整兼容。
- 未执行 MCP 写工具端到端、在线官方 relay、手机远控和日常安装应用。

探针输出、退出码、每步 CLI 输出、副本前后清单与保留的发布目录位于忽略目录 `.scratch/local-patch-4.2.1/`。原包和候选字节不入库。
