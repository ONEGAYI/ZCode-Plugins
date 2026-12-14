<div align="center">

<img src="assets/banner/hero-banner.png" alt="ZCode-Plugins — 给 ZCode 装上侧栏编辑、会话 MCP 与自动命名" width="100%" />

<br />

<h1><img src="assets/icons/zcode-plugins.png" alt="ZCode-Plugins 标识" width="36" align="absmiddle" /> ZCode-Plugins</h1>

<p><strong>把 ZCode 桌面端升级成顺手的 Agent 工作台：侧栏改代码附选区评论、跨会话调度与工件看板、每轮对话自动整理清晰标题。</strong></p>

<p>专为智谱 ZCode（桌面端 + CLI）打造的原生插件集 · 开箱即用 · 手机远控与本机离线皆可兼容</p>

<p>
  <a href="https://github.com/ONEGAYI/ZCode-Plugins/releases"><img src="https://img.shields.io/github/v/release/ONEGAYI/ZCode-Plugins?style=flat-square&label=Releases&color=6366f1" alt="GitHub Releases" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-22c55e?style=flat-square" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11%20%7C%20Linux%20Remote-0ea5e9?style=flat-square" alt="Platform" />
  <img src="https://img.shields.io/badge/Node.js-24%2B-339933?style=flat-square" alt="Node.js 24+" />
  <img src="https://img.shields.io/badge/Protocol-MCP%20Apps-f59e0b?style=flat-square" alt="MCP Apps" />
</p>

<p>
  <a href="#3-分钟视频演示">🎬 视频演示</a> ·
  <a href="#核心能力一览">✨ 核心能力</a> ·
  <a href="#3-步极速上手">🚀 3 步上手</a> ·
  <a href="#进阶运维与安装模式">📦 升级 / 离线 / 迁移</a> ·
  <a href="#文档导航">🧭 文档导航</a>
</p>

</div>

---

<a id="3-分钟视频演示"></a>

> 🎬 **3 分钟看懂实机效果**：前往 B 站观看 [《ZCode-Plugins：自动命名+让 Agent 管理会话》](https://www.bilibili.com/video/BV1W3pv6wEah/)（3 分 08 秒），直观了解会话自动命名与跨会话 MCP 协作的实际运行体验。

<p align="center">
  <img src="assets/showcase/workbench-overview.png" alt="ZCode-Plugins 全景实拍：左侧自动整理会话、中间主对话、右侧工件与文本编辑器双页签" width="100%" />
</p>

---

## 核心能力一览

三个业务插件按需选装，安装任一个都会自动带上共享底座 `suian-zcode-common`，一次配置、统一维护。

| 插件 | 解决什么痛点 | 核心亮点 | 内置技能 | 详细文档 |
| --- | --- | --- | --- | --- |
| <img src="assets/icons/suian-side-editor.png" alt="" width="32" align="absmiddle" /> **suian-side-editor** | 边聊边改代码总得切窗口、手动贴路径与片段 | 侧栏 CodeMirror 编辑、多目录切换、防误覆保存与会话恢复、**选区评论**直达主对话 | `setup` | [侧栏编辑器 →](./suian-side-editor/README.md) |
| <img src="assets/icons/suian-zcode-app-mcp.png" alt="" width="32" align="absmiddle" /> **suian-zcode-app-mcp** | 历史会话翻不到、多任务靠人工中转、PR/文件散落 | 跨会话检索与派发、定时任务控制、GLM 额度与重置卡、**会话工件只读看板** | `setup` `configuration` `sessions` `automations` `artifacts` `glm` `debug` | [会话 MCP →](./suian-zcode-app-mcp/README.md) |
| <img src="assets/icons/suian-zcode-title.png" alt="" width="32" align="absmiddle" /> **suian-zcode-title** | 会话列表满屏「帮我看看这个报错」和截断路径 | Stop Hook 后台自动生成「类别 emoji + 对象｜目标」、手动改名自动锁定、支持 Linux 远端 | `setup` `configuration` `control` `debug` | [自动命名 →](./suian-zcode-title/README.md) |
| <img src="assets/icons/suian-zcode-common.png" alt="" width="32" align="absmiddle" /> **suian-zcode-common** | 多个插件各自维护服务、升级麻烦、离线不好装 | 共享网关与手机远控共存、支持 `local-only` 本机模式、零 `npm` 安装与依赖自检通知 | `setup` `configuration` `debug` | [公共底座 →](./suian-zcode-common/README.md) |

---

## 四大核心场景

### 1. 侧栏文本编辑器 · 边改边批注，不必跳出 ZCode

评审 AI 改出的代码或整理长文档时，直接在侧栏读改 UTF-8 文本，选中代码段留下评论即可随下一次对话一并带给 Agent。

- **顺手的多页签编辑**：支持多目录按层浏览、临时（斜体）与固定页签，原生兼容 Worktree 目录。
- **防误覆，不怕丢**：提供手动保存与自动保存两种模式，写入前自动校验磁盘版本拒绝误覆；外部改动自动刷新干净内容，崩溃或重开后按会话还原页签顺序、阅读位置与未保存副本。
- **选区评论直达对话**：框选代码行写下审阅意见，自动汇总进主对话的插件上下文胶囊，不用手动复制行号与片段。
- **纯编辑零依赖**：只做文件浏览与编辑时，完全不需要启动后台网关。

<p align="center">
  <img src="assets/showcase/side-editor-comments.png" alt="suian-side-editor 实拍：侧栏 CodeMirror 编辑、选区评论浮窗与主对话插件上下文胶囊" width="100%" />
</p>

---

### 2. 会话 MCP 与工件看板 · 让 Agent 跨会话协同，把产出收拢成看板

把 ZCode 的历史会话、任务调度、定时自动化和每次研发的关键产出统一交给 MCP 与侧栏视图，让 Agent 真正跨任务运转起来。

- **会话工件侧栏看板**：集中追踪当前会话关联的 **PR / GitLab MR**（自动刷新合并与改动行数状态）、**Issue**（含评论数）、**父子关联会话**（一键双向跳转）、**本机文件**（直达资源管理器）与参考链接；从历史断点分叉对话时，自动继承工件副本各自维护。
- **自然语言玩转跨会话协作**：不用记命令，直接像跟同事交代任务一样对 Agent 说——

| 你只需要这样说 | Agent 通过 MCP 替你完成 |
| --- | --- |
| 「查一下上周排查限流竞态那次聊天的结论」 | 检索本机会话并读取完整历史上下文，快速定位结论 |
| 「新开一个会话处理这份重构设计稿，把文档发过去」 | 创建目标目录/Worktree 新会话，自动投递长篇 Markdown 提示词并双向登记关联 |
| 「把完成的会话归档，当前这条压一下上下文并置顶」 | 批量执行压缩上下文；改名、置顶、归档或复原在 ZCode 3.18 以下由本插件执行，3.18 起交给 ZCode 原生会话工具，归档不再检查是否仍在运行 |
| 「列出所有定时任务，先把夜间巡检暂停一下」 | 查看并启停 ZCode 定时任务，支持重置定时任务工具可见性 |
| 「看看我这个月的 GLM 额度还剩多少」 | 查询套餐余额与重置卡；消耗重置卡前强制要求本次用户授权与客户端二次确认 |

<p align="center">
  <img src="assets/showcase/mcp-artifacts-sessions.png" alt="suian-zcode-app-mcp 实拍：右侧工件看板汇总 PR、GitLab MR、Issue、双向关联会话与本地文件" width="100%" />
</p>

---

### 3. 会话自动命名 · 告别满屏「帮我看看这个报错」

每轮对话结束后自动按工作主线提炼标题，形成统一的「类别 emoji + 对象｜目标」规范；任务开得再多，扫一眼左侧栏就能找回现场。

<p align="center">
  <img src="assets/showcase/auto-title-before-after.png" alt="suian-zcode-title 前后对比实拍：同一批 6 条会话从杂乱默认标题自动整理为带分类 Emoji 的结构化标题" width="100%" />
</p>

- **后台静默，不污染对话**：通过 ZCode 官方 Web 远控通道改名，使用你账号内的模型生成标题，既不往聊天记录插消息，也不直接篡改官方数据库。
- **懂演进，更懂尊重手动改名**：标题随会话主线平缓演进；一旦你手动改过标题，插件会自动锁定不再覆盖。
- **风格你说了算**：支持用本地 Markdown 文件自定义命名规则与提示词。
- **本机与 Linux 远端通吃**：除了 Windows 桌面与 Worktree 会话，在远程 SSH 连接 Linux 项目时也能按 [Source Server setup](./suian-zcode-title/skills/setup/SKILL.md#linux-source-server) 直接在服务器侧完成命名，不依赖桌面网关。

---

### 4. 省心的工程底座 · 共存、离线、零折腾

`suian-zcode-common` 把连接协议、缓存外运行、平滑热重载和依赖巡检收拢成一套底座，业务插件只管专注体验。

- **与官方手机远控原生共存**：后台共用一个本地网关，手机操控本机项目时插件照常工作，不必二选一。
- **支持 `local-only` 本机离线模式**：无外网或内网隔离环境下，可仅在本机提供桌面连接，不依赖云端远控中继。
- **开箱即用，告别 `npm` 折腾**：原生市场包已自带完整发布产物与依赖，安装升级后无需 `npm install` 或手工链接；另在每个 Release 提供自带 Node.js 与 `sqlite3` 的 **Windows x64 全套离线包**。
- **无感维护与自检兜底**：个人配置、网关部署与通知运行时均存放在插件版本缓存之外；升级重载自动避开进行中的远控操作；Stop 钩子自动巡检插件完整性，发现缺失时弹出带「一键复制修复指令」按钮的 Windows 通知。

```mermaid
flowchart LR
  subgraph Plugins["按需选装的业务插件"]
    E["suian-side-editor — 侧栏编辑与选区评论"]
    M["suian-zcode-app-mcp — 会话 MCP 与工件看板"]
    T["suian-zcode-title — Stop Hook 自动命名"]
  end

  C["suian-zcode-common — 共享网关 · 远控协议 · 依赖巡检"]
  D["ZCode Desktop 窗口"]
  P["官方手机远控 / local-only"]

  E -- "选区评论（纯编辑直连本机文件）" --> C
  M -- "跨会话操作与状态同步" --> C
  T -- "静默改名" --> C
  C <--> D
  C -. "共存或切换本机模式" .- P
```

---

## 3 步极速上手

推荐通过 **ZCode 原生插件市场**安装：仓库的 [marketplace.json](./marketplace.json) 托管在 GitHub Releases，客户端自动下载并校验 SHA-256。

1. **添加插件市场**：打开 ZCode 桌面端左侧栏 **插件市场**，点击 **添加** → **插件市场**，填入本仓库地址：
   ```text
   https://github.com/ONEGAYI/ZCode-Plugins.git
   ```
2. **勾选需要的业务插件**：按需安装 `suian-zcode-title`、`suian-zcode-app-mcp` 或 `suian-side-editor`；公共依赖 `suian-zcode-common` 会自动一并装好（已有的停用状态会保留）。
3. **让 Agent 自动完成配置**：安装完成后**新开一个对话**，发送下面这句话，其余由各插件的 `setup` 技能全自动引导完成：
   ```text
   帮我配置已安装的 suian 插件
   ```

### 运行前提速查

| 项目 | 说明 |
| --- | --- |
| **Node.js 24+** | Windows 上 ZCode 启动环境与执行 `setup` 的 Shell 需能从 `PATH` 找到 Node.js 24+（可只给启动 ZCode 的进程附加便携版目录，不必改全局 `PATH`；MCP 能启动不代表 Hook 能找到 Node） |
| **`sqlite3` 命令行** | 仅 `suian-zcode-title` 自动命名需要，可在配置中指定绝对路径 |
| **后台网关** | `suian-side-editor` 纯文本编辑**无需网关**；自动命名、会话 MCP 写操作与选区评论由 `setup` 技能自动配置共用网关 |

---

## 进阶运维与安装模式

日常升级、无网机器离线部署、旧源码平滑迁移以及开发者源码检出均收纳在下方的折叠面板中，按需展开复制对应提示词交给 ZCode 即可。

<a id="原生插件升级"></a>
<details>
<summary><strong>🔄 原生插件升级（更新代码 + 重新配置两步）</strong></summary>

<br />

原生插件升级分为**更新代码**和**重新配置**两步：先更新插件版本缓存，再让 Agent 按 `setup` 技能复查发布完整性与运行入口（更新后无需 `npm` 安装或修包链接），新功能才可用。

**第一步：更新插件代码**

- **在桌面端更新**：打开插件市场，点击刷新更新市场目录，再升级 `suian-zcode-common` 和已安装的业务插件。刷新市场和升级插件代码是两个操作。
- **让 ZCode 更新**：把下面这段粘给 ZCode，市场副本与 CLI 的具体操作见 common `setup` 技能的升级流程：

```text
请更新我已安装的 ZCode-Plugins 原生插件，保留插件选择、启用或暂停状态和个人配置。
按 common 插件 setup 技能的升级流程更新市场副本与版本缓存，
完成后核对各插件的新版本和实际 rootPath 并报告结果。
```

**第二步：更新后重新配置**

通过任一种方式更新后，**新开一个对话**发送 `帮我配置已安装的 suian 插件`，Agent 会以新的插件路径读取 `setup` 技能并完成升级配置。只使用 `suian-side-editor` 时没有网关步骤，Agent 会按其 `setup` 自动跳过。

**关于热重载**：可以在 ZCode 当前会话里完成安装或升级。重载网关时，Agent 会自动避开进行中的远控操作——空闲时直接切换并由 Desktop 自动重连；持续忙碌时最多等待约一分钟。首次接入或修改启动地址时，Agent 会先完成配置与本机检查，最后提示你择时重启生效。

</details>

<details>
<summary><strong>📦 离线安装（Windows x64 全套离线包，自带 Node.js 与 sqlite3）</strong></summary>

<br />

1. 从包含 `zcode-plugins-offline-windows-x64.zip` 的 [GitHub Releases](https://github.com/ONEGAYI/ZCode-Plugins/releases) 下载该资产并转移到离线机器。
2. 解压到会**长期保留**的目录。
3. 用已安装的 ZCode Desktop 打开解压目录，对 Agent 说（也可以点名只装所需插件）：

```text
按 AGENTS.md 离线安装全套 ZCode Plugins。
```

离线包自带四个插件的发布文件、本地市场清单、Windows x64 Node.js 和 `sqlite3`。包内 [AGENTS.md](./offline/AGENTS.md) 说明如何从本地市场安装并用随包 Node 启动 Hook。插件安装可完全离线完成；模型调用、登录与云端远控按各自环境可用条件验证。

</details>

<a id="旧源码安装迁移"></a>
<details>
<summary><strong>🚚 旧源码安装迁移（平滑切换到原生插件）</strong></summary>

<br />

已经通过桌面端安装原生插件、希望接替旧源码安装时，把下面这段粘给 ZCode。公共插件必需，已安装的业务插件按原有选择迁移；个人配置与状态保存在版本缓存之外，Agent 只清理对应的旧注册，保留其他配置。

```text
我已在 ZCode 桌面端安装了 ZCode-Plugins 原生插件，请迁移已有的源码安装：
https://github.com/ONEGAYI/ZCode-Plugins.git

先查询实际插件清单，核对 common 和所选业务插件的启用状态与实际路径；
旧安装位置可从旧 Hook、MCP 配置和技能中的根路径确定，选择或位置不明确时再询问我。
读取实际插件根下的 setup 技能，公共层统一按 common 的 setup 迁移流程执行，
业务插件按各自 setup 的迁移步骤处理，完成后按技能核对并分别报告结果。
```

</details>

<a id="代码获取范围"></a>
<details>
<summary><strong>🛠️ 源码安装、升级与稀疏检出（开发者模式）</strong></summary>

<br />

下面适用于继续使用源码安装或二次开发的用户；原生安装请使用上方的迁移或升级提示词。直接把下面这段粘给 ZCode，**无需先手动克隆仓库**——Agent 会先询问操作和插件选择，按下方范围取得代码，再读取 `setup` 技能完成配置。

```text
请帮我安装或升级 ZCode-Plugins（源码模式）：
https://github.com/ONEGAYI/ZCode-Plugins.git

先询问我：首次安装还是升级；选择哪些插件；源码放在哪里。
先检查已有源码和安装位置，优先复用现有仓库；没有时再确定克隆目录。
首次安装优先用稀疏检出，不初始化 sources 子模块；
已有仓库保留其他已安装插件的目录，更新遇到本地修改或分叉时先说明，不强制覆盖。

获取代码后，读取所选插件和 suian-zcode-common 的 setup 技能，
按技能完成安装或升级与本机检查；模型选择、网关重载和重开时机都按技能执行。
```

**稀疏检出范围对照**

三个业务插件均依赖公共层 `suian-zcode-common`；只选部分插件时，可通过 **稀疏检出**让本地目录只包含所需子项目（根目录的 README、AGENTS、LICENSE 等文件仍会保留）：

| 用户选择 | 需要检出的子目录 |
| --- | --- |
| 自动命名 | `suian-zcode-title`、`suian-zcode-common` |
| 会话 MCP | `suian-zcode-app-mcp`、`suian-zcode-common` |
| 侧栏文本编辑器 | `suian-side-editor`、`suian-zcode-common` |
| 多选 / 全套 | 所选业务插件目录 + `suian-zcode-common`（公共层只获取一份、网关只配置一次） |

以下是 Agent 首次安装自动命名时可用的参考命令（`{{repo_dir}}` 由 Agent 与用户共同确定；选其他插件时替换或追加对应目录名即可）：

```powershell
git clone --filter=blob:none --sparse --no-recurse-submodules https://github.com/ONEGAYI/ZCode-Plugins.git "{{repo_dir}}"
git -C "{{repo_dir}}" sparse-checkout set suian-zcode-title suian-zcode-common
```

- `--filter=blob:none` 按需拉取文件内容，仍共享同一 Git 仓库与元数据（参考 [Git clone 文档](https://git-scm.com/docs/git-clone)）。
- **已有安装优先复用同一仓库**：完整检出的仓库保持原范围；已有稀疏检出新增插件时务必用 `sparse-checkout add` 扩展，不能用 `set` 缩掉其他已安装插件（参考 [稀疏检出文档](https://git-scm.com/docs/git-sparse-checkout)）。
- **升级与网关切换**：旧版升级须补齐 `suian-zcode-common`（`sparse-checkout add suian-zcode-common`）。更新代码后运行中的旧网关不会自动生效，需由 Agent 按公共技能执行安全 `Restart` 并迁移旧目录启动配置。
- 普通安装和升级不需要 `sources/` 研究用子模块；研究上游源码时再按 [sources/README.md](./sources/README.md) 按需获取。

</details>

---

## 透明边界与兼容性

- **版本与兼容范围**：以 [实际发布页面](https://github.com/ONEGAYI/ZCode-Plugins/releases) 与安装时的实时反馈为准。安装和升级时 Agent 会按 Desktop 应用版本自动选择适用协议，日常重载保留已有协议与个人配置，详见 [公共网关配置说明](./suian-zcode-common/skills/configuration/SKILL.md)。
- **手机切至远程工作区时**：手机控制本机项目可与插件同时操作；当手机切换到 SSH、WSL 等远程开发工作区后，本机会话操作会暂时不可用，切回本机项目即可继续。
- **侧栏选区评论边界**：纯文本编辑无需网关；选区评论依赖已有网关与桌面端远控连接，仍待完整首版验证与用户验收。模型等待期间的禁用发送保护采用尽力机制，极端时序下已被插件受理后又被外部取消的评论可能随新评论一并重发，详见 [临时选区评论说明](./suian-side-editor/README.md#临时选区评论) 与 [开发验证记录](./suian-zcode-app-mcp/docs/local-only/07-editor-acceptance-evidence.md)。
- **本机模式**（`local-only`）：需要离线或内网本地连接时，可让 Agent 按 [公共 setup 技能](./suian-zcode-common/skills/setup/SKILL.md) 评估可用性。该模式仅提供本机连接、不提供官方手机远控，模型生成与 GLM 套餐查询仍需相应服务可达。

---

## 文档导航

| 想做什么 | 直达入口 |
| --- | --- |
| 了解或深入配置 **侧栏文本编辑器** | [suian-side-editor/README.md](./suian-side-editor/README.md) |
| 了解 **会话 MCP 与会话工件看板** | [suian-zcode-app-mcp/README.md](./suian-zcode-app-mcp/README.md) · [会话工件说明](./suian-zcode-app-mcp/README.md#会话工件) |
| 了解 **会话自动命名与 Linux 远端配置** | [suian-zcode-title/README.md](./suian-zcode-title/README.md) · [Source Server setup](./suian-zcode-title/skills/setup/SKILL.md#linux-source-server) |
| 配置 **公共层、共用网关与排障** | [suian-zcode-common/README.md](./suian-zcode-common/README.md) · [安装升级](./suian-zcode-common/skills/setup/SKILL.md) · [连接配置](./suian-zcode-common/skills/configuration/SKILL.md) · [排障](./suian-zcode-common/skills/debug/SKILL.md) |
| 研究底层实现（远控协议、Stop Hook、MCP 设计） | [suian-zcode-title/AGENTS.md](./suian-zcode-title/AGENTS.md) · [research-findings.md](./suian-zcode-app-mcp/docs/research-findings.md) |
| 按需拉取官方与社区只读上游源码 | [sources/](./sources/) · [sources/README.md](./sources/README.md) |

## 许可证

自有代码以 [MIT](./LICENSE) 发布；`vendor/` 与 `sources/` 内的第三方代码保留其原始许可与来源声明（见各目录 `NOTICE`）。
