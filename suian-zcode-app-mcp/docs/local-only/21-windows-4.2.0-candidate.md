# Windows 4.2.0.11320 local-only 适配候选

2026-12-09 核对，开发基线 `8d85465`（dev）。新增档案 `windows-4.2.0.11320-102f6bfa`，独立补丁修订号 1。setup 按实际包身份自动选档，原十一份档案保留。**本轮未执行隔离原生验收**，结论止于适配候选。

## 包身份

- 来源：本机 Windows x64 安装的原版运行包（PE 机器类型 `0x8664`）。未发现补丁状态、原版备份或入口注入标记；入口文件摘要与 asar 头记录一致。
- exe FileVersion：`4.2.0.11320`；asar 内的 `package.json` 版本为 `4.2.0`，ESM 入口为 `out/main/index.js`。
- 原版 `app.asar`：388975364 字节，SHA-256 `102f6bfa260f5e1d81df8949bfed8aca0ded03b9db1ab92dbaadf06ea213a506`。Electron fuse wire 为 `101000011`，asar 完整性检查关闭，补丁不修改 exe。
- 原版入口：1054345 字节，SHA-256 `37c381e4d5d68db3aae88395b4e3357eaec0e422d530df537738350bd0dd5815`。
- 候选 `app.asar`：388977784 字节，SHA-256 `75ce445deb33eb2187fa54e9b5f35f0e8a532468d4ad78befcf95df0317fd853`。候选入口 1056797 字节（原 1054345 字节，七处注入合计新增 2452 字节）。

## 注入点核对

| 注入 | 本包入口中的语义 |
| --- | --- |
| P0、P1 文件导入与模式 | 新增的导入和开关标识无同名冲突。原版在 manager 构造和 `getEndpointUrls` 中均以 `vL` 作为 relay WS 覆盖值；解析器 `Kd`（`chunk-HB6RLGT7.js` 中的 `Z9`，导出名 `ta`，即 `resolveWebRemoteControlRelayWsUrl`）直接采用非空覆盖。本地模式只接受回环地址，关闭时保留原覆盖。`vL` 所在的模块顶层 `var` 语句之后紧随函数声明 `ZL`（`extractOpenWorkspacePathFromDeepLinkUrl`），注入体落在语句结束与该声明之间。 |
| P2 登录 | manager 的 `getLogin` 仍经 `e8` / `t8` 获取登录上下文；本地模式只使用回环专用占位值。 |
| P3、P4 设备与 token | 两个回调仍位于每会话连接选项中。设备注册调用为 `$d`，令牌请求为 `Hd.token`，两者与请求执行器 `sn` 同在 `start` 方法 `try` 块内的一条 `let` 语句中声明；本地模式不执行这两个官方请求。 |
| P5 账号事件 | `notifyAuthStateChanged(h,b)` 方法入口未变。本地模式不因非 `signed-in` 通知撤销连接；关闭时保留原路径。 |
| P6 自动启动 | 以 `Ah.current=jt;` 作为挂接后的语句边界，位于 `jt.startNotifications()` 前。窗口函数 `Ge()` 排除已销毁和 CUA 指示窗，只在选中窗口空闲时调用 manager 启动。 |

相对 4.1.2 的压缩名位移如下，这些名字只属于本包的字节身份：

- relay WS 覆盖值 `pL` 变为 `vL`，URL 覆盖值 `mL` 变为 `EL`
- `getLogin` 内部调用 `r8` / `o8` 变为 `e8` / `t8`
- 设备注册 `Bd` 变为 `$d`，令牌客户端 `Od` 变为 `Hd`，请求执行器 `tn` 变为 `sn`；回调形参 `_t` 变为 `Mt`，结果变量 `pi` 变为 `hi`
- 挂接容器 `wh` 变为 `Ah`，manager `qt` 变为 `jt`，附件管理 `qs` 变为 `Qs`，窗口函数 `ze` 变为 `Ge`，relay 解析器 `Fd` 变为 `Kd`
- P5 计数器 `x`、方法入口与 `getToken` 形参 `Se` 未变

本包的上一包旧名在入口中仍是有效绑定：`pL` 是命令行匹配的归一化函数，`mL` 是 `existsSync` 的导入别名，`wh` 是桌面命令执行函数，`qt` 是迁移与退出确认的进行中标志，`ze` 是资源管理器窗口引用。沿用旧名不会抛 ReferenceError，只会静默错绑，因此契约测试逐名拒绝旧名。各压缩名在注入点解析到的声明另以 TypeScript 5.9.3 解析器逐个确认：`vL`、`EL`、`e8`、`t8`、`Qs`、`Ah`、`jt` 为模块顶层声明，`Ge` 是 SourceFile 直接子节点的唯一 function 声明，`$d`、`Hd`、`sn` 解析到 `start` 方法 `try` 块内的同一 `let` 语句，而不是别处 bridge 闭包里的同名局部变量。P1 锚点末尾的 `;` 与所在 `var` 语句的结尾重合，P6 锚点末尾的 `;` 与该顶层表达式语句的结尾重合，注入语句没有落入声明或表达式的中间。

静态观察（未与 4.1.2 产物对照，不据此判断新旧）：本包的 IPC 处理器经 `authorizeStart`、`startAuthorized` 调用 `start`，一次性授权令牌在 `startAuthorized` 内消费；`start` 方法自身只清理令牌并断言 featureGate，不要求先授权。P6 与既有档案一样直接调用 `start`，未改调用方式。

## 验证结果

| 检查 | 结果 |
| --- | --- |
| 路由与发布目录 | 精确身份用例先因未登记而失败（`exe 版本不符或平台未适配：win32 / 4.2.0.11320`，档案模块缺失），登记后转绿；local-only 相关 110 项（含本次新增 4 项）、发布构建 8 项、setup 的 local-only 相关用例 6 项通过。公共包的独立发布目录含全部十二份档案，运行其 CLI 可只读识别新原包并返回正确 `profileId`。 |
| 真实候选 | 六处替换锚点在 1054345 字节的真实入口中均唯一命中；源码 CLI 一次与发布目录 CLI 两次共三次准备，所得 asar 逐字节相同，`candidate.json` 除准备时间外一致；完整候选入口通过 `node --check`，摘要与长度同元数据一致。候选与原版逐条目比对实际字节：31962 个条目路径顺序一致，入口外 31944 个打包文件字节不变，17 个 unpacked 条目的元数据不变。 |
| 真实包副本 | 发布目录 CLI 在完整安装目录的副本上完成 `status → apply → status → 重复 apply → restore → status`。状态从 `original` 到 `patched` 再回到 `original`，重复应用未写入；还原后的 asar 与原包逐字节一致，副本前后 3581 个文件的大小与摘要全部相同，无补丁状态或备份残留。日常安装目录全程只读，结束时 asar 与 exe 的大小、修改时间不变，状态仍为 `original`。 |

## 未执行项

- 未执行隔离原生验收：新包无登录冷启动、官方远控不可达、网关重启恢复、MCP 闭环和开关关闭对照都没有运行。静态核对、路由命中和副本还原不能替代运行结论，以下两点只能由原生运行确认：`start` 方法开头的 `featureGate.assertEnabled()` 在本包构建中是否放行；本包与现有网关的握手、配对是否兼容。
- 未执行在线官方 relay、手机远控和日常安装应用。

探针输出、退出码与保留的发布目录位于忽略目录 `.scratch/lo-4.2.0/`。原包和候选字节不入库。
