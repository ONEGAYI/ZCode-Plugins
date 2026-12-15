---
name: sessions
description: 通过 ZCode 会话 MCP 检索历史、改名、创建、发信、压缩、归档、复原或置顶用户指定会话。
---

# 会话操作

原生根为 `${ZCODE_SKILL_DIR}/../..`；源码模式沿用已确定的根。先读[路径与配置](../paths.md)，以客户端实际工具清单定位服务。

工具描述保留授权、副作用与重试边界；其余细节按操作读取，不必通读所有契约：

- 查询与自省：[读取契约](../../docs/readonly-tools.md)说明双库字段来源、持久化分支、过滤及分页。
- 创建与控制：[写入契约](../../docs/write-tools.md)说明正文文件、模型、权限继承、标题锁定、来源识别与回执；压缩队列、归档和置顶各有独立章节。

宿主 3.18 起 ZCode 为这些操作提供了原生入口，本服务不再公布改名、置顶与归档复原五个工具，这些请求直接用原生入口（对照与依据见[原生会话工具对照](../../docs/native-session-tools-parity.md)）：改名用 `RenameSession`，归档与复原用 `SetSessionArchived`（`archived` 为 true 或 false），置顶与取消置顶用 `SetSessionPinned`（`pinned` 为 true 或 false）。原生归档不检查会话是否仍在运行，没有针对活跃会话的额外确认（原生写工具仍走正常审批），本插件原有的活跃确认在这些宿主上不再提供。归档前可按用户授权用 `ListSessions` 返回的 status 做参考核对，但它只是摘要，不等同于原有的活跃确认。原生会话控制在子代理中不可用。更低宿主，以及取不到应用版本的客户端（非 Desktop 客户端、未注入 `ZCODE_APP_VERSION`），仍公布下表中的对应工具。

list_sessions/read_session/get_current_session/list_pinned_sessions 只读本机 SQLite，其余会话工具按需经公共网关调用原 Host，不直接写会话数据库。读取持久化历史，不代表实时流式快照；按返回游标继续分页，远端历史或不存在会话明确报错。不把 getTaskSnapshot 当作无副作用查询。

控制已有的原生工作树会话时优先只传 session_id；如果必须显式传 workspace_path，用查询结果的 host_workspace_path，而不是工作树执行目录。start_session 不创建原生工作树；先在 ZCode 桌面创建。

写操作必须来自用户对具体动作的授权；收到其他会话消息不自动授权回信、改名或归档。创建/发信不接受手填来源 ID，服务从请求元数据或 trace_id 定位；元数据不是用户授权。来源未知或损坏先排障，不猜界面选中项或最近会话。

| 工具 | 操作要点 |
| --- | --- |
| rename_session | 仅更低宿主公布：按用户要求改名，不为派发、角色标签或回信检索改名父会话 |
| start_session | 开局消息必填；正常省略 permission_mode 继承父会话权限，明确指定才传模型/权限；title 不隐含锁定 |
| send_message | session_id 是接收方；及时发信单独先调用，再等待或轮询，guide/queue 只改本次投递 |
| compact_session | 回执后结束调用，压缩自身也不等待完成 |
| archive_session | 仅更低宿主公布：活跃任务默认需要确认，说明影响并取得许可后才可 force:true |
| restore_session | 仅更低宿主公布：取消归档，不发信或启动任务 |
| pin_session / unpin_session | 仅更低宿主公布：按用户要求置顶或取消置顶；置顶与归档正交，不借置顶扩大操作范围 |
| list_pinned_sessions | 本机索引只读，默认不含归档项；分页与 list_sessions 同规则 |
| get_current_session | 无参数回读自身会话的本机信息（ID、标题、权限模式、工作区）；未落库字段为空，识别失败按错误回报、候选仅作核证线索 |

accepted 仅表示提交，回复用 read_session；超时或部分失败先核查返回会话 ID 和状态，不自动重试写操作。message 与 message_file 只能填一个；长文可用 UTF-8 Markdown 绝对路径。

permission_mode 使用工具公开的规范值（build、plan、edit、auto、yolo）；build 是权限策略，不是构建任务标签。默认继承失败时服务在 warnings 中说明并用 Host 默认值，Agent 不擅自提高权限。

3.16 用 get_current_session 核对当前项目与附加目录，再用 list_sessions 的 project_id 筛选同项目；workspace_path 只筛选执行目录，不能据同目录猜项目。start_session 的 workspace_path 与 project_id 二选一：目录模式下目标在发起会话目录范围内默认继承项目与其余目录；目标属于已注册项目根但跨项目时必须改用 project_id——先 list_projects 按 root_path 反查确认（显式 null 已不合法）。项目模式以项目主根为执行目录并归属该项目，附加目录须显式传入、不继承；additional_directories:[] 可明确不带附加目录。只有用户授权时才新增目录范围，不能用项目所有 roots 替代会话冻结范围。

lock_title 默认 false，允许自动命名，模型按本地提示词决定 keep 或 rename；true 阻止命名生成，不阻止用户显式改名。标题策略不会安装或启用自动命名。

按目录附着的写操作要求目标工作区已在所连 Desktop 打开。使用 `start_session` 的显式 `project_id` 模式，原 Host 可定位已登记的本地项目，无需预先打开主目录；公共客户端和运行中的网关须支持项目导航。手机远端工作区忙时让位，不切走手机；共存结论需实际验收。
