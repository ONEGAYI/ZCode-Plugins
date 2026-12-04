---
name: setup
description: 初始化、升级或卸载 ZCode 自动命名（含 Windows 桌面网关与 Linux SSH 远端 Source Server），核验依赖与端到端就绪状态并迁移旧全局 Stop Hook。
---

# 自动命名安装与迁移

原生根为 `${ZCODE_SKILL_DIR}/../..`；源码模式沿用已确定的根。先读[路径与数据](../paths.md)。

## Linux Source Server（SSH 远程项目）

在运行远程会话的 **Linux 远端**依次执行下面 4 步。仅部署 `transport: "source-server"`，保持无桌面网关与无 Windows 通知。**前一步未拿到明确通过回执前，严禁进入下一步或汇报配置完成。**

1. **安装与依赖硬检查**（任一项失败即阻断并明确告知用户缺失项）：
   - 按[路径与数据](../paths.md)定位远端 `installed_plugins.json`、`command_dir`、`data_path`、`state_dir` 与 `common_root`，确认 `suian-zcode-common` 与 `suian-zcode-title` 已安装且宿主配置中 `plugins.enabled`、`hooks.enabled` 未设为 `false`。
   - 按公共 `setup` 技能（`{{common_root}}/skills/setup/SKILL.md`）对远端清单执行只读发布完整性检查（`depcheck-hook.mjs --scan-only --installed-plugins {{installed_plugins_json}}`），确认输出 `skipped: null` 且 `ok: true`。
   - 检查远端运行时：`node -v` 须为 Node.js 24+；执行 `sqlite3 -readonly -json :memory: "SELECT 1;"`（或用户指定的 `SQLITE_BIN` / `sqliteBin`）。**若 `sqlite3` 缺失或不支持 `-readonly -json`，立即停止**：提示用户安装（如 `sudo apt install sqlite3`）或提供可用路径，待其就绪后再继续；严禁手工创建空 `config.json` 绕过检查。
2. **执行初始化并复读配置文件**：

   ```sh
   node "{{command_dir}}/install.mjs" "{{state_dir}}" --native-plugin --source-server --config "{{data_path}}/config.json" --installed-plugins "{{installed_plugins_json}}" --check-only
   node "{{command_dir}}/install.mjs" "{{state_dir}}" --native-plugin --source-server --config "{{data_path}}/config.json" --installed-plugins "{{installed_plugins_json}}"
   ```

   完成判据：两条命令均返回 `"ok": true`；复读 `{{data_path}}/config.json` 确认文件真实存在且包含 `registration: "native"`、`transport: "source-server"`、`dataDir` 与 `installedPluginsPath`，并记录当前 `enabled` 状态（`enabled: false` 表示此前已主动暂停）。

3. **探活 Source Server 并选定模型**：
   - 运行 `probe` 确认直连就绪（`"status": "probe_ok"`）：

     ```sh
     printf '{"session_id":"sess_probe"}\n' | node "{{command_dir}}/cli.mjs" probe --config "{{data_path}}/config.json" --installed-plugins "{{installed_plugins_json}}"
     ```

     若返回 `source_server_not_ready` 或 `source_server_auth_unavailable`，按 [debug](../debug/SKILL.md) 核对同用户的 Source Server 状态后重试。
   - 按 [configuration](../configuration/SKILL.md) 用 `models` 获取远端真实模型列表，交用户选定后通过 `cli.mjs set-model` 写入 `selection`（**首次安装或用户明确要求恢复时传 `"enable": true`；若现有配置为 `enabled: false` 且用户未要求恢复，必须省略 `enable` 以保持暂停**）。首次未选模型时保持不派发命名任务；原生插件启用后，新会话会在回复末尾收到配置提醒指令（主动暂停除外）。
4. **终检门禁**（全部核验并报告实际回执，方可宣称完成）：
   - 执行 `status`：确认 `transport: "source-server"`、`selection` 三字段完整，且 `enabled` 与上一步预期一致（首次/恢复为 `true`，主动暂停仍为 `false`）。
   - 再次执行 `probe`：确认 `probe_ok`。
   - 执行 `doctor`（stdin 传入远端已索引真实会话的 `session_id` 与 `workspace_path`）：
     - **预期为启用状态时**：要求 `status: "ready"`、`hook: "configured"`、`providerCount > 0`、`reasonCode` 为空；若仅因当前会话早于插件安装或尚未写入任务索引而报 `reasonCode: "source_task_unindexed"`，且 `hook: "configured"`、`providerCount > 0`，须向用户如实报告**“静态配置与依赖已就绪，实测触发待验证”**，切勿把带报错的结果写成已生效。
     - **保持主动暂停（`enabled: false`）时**：验证 `hook: "configured"`、`providerCount > 0`、`sqlite.ok !== false` 且无 `reasonCode`（因主动暂停 `doctor` 预期返回 `status: "not_ready"`），向用户汇报**“配置有效、仍保持暂停”**，不强制启用。
   - 告知用户（非暂停状态）：**Hook 在会话创建时快照，必须新开一个远程会话**完成一轮对话后，核对 `{{state_dir}}/hook.log.jsonl` 的 `dispatched`、`runner.log.jsonl` 的 `renamed`/`kept`，以及 Desktop 标题。卸载使用宿主的原生插件卸载。

## Windows 桌面网关

1. 原生模式核对 common 与命名插件已启用。命令入口按[路径与数据](../paths.md)区分形态：发布目录（含 release.json）的 common 能力经安装记录直接定位，不需要公共包链接或 npm 安装；源码目录形态仍按公共 setup 建立锁定依赖与公共包链接，并用 --common-root 指向 common 构建产物目录调试。
2. 确认 Node.js 24+ 和 sqlite3 CLI。安装器验证只读 JSON 查询；sqliteBin → SQLITE_BIN → PATH，不把 npm 同名包当 CLI。绝对路径适合后台进程，显式无效路径不回退。
3. 原生数据来自插件清单。按 paths.md 确定实际状态目录 {{state_dir}}，首次默认 {{data_path}}/state；已有有效外部自定义目录沿用。已有源码安装按下方迁移步骤转存配置和状态；首次配置保持暂停，不采用示例模型。仅检查通过后初始化：

```powershell
node "{{command_dir}}/install.mjs" "{{state_dir}}" --native-plugin --config "{{data_path}}/config.json" --installed-plugins "{{installed_plugins_json}}" --check-only
node "{{command_dir}}/install.mjs" "{{state_dir}}" --native-plugin --config "{{data_path}}/config.json" --installed-plugins "{{installed_plugins_json}}"
```

仅配置文件不存在时新建 enabled:false 的外置配置，等待首次模型选择与核验后启用。已有配置保留原开关、模型选择和自定义字段；省略 enabled 时继续默认启用，不能因原生安装或重复安装而暂停。Hook 与技能由宿主管理，安装器只配置通知资产，不重复写全局注册。

迁移旧安装时，先按公共 setup 备份，再记录旧命名开关：旧配置未写 enabled 时默认启用，不能因原生首次配置默认 false 而丢失这一状态。切换注册前临时暂停旧、新命名，等旧 worker 收尾后按 paths.md 转存配置与状态；这次暂停单独记为待恢复项。

第二条命令追加 --legacy-root "{{legacy_root}}"，先确认这确实是原命名根。安装器只移除该根的旧 Stop 命令与归属匹配的旧技能，同一 matcher 内的他人 Hook 保留。迁移后复读用户设置，确认没有新旧双注册；旧技能残留按公共 setup 的迁移复核处理。

源码兼容模式仍用 node install.mjs {{data_dir}} --config {{config_path}}，不加 native 标志；该模式部署全局 Hook 和路由技能。两种注册方式不要同时保留。

4. 网关连接后按[configuration](../configuration/SKILL.md)查询账户实际可用模型与档位。首次由用户选择；已有明确选择先核验，不重复询问。取不到清单时保留暂停，报告模型待确认与原开关的待恢复项，继续完成其他本机配置。
5. 执行 status、doctor 与 probe。首次安装按 configuration 的选择结果启用。

原模型与档位、Host 探活通过后，原来启用且仅为迁移临时暂停的安装执行 enable --config {{config_path}}，复读 enabled 并再查 doctor。原来暂停的继续暂停，旧安装保持停用。

首次环境未生效时先交付本机配置和待验证报告，最后才安排用户择时重开；重连后继续核验与恢复，不退出当前 ZCode。配置、模型核验、真实 Stop 和手机共存分别报告。

## 升级与卸载

命名提示词在运行命名任务一端的状态目录中，文件名是 `naming-prompt.md`，不放插件版本缓存。下次命名运行按版本部署或升级；负 `version` 保留自定义版本，镜像版本更高时会先备份旧稿再替换。重置与损坏恢复规则见 [configuration](../configuration/SKILL.md)。

原生安装按公共 setup 通过原生管理器更新，再从插件清单获取新路径；源码安装才更新原仓库。原生更新无需重装依赖或修链，以实际状态目录、配置和 `--installed-plugins` 重跑同一安装命令，更新共享 Toast 执行器并将实际安装清单路径保存到 title 外置身份。旧身份缺少清单锚点时也按此补齐；只做 `--check-only` 不更新身份。保留配置、状态、授权和原暂停状态；若升级需要临时暂停，记录原开关并按第 4、5 步恢复。常驻网关升级只按公共 setup 处理。

原生卸载通知资产用 `node "{{command_dir}}/install.mjs" "{{state_dir}}" --native-plugin --remove --installed-plugins "{{installed_plugins_json}}"`，再通过原生管理器停用或卸载本插件。源码模式不加 native 标志，安装器同时移除自有全局 Hook 与技能。保留业务状态和公共网关；明确要求恢复直连时才调用公共 Remove。
