# 隔离 ZCode 环境踩坑详录

每条按 症状 / 根因 / 解法 / 来源 记录。来源指向 `suian-zcode-app-mcp/docs/local-only/` 的脱敏证据文档；编号在合并或删除时保持连续。
未定位的事项如实标注"根因未定位"，与已证实事实分开。

## K1 首次启动卡欢迎页（provider 门禁与 workspace 参数）

- **症状**：隔离副本首次启动停在欢迎/引导页，无登录态时脚本自动化无法继续；远控面板等入口不可达。
- **根因**（两层）：欢迎引导是首启流程的一部分，完成状态记在 userData 内（具体持久化文件名仍未定位）；3.16.2 还会因 `providerFamilyDomain` 为空或"无登录且无可用 Provider"打开登录门禁（K28）。`--open-workspace` 参数可绕过首启引导（裸位置参数无效，见解法），provider 门禁另需 K28 的配置。
- **解法**：用 `--open-workspace="<路径>"` 交付工作区——官方 `desktopDeepLinkUrl.ts:224-244` 只识别 `--open-workspace <path>` 与 `--open-workspace=<path>` 两种形式，**裸位置参数被忽略**（这一点于 LO-07 后由源码核对并修正 lab 工具）。`lab.mjs launch --workspace <路径>` 已内置该形态。lab 无登录验收还需写入受控 provider 与 `providerFamilyDomain` 后重启（K28）。远控 attach 的 workspace 与窗口一致时 connectHost 才能通过（不一致报 "Requested local workspace is not open in the Desktop window"）。
- **CDP 补充**：CDP 可越过 UI 直接调用官方 IPC 验证 main 链路；CDP 连接需给 Electron **命令行**传 `--user-data-dir`（env 不够，见 K11）。人工点击一次、CDP 直调 IPC 是备选手段。
- **来源**：LO-02、LO-03 升级（[生命周期证据](../../../../suian-zcode-app-mcp/docs/local-only/03-lifecycle-evidence.md) §3.1/§6）；LO-07 补 provider 门禁（[LO-07 证据](../../../../suian-zcode-app-mcp/docs/local-only/07-editor-acceptance-evidence.md) §4）。

## K2 PowerShell 5.1 启动链与 JSON BOM 五坑

- `powershell -Command` 不收尾部 `$args` 传参——参数改走 `-File` 或环境变量。
- 写出的 JSON 带 BOM 导致读回解析失败——统一 `utf8` 无 BOM 写入。启动器写出的 `run-state.json` 也带 BOM，Node 侧 `JSON.parse` 前先剥 BOM。
- WQL 查询里的反斜杠路径未转义导致进程枚举失败——WQL 字符串内 `\` 写成 `\\`。
- `detached + windowsHide` 启动 PowerShell 会静默不执行——改引导器同步等待 + `stdio:'ignore'` 防管道继承挂起。
- teardown 后进程退出有延迟，立即删目录报 EBUSY——等待退出 + 重试。
- **来源**：LO-01 回归测试与 `.scratch/logs/local-only-lab-*.log`；LO-07 补 run-state BOM。

## K3 单实例锁：userData 隔离即可避免锁转交

- **症状**：担心副本启动把命令行转交给日常窗口（Electron 单实例）。
- **事实**：锁基于 userData（官方源码 index.ts:2010；e2e 注释 desktopRuntimeEnv.ts:62-67 佐证）；设 `ZCODE_DESKTOP_USER_DATA_DIR` 指向 lab 内目录后，副本与日常 Desktop 并存无转交（LO-01/LO-02 均实证）。
- **来源**：LO-01/LO-02（[基线证据](../../../../suian-zcode-app-mcp/docs/local-only/01-original-baseline-evidence.md)、[补丁证据](../../../../suian-zcode-app-mcp/docs/local-only/02-patch-evidence.md)）。

## K4 ZCODE_DATA_BASE_DIR 指向 `.zcode` 的父目录

- 语义：`ZCODE_DATA_BASE_DIR > HOME > homedir()`（官方 paths.ts:14-15），它的值是**数据根目录**（home 层级），`.zcode` 在其下派生。设成 `.zcode` 本身会得到 `.zcode/.zcode` 双层。
- lab 惯例：`ZCODE_DATA_BASE_DIR` = lab 的 `home/`，`HOME`/`USERPROFILE` 同指它。
- **来源**：LO-01（[基线证据](../../../../suian-zcode-app-mcp/docs/local-only/01-original-baseline-evidence.md)）。

## K5 local-only 开关在模块加载期一次性求值——标志文件晚了不生效

- **症状**：补丁已 apply、标志文件已存在，`zcode:start-web-remote-control` 仍抛 `auth-required`。
- **根因**：补丁 P1 的 `__LO_MODE` 在 main bundle 模块加载时**一次性求值**；进程启动早于标志文件创建时 `__LO_MODE` 固化为 false，getLogin 短路（P2）不触发。判定优先级：env `ZCODE_LOCAL_ONLY` > `{dataBaseDir}/.zcode/local-only.flag` > `{APPDATA}/ZCode/local-only.flag`。
- **解法**：先创建标志（或设 env）再启动进程；顺序错了就重启进程。复现与对照的方法：在 vm 沙箱执行 P1 注入代码，分别在标志存在/不存在两种输入下取 `__LO_MODE`，再以真实进程验证重启后的行为差异。
- **来源**：LO-02（[补丁证据](../../../../suian-zcode-app-mcp/docs/local-only/02-patch-evidence.md) §实测补充）。

## K6 "官方不可达"构造：死代理 + 观察，注意 TUN 残留

- 构造：启动时给 exe 传 `--proxy-server=http://127.0.0.1:<死端口>`，Chromium 栈请求全部失败（日志可见 `net::ERR_PROXY_CONNECTION_FAILED`）。
- **注意**：机器上有 TUN 代理时，仍会观察到 `198.18.x.x:443` 之类外部连接（TUN 虚拟网段）——这是经系统代理的连接，不等于官方远控直连。证据里区分"经 TUN 的连接"与"对官方端点的直连尝试"，双方都记录。
- Windows 4.0.0 验证到更新器不受这条启动参数阻断；不能用它证明整机离线，见 K32。
- **来源**：LO-01（[基线证据](../../../../suian-zcode-app-mcp/docs/local-only/01-original-baseline-evidence.md)）。

## K7 网关端口：lab 用 17331，日常占 17329

- 日常网关常驻 127.0.0.1:17329（mode=relay，V2）。lab 网关独立端口 17331 + 独立 config（`gateway.mjs --config <lab>/gateway/config.json`），两套互不影响。
- **来源**：LO-01~LO-05 lab 基线（[MCP 闭环证据](../../../../suian-zcode-app-mcp/docs/local-only/05-mcp-closure-evidence.md) §4）。

## K8 判断"子代理是否还活着"：任务索引不可靠，文件活动为准

- **症状**：SendMessage/TaskOutput 报"无活动任务"，但子代理实际仍在运行收尾。
- **解法**：以其 worktree `.scratch/` 最近文件 mtime 为存活判据（5 分钟内有新文件 = 在工作）。发信失败不等于代理死亡。
- **来源**：本系列协调过程实录（LO-02 收尾期误判后纠正）。

## K9 无登录首屏 UI 不触发远控启动链（renderer 触发缺口）

- **症状**：补丁就绪、开关开启，但 Desktop 起来后远控不启动、网关 `desktop_connected:false`。
- **根因**：官方 `manager.start` 仅由 renderer IPC（`zcode:start-web-remote-control`）触发；无登录态首屏不出远控入口，main 侧无人调用 start。main 日志零条目佐证（链路完全未启动，不是启动失败）。
- **解法**：补丁 v2 P6 自动启动——开关开启且标志文件首行（或 env `ZCODE_LOCAL_ONLY_WORKSPACE`）给出工作区时，main 初始化后轮询触发 `li.start`（getStatus 非 idle 即停，与 renderer 手动 start 并存幂等）。冷启动闭环已实证（[生命周期证据](../../../../suian-zcode-app-mcp/docs/local-only/03-lifecycle-evidence.md) §3.1）。CDP 调 IPC 仍是有效的链路级诊断过渡手段。
- **来源**：LO-02 具名缺口（[补丁证据](../../../../suian-zcode-app-mcp/docs/local-only/02-patch-evidence.md) §10）；LO-03 补齐。

## K10 向 minified 模块顶层注入 var 会与产物压缩名冲突

- **症状**：注入后副本进程启动即退出、零远控日志；对注入结果跑 `node --check` 报 `SyntaxError: Identifier 'b2' has already been declared`。
- **根因**：注入体的 `var b2` 位于 `if` 块内但 var 提升到模块顶层，与产物顶层已有的 `let b2` 冲突；minified bundle 顶层占满 1-2 字符压缩名。
- **解法**：注入求值逻辑全部收进 IIFE（函数作用域隔离），模块顶层只声明 `__LO_*` 唯一前缀变量；契约 fixture 顶层预置 `let b2` 占位，使 `node --check` 用例能抓同类回归；每次 prepare 后对真实产物注入结果跑一次 `node --check`（fixture 通过不代表真实包通过）。
- **来源**：LO-03（[生命周期证据](../../../../suian-zcode-app-mcp/docs/local-only/03-lifecycle-evidence.md) §6 踩坑 1）。

## K11 lab launcher 每次启动前重渲染；启动始终显式传 userData

- **症状一**：手工给 `launcher.ps1` 加的 env/参数在下次 `launch` 后消失。
- **根因**：`launchLab` 每次启动前用当前工具版本重渲染 launcher，覆盖手工修改。
- **解法**：lab 需要的启动条件一律走 `lab.mjs` 选项（已固化：启动始终传命令行 `--user-data-dir`，CDP 独立可选；`--workspace` 内部渲染为 `--open-workspace="<路径>"`；网关 env 自动与 `gateway/config.json` 端口一致）。
- **症状二**：CDP 端口在监听但 `/json/list` 空。**根因**：Electron 41/Chromium 146 对默认数据目录下的远程调试有安全缓解，必须命令行传 `--user-data-dir`（仅设 env 不够）；PowerShell `Start-Process -ArgumentList` 数组元素不自动加引号，含空格路径需自行内嵌双引号（单引号会成为路径字面量）。
- **来源**：LO-03（[生命周期证据](../../../../suian-zcode-app-mcp/docs/local-only/03-lifecycle-evidence.md) §6 踩坑 3/4）。

## K12 手动启动早退：先区分单实例锁与初始化失败

- **症状**：自写 PowerShell 启动器（从 `lab-env.json` 的 `values` 复刻全部隔离 env，`Remove-Item` 清 relay 覆盖变量，追加 `ZCODE_LOCAL_ONLY_GATEWAY=<非回环>`，再 `Start-Process` 副本 exe 并重定向日志）启动后，进程只写一行 crash-capture 日志（约 357 字节）便静默退出；三次复现，无任何远控日志。
- **已证实**：已有实例存活时，第二进程的 `requestSingleInstanceLock` 返回 false，随后退出码 0。结束持锁实例后，同一数据目录的锁重新返回 true；本轮未复现“强杀后残留锁”。历史三次运行缺少完整的持锁进程记录，不能逐次反推旧根因。
- **另一种失败**：没有已有实例时，原脚本因缺少 `--user-data-dir` 触发 ARMS 路径错误，进程存活但无主窗口（K13）。补上参数后，手动启动及非回环覆盖验证均成功。
- **解法**：lab 启动前按副本 exe 路径枚举进程；即使 `run-state.json` 缺失，有存活实例也明确拒绝并列出 PID。关闭自己的 lab 实例后重试，不删锁文件或强退日常 Desktop。临时探针已从副本移除。
- **原生覆盖**：设置非回环 `ZCODE_LOCAL_ONLY_GATEWAY` 后，真实主进程选择 `ws://127.0.0.1:17331/ws`，lab 网关达到 `desktop_ready=true`；不扩大到任意 env 组合。
- **来源**：LO-03 原始脚本可从子代理会话库 `part` 表恢复（Bash 的 `$.state.input.command`、Write 的 `$.state.input.content`）；2026-10-22 对照与日志见[启动器诊断](../../../../suian-zcode-app-mcp/docs/local-only/08-launcher-diagnostics.md)。

## K13 重置 userData 后 workspace 直开不创建主窗口；判断窗口存在要用 CDP targets

- **症状**：lab 重置 userData/sessionData/home 后 `launch --workspace` 启动，主进程存活但零 `[web-remote-control]` 日志、P6 不触发；补丁版与**原版 asar 对照**同样无窗口——与补丁无关的环境行为。userData 完成过一次首启初始化后（哪怕由原版完成）再启动一切正常。
- **根因**：ARMS 在 ESM 依赖导入期读取 Electron userData，早于主模块按 env 执行 `app.setPath`；只设 `ZCODE_DESKTOP_USER_DATA_DIR` 时可报 `Failed to get 'userData' path`。主窗口创建前等待的 `armsInitPromise` 被拒绝，进程存活但不创建窗口。旧启动器只在启用 CDP 时传 `--user-data-dir`，开启调试会掩盖此故障。
- **解法**：启动器始终显式传隔离的 `--user-data-dir`；全新目录可直接启动，无需先跑一轮普通首启或预置标记。Desktop 工作区用具名 `--open-workspace` 参数（K1）。判断窗口时，启用 CDP 用 `/json/list` 的 page target，无 CDP 看主窗口 dom-ready 日志；不拿进程存活或 `MainWindowTitle` 代替。
- **补充**：窗口存在但停在 provider 欢迎门属于 K28，仍需独立配置。数据目录隔离也不隔离当前用户的协议/右键菜单注册，须按[启动器诊断的边界说明](../../../../suian-zcode-app-mcp/docs/local-only/08-launcher-diagnostics.md#5-windows-注册表隔离边界)处理。
- **来源**：LO-04 历史观察；2026-10-22 无 CDP 契约及原生冷启动红绿证据见[启动器诊断](../../../../suian-zcode-app-mcp/docs/local-only/08-launcher-diagnostics.md)。

## K14 复用 setup 契约测试桩做 lab 端到端 runner 的三个对齐点

- **场景**：需要在 lab 语义下真实执行 setup.ps1 与补丁工具、又保持真实任务/注册表/广播不动时，从 `tests/setup.test.mjs` 提取 systemFixture 作 Windows 边界桩（lab runner 脚本留在 `.scratch/` 不入库）。
- **对齐点**：① 桩 fixture 的 `build.id` 必须是部署 CLI 从构建目录实算的 candidateBuildId（`gateway-deploy.mjs --status`），不是 release.json 的构建指纹——部署清单输入与构建清单不同，setup 健康核对按前者；`version` 字段也要带上。② 移除 `Invoke-PatchCli` 桩后 setup.ps1 的守卫式默认定义自动生效，补丁工具即真实执行（apply/restore 拒绝语义同理可证）。③ 从测试文件正则提取 fixture 时注意文件是 CRLF（正则 `\`;\r?\n`）；Windows 边界桩模板对属性访问要防御 `Set-StrictMode`（StrictMode 随调用栈传播到桩函数）。
- **来源**：LO-04（[setup 集成证据](../../../../suian-zcode-app-mcp/docs/local-only/04-setup-integration-evidence.md)，三次红灯后对齐）。

## K15 lab 中独立 MCP/CLI 进程必须注入 lab HOME/USERPROFILE

- **症状**：宿主 stdio 语义下以日常 env 启动 lab 安装的 app-mcp CLI，title-policy 等按 `homedir()` 落盘的路径写到**日常** `~/.zcode/tools/…`（越界）。
- **根因**：`title-policy.mjs` 等公共实现用 `os.homedir()` 取默认目录；真实宿主里 MCP 子进程继承宿主 env（lab Desktop 进程树的 HOME=lab home），独立验证进程没继承就落到日常主目录。
- **解法**：独立验证时给 CLI 进程显式注入 `HOME`/`USERPROFILE` 指向 lab home（与 `ZCODE_PLUGIN_DATA` 一同注入）；收尾用目录 mtime 复核日常 `session-titles` 无新写入。
- **推论**：插件进程内 `connectHost` 的默认网关配置同样按 `homedir()` 解析。lab 里必须另有 `<lab>/home/.zcode/tools/suian-zcode-gateway/config.json`；只放 `<lab>/gateway/config.json` 时，side-editor 的评论状态报"公共网关健康检查失败"。
- **环境来源补充**（Windows 4.2.0）：从日常 Desktop 的工具 shell 派生验证进程时，进程环境里还带着日常会话变量（指向日常宿主管道的端点与令牌、日常会话标识、日常项目目录等），在其上叠加 lab 变量并不能清除它们。做法是只保留系统级变量（`PATH`、`SystemRoot`、临时目录等），再叠加 `lab-env.json` 的值与 `ZCODE_PLUGIN_ROOT`、`ZCODE_PLUGIN_DATA`。另外，MCP SDK 的 `StdioClientTransport` 默认只给子进程一套精简环境，不会透传 `ZCODE_PLUGIN_DATA`，必须显式传 `env`，否则服务入口以 `anchor_missing` 退出。
- **来源**：LO-05（[MCP 闭环证据](../../../../suian-zcode-app-mcp/docs/local-only/05-mcp-closure-evidence.md) §4）；LO-07 补网关配置落点（[LO-07 证据](../../../../suian-zcode-app-mcp/docs/local-only/07-editor-acceptance-evidence.md) §2）；环境来源补充见 [Windows 4.2.0 隔离原生验收](../../../../suian-zcode-app-mcp/docs/local-only/21-windows-4.2.0-candidate.md#隔离原生验收)。

## K16 lab CLI 会话库落点是 ZCODE_SESSION_DB_PATH

- **症状**：app-mcp 外置 config 按日常默认习惯把 sessionDbPath 指到 `<lab>/home/.zcode/cli/db/db.sqlite`，`sessionMode`/`sessionTitle` 报 `unable to open database file`（该路径根本不存在）。
- **根因**：lab env 注入的 `ZCODE_SESSION_DB_PATH=<lab>/session-db/db.sqlite` 才是 Host 侧 CLI 会话库实际落点（与 LO-03 当时观察不同，以启动后实际落盘为准）。
- **解法**：写外置 config 前先枚举 lab 内 `*.sqlite` 实证落点；task index 在 `home/.zcode/v2/tasks-index.sqlite`。
- **来源**：LO-05（[MCP 闭环证据](../../../../suian-zcode-app-mcp/docs/local-only/05-mcp-closure-evidence.md)，两次 start_session 部分失败后定位）。

## K17 probeHost 需要 workspacePath；漏传时网关报 Invalid workspace attachment

- **症状**：`probeHost({gatewayConfigPath})` 稳定返回 `gateway_rpc_failed / Invalid workspace attachment`，而同参数的 `connectHost` 成功——看似网关缺陷。
- **根因**：probeHost 是 connectHost+probe 的组合，其 attach 消息的 `workspace_path` 直接来自参数；漏传时为 undefined，网关（rpc-broker `acceptLocal`）按协议正确拒绝。
- **解法**：`probeHost({gatewayConfigPath, workspacePath})` 两个都传。
- **来源**：LO-05（[MCP 闭环证据](../../../../suian-zcode-app-mcp/docs/local-only/05-mcp-closure-evidence.md)，两次复现后回源码定位）。

## K18 无登录态 Host 拒绝创建会话：需 personal provider 才可验 start_session

- **症状**：local-only 链路全部就绪（paired/ready/探针 ok），MCP `start_session` 仍报"当前没有可用的模型供应商和模型，请先登录或配置 API Key。"（Host 侧 zcodeAgentService 的 provider not ready）。
- **根因**：provider 全部来自账号（登录态）或 personal provider 配置；无登录 lab 里 providerCount=0，Host 在创建会话入口直接拒绝（与网关/补丁无关）。
- **解法**（验证构造，非产品步骤）：写 `<lab home>/.zcode/v2/provider_config.json`（schemaVersion 1，api-key 型 openai-chat-completions 指向回环 mock，含 personalModelIds 与 defaultModelSelection）。受理（accepted）后轮次仍可能失败——补齐 manual model 配置见 K20；无登录主界面还需 K28 的 `providerFamilyDomain`。
- **来源**：LO-05（[MCP 闭环证据](../../../../suian-zcode-app-mcp/docs/local-only/05-mcp-closure-evidence.md) §3）；LO-06/LO-07 补全配置与门禁。

## K19 宿主插件发现根是 `<storage>/cli/plugins`，且必须 `enabledPlugins[id]=true`

- **症状**：插件按早期指南装到 `plugin-home/cli/plugins`、`installed_plugins.json` 也写了，Stop Hook 却从不触发；换成 `home/.zcode/cli/plugins` 也不行；插件面板/UI surface 不出现。
- **根因**（三路径探针实测）：lab 里宿主运行期插件根由 `ZCODE_STORAGE_DIR`（lab 注入 `<lab>/storage`）派生为 `<storage>/cli/plugins`。Host 的 `readEnabledPluginRecords` 只加载 `<lab>/home/.zcode/cli/config.json` 中 `plugins.enabledPlugins[<id>]===true` 的第三方记录。`plugin-home` 只适合无宿主注入的独立 MCP 验证。
- **解法**：插件装 `<lab>/storage/cli/plugins`（cache + installed_plugins.json + `data/<plugin-id>/config.json`），并写入 `home/.zcode/cli/config.json` 的 `plugins.enabledPlugins`。判定是否生效：最小 SessionStart/UserPromptSubmit 探针写 marker，以 marker 出现为加载证据。
- **补充**：同一安装形态对 side-editor 的 UI surface 同样有效（`plugins/list` 返回 `enabled:true` 与 `uiSurfaces:["editor"]`）。手工 cache 安装在"个人"页显示"市场来源已缺失。插件仍可使用，但暂时无法更新。"属预期提示；面板入口见 K25。
- **来源**：LO-06（[Stop 命名验收证据](../../../../suian-zcode-app-mcp/docs/local-only/06-title-acceptance-evidence.md) §2；探针 A/B/C：仅 storage 路径 21 次触发，其余 0）；LO-07 补 UI surface。

## K20 受控 provider 要让轮次真正完成，必须补齐 manual model 配置

- **症状**：受理成功、轮次失败、受控服务零调用（`Turn execution failed` / `processing_input`）。只声明 provider 与模型 ID 仍然失败。
- **根因**：`manualProviderModelRules[].config` 缺失/不完整时，Host 在执行输入阶段无法构造模型（properties/optionSpecs 是模型创建必需项）。
- **解法**：补 `properties`（`contextWindow`、`supportsJsonSchemaOutput`、`supportsNativeWebSearch`、`supportsMidConversationSystem`、`inputFormat.supportsImage/Video/Pdf`）与 `optionSpecs`（`reasoningLevel.values` + `map`、`maxOutputTokens.max`）。补齐后受控轮次真实完成、助手消息落库（LO-06 实证 14 次流式 turn + 8 次非流式标题调用）。
- **3.16.2 实测修正**：`optionSpecs.reasoningLevel.map` 可接受 `"{}"`；`optionSpecs.maxOutputTokens` 只接受 `max`，带 `map` 会报 Zod `unrecognized_keys` 并整份配置降级为空（与官方源码快照的 schema 不同，以实际运行包为准）。
- **来源**：LO-06（[Stop 命名验收证据](../../../../suian-zcode-app-mcp/docs/local-only/06-title-acceptance-evidence.md) §3）；LO-07 修正（[LO-07 证据](../../../../suian-zcode-app-mcp/docs/local-only/07-editor-acceptance-evidence.md) §4）。

## K21 失败轮不触发 Stop Hook；命名失败要分层核对

- **事实**（源码 + 实测）：Stop Hook 只在轮次正常完成（模型响应落盘）后运行；轮次失败走 TurnError 路径，不触发 Stop。因此"轮次模型不可达"不会产生任何命名记录，也不会误报命名成功。任务索引可能留下 `meta_json 非法` 的宿主日志（失败轮特有）。
- **命名自身失败有两种时延与口径**：命名模型不可达约 60s 后 `status:"failed"`、`reasonCode:null`（模型错误无 stage，无 Toast，属已交付契约）；网关不可达在秒级返回 `reasonCode:"gateway_unreachable"`（远控类失败，才有 Toast 路径）。
- **来源**：LO-06（[Stop 命名验收证据](../../../../suian-zcode-app-mcp/docs/local-only/06-title-acceptance-evidence.md) §5）。

## K22 title 原生安装会改写 HKCU 协议键；lab 需预建开始菜单目录

- **症状**：lab 里跑 `title/dist/install.mjs --native-plugin`，报"无法保存快捷方式 … Start Menu\Programs\…lnk"（DirectoryNotFoundException）；成功后用户级 `suian-zcode-title` 协议键被改成 lab 路径。
- **根因**：安装器按 `$env:APPDATA` 写开始菜单快捷方式，lab appdata 无 `Microsoft/Windows/Start Menu/Programs`；协议键是 HKCU 全局，不随 lab 隔离。
- **解法**：先 `mkdir -p "<lab>/appdata/Microsoft/Windows/Start Menu/Programs"` 再安装；安装后把协议键还原为日常值并留还原记录（协议激活链路不触发）。只做命名链验收时可只跑 `--check-only`，但离线与 Toast 资产会不完整，失败字段可能出现 `toast:"unavailable"`。
- **来源**：LO-06（[Stop 命名验收证据](../../../../suian-zcode-app-mcp/docs/local-only/06-title-acceptance-evidence.md) §6）。

## K23 `lab.mjs teardown` 会删 lab `home/`；重启要清整棵进程树

- **症状一**：为做"首启初始化轮→重开"而 `lab.mjs teardown`，随后插件安装记录、provider 配置、local-only 标志全部消失。
- **根因一**：teardown 的 removable 列表包含 `dirs.home`、`storage`、`session-db` 等运行数据（保留 app 与日志）。
- **解法一**：首启后只杀 `run-state.json` 记录的进程树（taskkill /T /F）并删 `run-state.json`，再 `launch`；需要彻底清理时才 teardown（并预期重建安装）。
- **症状二**：旧实例还在时再次 `launch`，新进程因单实例锁把参数转交给旧实例后退出，CDP 目标仍是旧的（欢迎页）；run-state 里的 PID 也可能已失效。
- **解法二**：按 **exe 路径**枚举并结束所有 lab 进程，确认计数为 0、端口释放后再 `launch`；把 cleanup 建立在整个进程树上，而非单条 PID。
- **症状三**：`teardown --purge` 后仍残留 `patch-candidate/`（约 300 MB 级）。
- **解法三**：purge 后核对 lab 目录；补丁候选不属 teardown 清理列表，手工删除。
- **来源**：LO-06（[Stop 命名验收证据](../../../../suian-zcode-app-mcp/docs/local-only/06-title-acceptance-evidence.md) §8）；LO-07 补重启与残留（[LO-07 证据](../../../../suian-zcode-app-mcp/docs/local-only/07-editor-acceptance-evidence.md) §9）。

## K24 网关闭环重连时长不固定；Stop 延迟窗内杀网关要提前起 watcher

- **观察**：lab 网关重启后，Host 重新配对耗时随环境变化——LO-06 约 50 秒，LO-07 约 7 秒。把"秒级重连"当固定事实会误判故障；就绪只看 `/health` 的 `desktop_connected/desktop_ready`。
- **时序坑**：Stop Hook 有 8 秒派发延迟；若先发消息再开始轮询模型日志，往往在检测到调用时 8 秒已过、命名已完成（杀网关晚到）。要构造"网关不可达"必须在发消息前起 watcher，看到新的 turn 模型调用就立即杀（LO-06 用 100ms 轮询脚本，观测到调用后 0.65s，杀进程总耗时约 2.3s）。
- **恢复判定**：重启探针如果只找"结束网关之后的稳态点"，会把旧网关被终止前的最后几个应答当成恢复。Windows `4.2.1.11467` 首轮因此报出 16 毫秒恢复、断开期间 0 个采样，而它划定的"恢复后"区间里出现 1 次回落。先取结束之后的首个非稳态点（含健康检查不可达），再取其后的首个稳态点。`4.2.0` 与 `4.2.1` 实测中断约 1 秒，新网关开始监听后 0.45 至 0.97 秒再次配对。
- **来源**：LO-06（[Stop 命名验收证据](../../../../suian-zcode-app-mcp/docs/local-only/06-title-acceptance-evidence.md) §5）；LO-07 补重连时长波动（[LO-07 证据](../../../../suian-zcode-app-mcp/docs/local-only/07-editor-acceptance-evidence.md) §3.4）；恢复判定见 [Windows 4.2.1 隔离原生验收](../../../../suian-zcode-app-mcp/docs/local-only/23-windows-4.2.1-candidate.md#隔离原生验收)。

## K25 第三方面板不在推荐位；从侧栏内嵌市场打开

- **症状**：插件已 `enabled:true` 且 `plugins/list` 返回 `uiSurfaces:["editor"]`，但侧栏"新标签页"的"应用插件"只显示 PDF/演示/表格等内置项，找不到"文本编辑器"；主导航"插件市场"页也没有"打开"按钮。
- **根因**：该区块只渲染 `useUiPluginRecommendations` 的推荐位，推荐来自远端客户端配置（`uiPluginRecommendations`），local-only 离线时为空；主导航市场 `embedded=false`，不提供 `onOpenUi`。带 `onOpenUi` 的是侧栏内嵌市场（`查看所有插件` 打开的 plugin-market 标签）。
- **解法**：侧栏点 `查看所有插件` → `个人` → 插件卡片 `打开`。打开后宿主创建独立 sandbox 实例（webview + iframe），页面标题即插件 surface 标题；同一插件在新会话再打开会得到新实例（会话级绑定）。手工 cache 安装的"市场来源已缺失"提示不影响打开。
- **来源**：LO-07（[LO-07 证据](../../../../suian-zcode-app-mcp/docs/local-only/07-editor-acceptance-evidence.md) §2）。

## K26 CDP 驱动混用主 renderer、OOPIF 与截图会出错

- **症状**：`document.querySelector('[contenteditable=true]')` 突然为 null；`Page.captureScreenshot` 对插件 iframe 报 `CDP -32000 / only top-level targets`；按固定 target 索引操作时点到了旧 sandbox；`elementFromPoint` 命中的元素与截图坐标对不上。
- **根因**：每打开一个 MCP App，`/json/list` 会增加一组 `type:"webview"`（shell，可截图）与 `type:"iframe"`（插件页面，可 eval/输入）；沙盒关闭或新建时索引整体移动。主窗口是 `type:"page"`。索引按列表顺序，不是稳定 ID。截图与 DOM rect 都按 CSS 像素，DPR 只影响像素尺寸；截图里的视觉坐标不能反推点击坐标。
- **解法**：① 每次操作前重新 `/json/list`，按 `type` + URL/标题选目标；页面操作选 iframe，整窗像素选最外层 webview，主对话/标签操作选 page。② 交互前把查询限制在可见实例：`r.width>0 && r.x>=0 && r.right<=innerWidth && r.bottom<=innerHeight`（隐藏的侧栏 frame 仍挂载在视口外）。③ 菜单/下拉若是 Radix 触发，DOM `.click()` 往往不打开（需要 pointerdown），改用标准 `Input.dispatchMouseEvent` 的 mousePressed/mouseReleased；普通按钮 `.click()` 可触发 React 处理。④ 键盘选区用 `Input.dispatchKeyEvent`（`Control+Home`、`Shift+End` 等带正确 modifiers），不直接改 CodeMirror state。
- **来源**：LO-07（[LO-07 证据](../../../../suian-zcode-app-mcp/docs/local-only/07-editor-acceptance-evidence.md) §3.1；SE-01/SE-03 Native 方法亦为同一结论）。

## K27 UI 工具的 build 审批与运行期权限口径

- **症状**：插件页面加载后所有工具调用等待原生审批，自动化超时；或 `start_session` 返回 `permission_mode:"yolo"`，`read_session` 的 `session.permission_mode` 却读回 `build`。
- **根因**：MCP App 页面的 `callTool` 仍走 Host 权限判定，`build` 模式下逐个需要审批（`readOnlyHint` 不自动放行）；CLI 会话库的持久 mode 与运行期 Runtime mode 可能不同步，`read_session` 读的是持久字段。
- **解法**：纯验收可用 `start_session` 的 `permission_mode:"yolo"`（验证构造，非产品默认）或对精确工具名预授权；判断运行期权限看 composer 标签（"完全访问"）与实际调用结果，用实际调用结果判定 Runtime。
- **来源**：LO-07（[LO-07 证据](../../../../suian-zcode-app-mcp/docs/local-only/07-editor-acceptance-evidence.md) §4；SE-01 Native 审批边界见 `suian-side-editor/docs/se01-native-verification.md`）。

## K28 无登录主界面的 providerFamilyDomain 门禁与 3.16.2 配置形状

- **症状一**：personal provider 已配置、`start_session` 成功，但窗口仍停在"欢迎来到 ZCode"登录页；`lab.mjs launch --workspace` 也绕不过。
- **根因一**：`useProviderAvailabilityLoginEntryGuard` 的条件是 `!providerFamilyDomain || (!user && !hasUsableProvider)`。全新 lab 的 `<lab>/home/.zcode/v2/setting.json` 没有 `providerFamilyDomain`，第一项为真，门禁无条件打开。
- **解法一**（验证构造）：在 `setting.json` 写入 `"providerFamilyDomain":"zai"`（或其他已支持族），完全重启 Desktop；personal provider 的模型出现在 composer（本轮的 `mock-model`）后主界面可进入。
- **症状二**：`provider_config.json` 含 `manualProviderModelRules[].config.optionSpecs.maxOutputTokens.map` 时，`desktop.err.log` 报 `[provider-config] Personal Provider Config 加载失败 … ZodError unrecognized_keys ["map"]`，配置降级为空。
- **解法二**：3.16.2 的 `maxOutputTokens` 只写 `{ "max": <正整数> }`；`reasoningLevel` 的 `values` + `map` 保留（K20）。
- **来源**：LO-07（[LO-07 证据](../../../../suian-zcode-app-mcp/docs/local-only/07-editor-acceptance-evidence.md) §4）。
- **推测边界**：provider 门禁与"首次引导完成"是两套状态，不互相清除；其他 `providerFamilyDomain` 取值的可用性未逐一验证。

## K29 侧栏评论验收的载体与口径（side-editor）

- **事实一**（桥冻结）：插件页面里的 `window.zcode` 是 frozen 对象，`window.zcode.updateModelContext = …` 静默失败，不能用页面包装截获载荷；验收改为读取主对话落库消息中的 `# Plugin context:` 块（里面是完整批次 JSON）。
- **事实二**（受理 ≠ 模型完成）：评论批次进入历史/发送队列后，评论状态资源就会把 pending 清零；模型仍在 running 时状态是 `busy`（reason 为"主对话正在处理输入…"），不是 admission pending。running 不是受理证据，busy 也不是未受理。
- **事实三**（阻止/断连不丢）：busy 与网关不可达都会禁用提交并给出原因；已打开的对话框 textarea 保留正文，重连/空闲后可直接再提交。网关不可达表现为 `评论状态不可用：公共网关健康检查失败…`，不是 idle。
- **事实四**（归属与独立回执）：评论快照带 `sessionId`/`workspacePath`，页面不能指定目标身份；会话 A/B 各自 sandbox 实例与评论状态隔离。原文件哈希、恢复副本 `<lab>/storage/cli/plugins/data/suian-side-editor@suian-zcode-plugins/editor-state.sqlite`、评论受理是三份独立证据；评论验收期间源文件保持只读（本轮源哈希前后不变）。
- **事实五**（真实选区）：面板是真实构建页面与真实 CodeMirror；标准键盘事件建立选区后，"评论选区"对话框显示绝对路径、1-based 行列与选文。合成 DOM 生命周期或伪造 bridge 不能替代真实宿主验收。
- **来源**：LO-07（[LO-07 证据](../../../../suian-zcode-app-mcp/docs/local-only/07-editor-acceptance-evidence.md) §3）；评论契约与 #47/#57 边界见 `suian-side-editor/docs/comment-guard-verification.md`、`docs/adr/0005-temporary-comment-send-guard.md`。

## K30 连续短测正常，空闲后重新附着报协议错误

- **症状**：隔离 Desktop 3.16.3.8992 + relay V2，连续和并发各 100 次无失败，间隔 12 秒后 6 次附着有 3 次报 `gateway_rpc_protocol_error`。诊断底层为 `bridge-degraded / terminal-owner-ended`，失败发生在 attach。
- **根因**：Desktop 失配宽限期约 3 秒，之后结束旧桥并暂存失效通知。网关在无人使用后仍保留物理桥，下一次配对收到迟到通知，旧桥复用使新附着失败。
- **解法**：最后使用者退出后先取消请求再释放桥；下一次附着建立新身份，消费退役通知。验证必须加入跨宽限期的多轮空闲重连，不能只跑连续连接；不自动重试业务写入。
- **来源与边界**：[隔离重复验证](../../../../suian-zcode-app-mcp/docs/issue-162-idle-bridge-verification.md)。真实 Desktop 副本、受控 relay 夹具；未验证官方在线 relay 或真实手机，也不把这条复现归因到全部同码故障。

## K31 复用凭据时隔离 HOME 改变加密密钥，首次失败还会清除登录缓存

- **症状**：复制日常 `v2/credentials.json` 后，隔离 Desktop 报“凭据解密失败”，远控面板仍要求登录；仅重加密副本剩余字段后仍未登录。
- **根因**：凭据默认使用 AES-256-GCM，密钥由平台、`homedir()` 与系统用户名派生，或由显式 `ZCODE_CREDENTIAL_SECRET` 提供。隔离 HOME 改变默认密钥；第一次解密失败后，宿主会清除副本中的 OAuth 登录字段，剩余缓存已不完整。
- **解法**：先停止自己的隔离副本，再从原目录重新取得完整的登录字段，按已核实的加密算法在内存中解密并用隔离目录的密钥重新加密，最后启动副本。原凭据不修改，明文不落盘、不进日志；不要从首次失败后已清理的副本继续重加密。手机远控验收不复制 `webRemoteControlRelayV2Device`，由副本登记独立设备。
- **来源与边界**：Windows 3.17.1.9553 隔离复现；[凭据加密实现](../../../../sources/official-zcode/packages/services/src/credential/providers/credentialCipherProvider.ts)；原始失败与重启日志位于 `.scratch/rewind-remote-lab/lab/logs/`，不入库。

## K32 Windows 4.0.0 的死代理挡不住更新器直连

- **症状**：以 `lab.mjs launch --proxy-dead-port` 启动 Windows `4.0.0.10870`，仍看到更新检查成功和外部 443 连接。
- **证据**：宿主日志记录 `auto-updater proxy mode=direct`，并读到远端版本。外部连接与更新检查时间线吻合，未经逐包确认；远控 TCP 和网关健康数据显示，远控仍只使用回环，网关未连接上游。
- **解法**：分别记录远控与应用更新的网络证据。用回环连接和网关 `upstream_connected` 核对本地链路；若要验证完全离线，需要在隔离环境单独限制外网并核对更新请求确实失败。
- **4.1.2 补充**：Windows `4.1.2.11125` 行为相同。按 PID 归属后，外部连接全部来自 Chromium 网络服务子进程（`--type=utility`，`--utility-sub-type=network.mojom.NetworkService`），本地地址是 TUN 网卡的 `198.18.0.1`；主进程只有到 lab 网关的回环连接。判读时先按进程类型分开，再下结论。
- **4.2.0 补充**：Windows `4.2.0.11320` 的副本除网络服务子进程外，主进程自身也会每隔数分钟对外发起持续 3 至 4 秒的 443 连接。在不执行任何探针的 60 秒基线观察里出现两次，目标分别是 TUN 网段地址和一个公网地址；宿主日志没有对应记录，用途未确证。这类连接持续时间短，单次快照可能恰好漏掉，不能据此写“主进程只有回环连接”；先做按秒的时序观察，再分别下结论。
- **4.2.1 补充**：Windows `4.2.1.11467` 的副本主进程在启动后头 10 秒就连接官方域名。本机 DNS 把 `zcode.z.ai` 解析到 `28.0.0.7`（fake-ip），判读前先用 `nslookup` 把地址对应回域名：这段连接与宿主日志的更新检查、配置刷新和遥测投递的时间线吻合，之后约 30 秒与 60 秒处另有 2 至 3 秒的短连接且没有对应日志。目标是官方域名不等于远控连接（远控记录只有三个设备状态与桥附着，取令牌与设备注册为 0 条），主进程有对外连接也不能写“只连回环”。开启与关闭两种模式的对外活动日志相同；各只采样一次、快照间隔 1 秒会漏掉短连接，不据连接目标的差别推断开关的影响。
- **来源**：[Windows 4.0.0 隔离原生验收](../../../../suian-zcode-app-mcp/docs/local-only/19-windows-4.0.0-candidate.md#隔离原生验收)；[Windows 4.1.2 隔离原生验收](../../../../suian-zcode-app-mcp/docs/local-only/20-windows-4.1.2-candidate.md#隔离原生验收)；[Windows 4.2.0 隔离原生验收](../../../../suian-zcode-app-mcp/docs/local-only/21-windows-4.2.0-candidate.md#隔离原生验收)；[Windows 4.2.1 隔离原生验收](../../../../suian-zcode-app-mcp/docs/local-only/23-windows-4.2.1-candidate.md#隔离原生验收)。

## K33 注册表快照：全树递归搜索不可用；限定子树全量做前后差，内容筛选不能当恢复判据

- **症状**：同用户验收前后要核对并恢复副本改写的 `zcode:` 协议与右键菜单，但 `reg query HKCU\Software /s /f ZCode.exe /d` 跑了五分钟仍未返回；在 Git Bash 里直接调用 `reg.exe` 还会报 `Invalid syntax`。
- **根因**：`reg.exe /s /f` 对整棵 `HKCU\Software` 逐键扫描，耗时不可接受；Git Bash（MSYS）把 `/s`、`/f`、`/d` 当作路径转换，传给 `reg.exe` 的参数已不是原样。判据本身也有漏洞：先按值内容筛选（只收数据含 `ZCode.exe` 的值）再做前后差，只能证明匹配项一致。图标值从 `.ico` 改到另一个 `.ico` 时两次都不进快照；从 exe 改成 `.ico` 时，快照与真正删除该值无法区分。
- **解法**：用 `local-only/registry-snapshot.ps1 -Out` 在预先限定的子树内**全量**导出键、值名（含默认值）、类型与原始数据，不按内容筛选；字符串匹配只走 `-Needle` 在摘要里计数，用于定位关注项。用 `local-only/registry-diff.mjs` 按键和值名比较存在性、类型与原始数据，区分改动、新增、删除；键路径与值名是两个独立字段，名称里可以合法地含有 `|`，差异索引与写回名单都按"键路径 → 值名"两级匹配，不能把两者拼成一个字符串当身份：`(…\a, b|c)` 与 `(…\a|b, c)` 拼接后相同，会漏报改动并让名单外的项被写回；限定根或深度不同的两次快照拒绝比较。快照自带完整性标记与键清单：键路径（含没有任何值的空键）单独入快照并参与比较，整个根消失或空键增删都体现为差异；子键读取失败记入错误并让快照标记为不完整，任一份不完整的比较不能得出"无差异"，写回也拒绝基于它的差异，且写回端自己要求差异文件带显式且为空的 `incomplete` 数组：旧版比较器产出的差异没有该字段，缺失、`null` 或非数组都不能筛成空数组放行，须在打开任何键之前拒绝；达到深度上限的键记为截断，只记录，不算不完整。写回用 `-Apply <diff.json>`：全量差异不区分改动归属，别的程序在两次采集之间更新自己已有的值也会出现在改动里，且同样能通过"当前值仍等于事后快照"的核对，所以不带 `-Allow <allowlist.json>`（人工确认属于副本的键值名单）时只预览、不写任何值；带名单时只写回名单内的改动项，写回前核对当前值仍等于事后快照记录，否则跳过并报告；名单外的改动、新增与删除的值只报告，不自动处理。写回后再全量快照一次并比较，只有全量零差异才能写"已恢复"；拿不到全量快照时，结论只能写"已知匹配项一致"。Windows `4.1.2.11125` 首轮用的是筛选快照：副本改写的恰是协议命令 1 个、右键菜单命令 2 个与图标 2 个，恢复后筛选快照零差异；事后用全量快照按本轮副本目录片段搜索为 0，因无事前全量基线，不据此宣称完全恢复。契约测试 `tests/local-only-registry.test.mjs` 用合成快照覆盖上述情形，并在 `HKCU\Software` 的随机临时子键做真实往返。PowerShell 5.1 下 `@($genericList)` 会抛 `Argument types do not match`，改用 `.ToArray()`；循环变量不要与带 `[string[]]` 约束的参数同名（变量名不区分大小写），否则循环变量被转回单元素数组，拿它当字典键会无法序列化。REG_QWORD 以有符号 Int64 的十进制字符串交接，JSON 数字在 2^53 以上无法区分相邻值；PowerShell 的注册表 provider 把最高位置位的 QWORD 返回成 UInt64，核对统一走 .NET `GetValue`。写回前核对当前值与事后快照用区分大小写的序数比较，PowerShell 的 `-ne` 对字符串默认忽略大小写，键与值名才按不区分大小写匹配。
- **边界**：只覆盖脚本列出的子树。快照里可能含有指向早已不存在的旧 lab 副本的 CLSID 值（此前验证的残留），不属于当轮改写，不要顺手修改。
- **4.2.1 补充**：生成写回名单时若按值筛选，`command` 值是带引号的完整命令行，不以路径开头；用"以日常路径开头"做判据会漏掉 3 个命令值，只认出 2 个图标值。改为两个方向的包含判断——改后的值包含本轮副本 exe 的确切路径、改前的值包含日常安装 exe 的确切路径——5 项（协议命令 1、右键菜单命令 2、图标 2）全部命中，名单外为 0；写回后全量比对零差异（事前与事后快照各 3072 个值、285 个键）。名单文件缺失时写回在读取名单阶段即失败，不会打开任何键。
- **来源**：[Windows 4.1.2 隔离原生验收](../../../../suian-zcode-app-mcp/docs/local-only/20-windows-4.1.2-candidate.md#隔离原生验收)；[Windows 4.2.1 隔离原生验收](../../../../suian-zcode-app-mcp/docs/local-only/23-windows-4.2.1-candidate.md#隔离原生验收)；注册表隔离边界见 [启动器诊断 §5](../../../../suian-zcode-app-mcp/docs/local-only/08-launcher-diagnostics.md#5-windows-注册表隔离边界)。

## K34 `lab.mjs check` 要在打补丁之前执行

- **事实**：`checkLab` 把副本 `app.asar` 摘要与 `lab-manifest.json` 记录的原版摘要比对。打补丁后副本摘要变为补丁版，`copy:app.asar` 一项会报“与清单不一致（可能被篡改）”；`launch` 不做这项比对，不影响启动。
- **解法**：顺序固定为 `setup → check → prepare / apply → launch`。打补丁后需要核对身份时用补丁工具的 `status`，它按状态记录识别补丁版。
- **来源**：`suian-zcode-common/local-only/lab.mjs` 的 `checkLab`。Windows 4.2.0 验收按此顺序执行，打补丁前 21 项全过（[隔离原生验收](../../../../suian-zcode-app-mcp/docs/local-only/21-windows-4.2.0-candidate.md#隔离原生验收)）；Windows 4.2.1 同序执行，打补丁前同样 21 项全过（[隔离原生验收](../../../../suian-zcode-app-mcp/docs/local-only/23-windows-4.2.1-candidate.md#隔离原生验收)）。没有在打补丁后重复执行 `check`，报错形态依据源码。

## K35 同码不同路：桥还在用，归属被换掉

- **症状**：本地客户端接入时以 `gateway_rpc_protocol_error` 失败，诊断 `bridge-degraded / terminal-owner-ended`，`bridgeReady=true`、`bridgeInitialized=true`、`localClients=1`，客户端停在 attach。与 K30 是同一个 `bridgeReason`，但失效通知命中的是正在使用的桥，不是空闲后复用的旧桥。
- **根因**：网关对 Desktop 侧终端归属的记录，与它实际持有的桥不同步。Desktop 收到带不同身份的 bootstrap 就换归属并结束当前桥。三个入口：手机不带页面身份建桥时，网关没有归属可继承，又只在有本地客户端时才生成归属，留下无主桥；本地客户端在内部会话查询未结束时离开，桥按 K30 的修复保留到查询结束，归属却在最后一个本地连接离开时就被释放；手机更换终端但保持配对，归属被清空而手机的桥还在。
- **解法**：网关自己发起的握手与建桥没有归属可继承时认领一个；归属与物理桥同生命周期，持有桥期间冻结，桥释放后才换。排障先读 Desktop 主进程日志：传输状态切换、运行时失败、停止窗口运行时都有记录，日志完整且三者都没有记录，才是归属被 bootstrap 换掉；这一判别只在两条已核对的日志上验证过，不能套到所有同码记录。
- **来源与边界**：已安装的 Desktop 4.2.0 主进程代码与 v4.0.0 源码快照逐句核对；契约夹具复现；诊断与线上同码记录只在按字段各自统计的范围里相同，没有做逐条对应，同码也不等于同根因。手机页面当时是否不带页面身份没有直接采集，由排除法反推。没有用隔离宿主、真实手机或官方 relay 验证；3.17.2 时期的同码失败没有 Desktop 日志，未核实。[证据](../../../../suian-zcode-common/docs/terminal-owner-bridge-evidence.json)，[更新日志](../../../../suian-zcode-common/CHANGELOG.md)。

## K36 V2 协商终端策略后，刚附着就断开，或手机握手成功却建不了桥

- **症状**：没有手机时，刚进入 attach，网关就记录 `source=desktop`、`closeCode=1005`、`localClients=1`、`rpcInFlight=1`。同一时刻 Desktop 报 `v2-auth-failed / relay-unavailable`，没有安排重连。与短调用结束后收到 `INTERNAL` 再重连的路径不同。
- **复现**：Windows 4.2.4.14551 原包传输类连回环网关；模拟 relay 回 `auth_ack`（`terminal_policy=shared`、`pair_status=waiting`、空终端标识），再执行 `connectHost`。旧网关把空标识带入 `matched`，Desktop 判配对无效，4 次均在 5–17 ms 内失败。不返回策略字段时同样调用成功。4.2.3.14219 也已有这一约束。
- **解法**：网关按协商结果处理双向终端标识。真正的手机已配对时还要检查网关代发的第二次 bootstrap、建桥和 RPC 帧，标识缺失会被 Desktop 忽略。安全激活新网关后，若远控已停止，手动关开远控。旧网关还在运行时只重启应用仍可能复发。
- **证据**：[回环契约](../../../../suian-zcode-common/tests/gateway-rpc.test.mjs)（筛选 `#268`）、[两版原包对照和验收边界](../../../../suian-zcode-app-mcp/docs/local-only/25-windows-4.2.4-candidate.md)。未取到报告者的握手帧，未验证线上扫码；不凭 1005 单独判因。
