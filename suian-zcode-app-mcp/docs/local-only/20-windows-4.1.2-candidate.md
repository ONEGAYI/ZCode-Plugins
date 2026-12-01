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

## 未执行项

- 隔离原生运行验收未执行：无登录冷启动、网关重启恢复、MCP 闭环和关闭模式对照均无本包证据。本记录为适配候选，不代表新版完整兼容。
- 未应用到日常宿主，未升版，未推送。

探针输出、退出码及保留的发布目录位于忽略目录 `.scratch/lo-4.1.2/`。原包和候选字节不入库。
