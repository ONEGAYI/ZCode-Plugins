import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { createSessionReader } from './sessions.mjs';
import { createSessionController } from './control.mjs';
import { resolveCaller } from './caller.mjs';
import { registerArtifactTools } from './artifact-tools.mjs';
import { createToolResult, hostVersionAtLeast, toolErrorData } from './tool-result.mjs';
import { readFile } from 'node:fs/promises';
import { extname, isAbsolute, win32 } from 'node:path';
import packageMetadata from './package.json' with { type: 'json' };

const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
// 上游 ZCodeTaskMode 六档中的五档 canonical 值（autoEdit 是 build 的旧别名，映射后不单独暴露）
const PERMISSION_MODES = new Set(['build', 'plan', 'edit', 'auto', 'yolo']);
const normalizeWorkspace = path => win32.normalize(path).replaceAll('\\', '/').replace(/\/$/, '').toLowerCase();
// 原生 RenameSession、SetSessionPinned 与 SetSessionArchived 自宿主 3.18 起内置，清单未变。
// 其中归档是有意让出 archive_session 的活跃确认：原生不检查会话是否仍在运行。
const NATIVE_SESSION_TOOLS_SINCE = [3, 18];

async function messageInput(args) {
  const { message_file, ...input } = args;
  if (message_file === undefined) return input;
  const message = await readFile(message_file, 'utf8');
  if (!message.trim()) throw new Error('message_file_empty: Markdown 文档正文不能为空');
  return { ...input, message };
}

// async：面板资源注册需先完成公共层定位（MIME 与 UI 能力判定来自 common 发布目录）
export async function createMcpServer(config, { controller, prStatus, reveal } = {}) {
  const server = new McpServer({ name: 'suian-zcode-app-mcp', version: packageMetadata.version },
    // 工件面板经 ZCode 扩展 resources/subscribe 订阅变更信号，写入后推送 notifications/resources/updated
    { capabilities: { resources: { subscribe: true } } });
  // 完整数据是否写入结果文本由宿主版本决定，见 tool-result.mjs
  const toolResult = createToolResult(config);
  const reader = createSessionReader(config);
  controller ??= createSessionController({ reader, gatewayConfigPath: config.gatewayConfigPath });
  // 注册工具前探测一次宿主索引能力：无 projects 表的旧宿主不公布项目工具，
  // start_session 维持目录模式 schema（project_id 字段不出现），从源头防误用。
  // server 进程随 CLI 会话存活（可达数小时），存活期间宿主升级迁移不会刷新本缓存——
  // 启动时库尚旧或探测失败按旧宿主软退化（下个会话自愈），失败原因写 stderr 便于定位。
  const projectCapable = (() => {
    try { return reader.projectsSupported(); }
    catch (error) { console.error(`[suian-zcode-app-mcp] projects 能力探测失败，按旧宿主降级：${error.message}`); return false; }
  })();
  // 宿主内置同等的原生会话工具时（见 NATIVE_SESSION_TOOLS_SINCE），对应的改名、置顶与归档复原
  // 不再公布，模型改用原生入口；更低宿主与无法识别版本的客户端（非 Desktop 客户端、未注入）
  // 照常公布。控制器实现保留，判定随服务启动做一次。
  const hostHasNativeSessionTools = hostVersionAtLeast(config.zcodeAppVersion, NATIVE_SESSION_TOOLS_SINCE);
  const respond = (name, run) => async (args, extra) => {
    try { return toolResult(name, await run(args, extra)); }
    catch (error) { return { ...toolResult(name, toolErrorData(name, error)), isError: true }; }
  };
  server.registerTool('list_sessions', {
    title: '列出 ZCode 会话',
    description: '读取本机持久化会话索引，置顶优先；默认排除归档与删除项。query 按标题、ID 或目录作字面搜索，命中项目目录可找同项目会话。workspace_path 筛执行目录；project_id 筛项目，null 表示未归类。会话附加目录摘要最多 3 项；按 next_offset 续页。',
    inputSchema: z.object({
      limit: z.number().int().min(1).max(200).default(20),
      offset: z.number().int().min(0).default(0),
      workspace_path: z.string().min(1).optional(),
      project_id: z.string().min(1).nullable().optional(),
      query: z.string().optional(),
      include_archived: z.boolean().default(false)
    }).strict(),
    annotations
  }, respond('list_sessions', args => reader.listSessions(args)));
  if (projectCapable) server.registerTool('list_projects', {
    title: '列出 ZCode 项目',
    description: '读取本机项目注册表，供 start_session 跨项目创建前反查 project_id；返回项目 ID、名称、置顶标记与工作区根（含主根标记）。未注册目录不在其中，无需 project_id。',
    inputSchema: z.object({}).strict(),
    annotations
  }, respond('list_projects', () => reader.listProjects()));
  server.registerTool('read_session', {
    title: '读取 ZCode 聊天消息',
    description: '读取本机持久化分支的可见用户与助手消息，含完整正文与附件信息，不含工具输出、思考及隐藏通知。页内按时间顺序；用 next_before_message_id 续读。原生工作树的 workspace_path 是执行目录，host_workspace_path 才用于会话控制。非实时流；远端或未入索引的会话报错。',
    inputSchema: z.object({
      session_id: z.string().min(1),
      workspace_key: z.string().min(1).optional(),
      limit: z.number().int().min(1).max(200).default(30),
      before_message_id: z.string().min(1).optional()
    }).strict(),
    annotations
  }, respond('read_session', args => reader.readSession(args)));
  server.registerTool('get_current_session', {
    title: '获取当前会话信息',
    description: '只读识别本次请求的发起会话，返回 ID、本机标题、权限与执行目录；3.16 还返回项目归属和附加目录。无参数；识别失败报错，冲突候选不可当作已确认来源。未落库字段可为空；持久化信息可能滞后，不查询原 Host 实时状态。',
    inputSchema: z.object({}).strict(),
    annotations
  }, async (_args, extra) => {
    try {
      const origin = resolveCaller({ meta: extra._meta, sessionDbPath: config.sessionDbPath, toolName: 'get_current_session' });
      if (!origin.sessionId) return { ...toolResult('get_current_session', { code: origin.warning.code,
        possible_session_ids: origin.warning.possible_session_ids, error: origin.warning.message }), isError: true };
      return toolResult('get_current_session', { source: 'local_cli_databases', session_id: origin.sessionId,
        ...await reader.sessionOverview({ session_id: origin.sessionId }) });
    } catch (error) {
      return { ...toolResult('get_current_session', { code: String(error.message).split(':')[0], error: error.message }), isError: true };
    }
  });
  const nonempty = z.string().refine(s => s.trim().length > 0, '不能是空文本');
  const messageFields = {
    message: nonempty.optional().describe('消息正文；与 message_file 必须且只能填写一个。'),
    message_file: nonempty.refine(path => isAbsolute(path) && extname(path).toLowerCase() === '.md', '必须是 Markdown .md 文档的绝对路径')
      .optional().describe('UTF-8 Markdown .md 文件的绝对路径，正文作为消息；与 message 二选一。')
  };
  const oneMessage = args => (args.message === undefined) !== (args.message_file === undefined);
  const messageSchemaMeta = { oneOf: [{ required: ['message'] }, { required: ['message_file'] }] };
  const target = { session_id: nonempty, workspace_path: nonempty.optional().describe('原 Host 归属目录。工作树会话请省略本参数让服务定位，或传读取结果的 host_workspace_path。'), workspace_key: nonempty.optional() };
  if (!hostHasNativeSessionTools) {
    server.registerTool('rename_session', {
      title: '重命名 ZCode 会话',
      description: '仅按用户明确要求改名并读回确认；不为派发、角色标记或回信改父会话名称，回信用 creator/deliverer ID。目标工作区须已在网关连接的 Desktop 打开；省略 workspace_path 从本机历史定位。',
      inputSchema: z.object({ ...target, title: nonempty }).strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
    }, respond('rename_session', args => controller.renameSession(args)));
  }
  const startSessionFields = { title: nonempty.optional(), lock_title: z.boolean().default(false), ...messageFields,
    additional_directories: z.array(nonempty.refine(isAbsolute, '必须是绝对目录路径')).optional()
      .describe('3.16 附加执行目录。workspace_path 目录模式下，省略且沿用原项目时继承发起会话目录范围；project_id 项目模式不继承，须显式传入。空数组表示不带附加目录；新增目录须有用户授权，不以项目全部目录替代会话冻结范围。'),
    model: z.object({ provider_id: nonempty, model_id: nonempty, reasoning_level: nonempty.optional() }).strict().optional(),
    permission_mode: z.enum(['build', 'plan', 'edit', 'auto', 'yolo']).optional().describe('正常省略以继承父会话 CLI 权限，失败用 Host 默认并告警；仅用户明确指定时填写。build=变更前确认，非构建任务类型；plan=规划，edit=自动编辑，auto=Host 自动策略，yolo=完全访问。不得为等待合并批准改为 build，显式提权须用户授权。') };
  server.registerTool('start_session', {
    title: '启动 ZCode 会话',
    description: '按用户授权通过网关连接的 Desktop 创建独立会话并发送开局消息。公共客户端和运行网关支持项目导航时，传 project_id 可由宿主定位本地项目，主目录无需预先打开；传 workspace_path 时目标目录须已在所连窗口打开。服务自动识别来源，来源不是授权、不接受手填来源 ID；冲突附 warnings，缺失或损坏时报错。title 仅命名新会话；lock_title=false 允许模型按本地提示词决定保留或改名，true 阻止自动命名。accepted 仅表示提交，回复用 read_session；部分失败先核查返回 ID，不盲目重试。',
    // 新宿主（索引含 projects 表）两参二选一：project_id 项目模式 / workspace_path 目录模式；
    // 旧宿主维持目录模式原 schema，project_id 字段不出现
    inputSchema: projectCapable
      ? z.object({ workspace_path: nonempty.optional().describe('执行目录；仅用于未注册为项目的目录（创建后未归类）与同项目快捷继承。与 project_id 二选一'),
          ...startSessionFields,
          project_id: nonempty.optional().describe('3.16+ 项目 ID。项目模式：以项目主根（is_primary）为执行目录创建并归属该项目；跨项目创建必填——先 list_projects 按 root_path 反查确认') }).strict()
        .refine(oneMessage, 'message 与 message_file 必须且只能填写一个')
        .refine(args => (args.project_id !== undefined) !== (args.workspace_path !== undefined),
          'project_id 与 workspace_path 必须二选一：project_id 为项目模式（以项目主根为执行目录创建并归属该项目），workspace_path 为目录模式（未注册目录的未归类创建或同项目继承）')
        .meta(messageSchemaMeta)
      : z.object({ workspace_path: nonempty, ...startSessionFields }).strict()
        .refine(oneMessage, 'message 与 message_file 必须且只能填写一个').meta(messageSchemaMeta),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }
  }, respond('start_session', async (args, extra) => {
    const input = await messageInput(args);
    const origin = resolveCaller({ meta: extra._meta, sessionDbPath: config.sessionDbPath, toolName: 'start_session' });
    if (projectCapable && args.project_id !== undefined) {
      // 项目模式：以项目主根（is_primary，缺标记取首个根）为执行目录并归属该项目；
      // 跳过发起会话继承，附加目录仅认调用方显式传入，不以项目全部目录替代会话冻结范围
      const project = reader.projectById(args.project_id);
      if (!project) throw new Error('project_not_found: 指定项目不存在或已删除，请用 list_projects 核对');
      const root = project.roots.find(item => item.is_primary) ?? project.roots[0];
      if (!root) throw new Error('project_root_missing: 项目没有注册任何工作区根');
      input.workspace_path = root.root_path;
      input.project_id = args.project_id;
      input.projectNavigation = true;
    } else {
      if (origin.sessionId && (args.project_id === undefined || args.additional_directories === undefined)) {
        const parent = await reader.sessionProject({ session_id: origin.sessionId });
        if (parent && !parent.projectDeleted && parent.workspacePath) {
          const roots = [parent.workspacePath, ...parent.additionalDirectories];
          if (roots.some(path => normalizeWorkspace(path) === normalizeWorkspace(args.workspace_path))) {
            if (args.project_id === undefined) input.project_id = parent.projectId;
            if (args.additional_directories === undefined && (args.project_id === undefined || args.project_id === parent.projectId))
              input.additional_directories = roots.filter(path => normalizeWorkspace(path) !== normalizeWorkspace(args.workspace_path));
          }
        }
      }
      // 跨项目堵漏（#126）：继承未命中且未归类创建时反查项目注册表，命中已注册根即引导显式
      // project_id（先 list_projects 反查），不再静默落到未归类分组。
      // 继承得到 null 不在此列：未归类父会话派同目录子会话以发起会话归属为准（同项目继承语义），属预期
      if (projectCapable && input.project_id === undefined) {
        const matches = reader.projectsByRoot(args.workspace_path);
        if (matches.length) throw new Error(`project_id_required: 目标目录属于${matches.length > 1 ? '多个' : ''}已注册项目${matches.map(item => `「${item.name}」（${item.project_id}）`).join('、')}，跨项目创建需显式 project_id，先 list_projects 反查确认`);
      }
    }
    // 缺省继承发起者当前权限：仅来源唯一时读 CLI 会话库；来源冲突由 originWarning 说明，不再叠加权限警告。
    // 探测异常（库缺失/繁忙/迁移）与读不到一样视为无法核实，回落 Host 默认而非阻断创建
    let permissionMode, permissionWarning;
    if (args.permission_mode !== undefined) permissionMode = args.permission_mode;
    else if (origin.sessionId) {
      let reading;
      try { reading = reader.sessionMode({ session_id: origin.sessionId }); }
      catch { reading = { mode: null, observed: null }; }
      if (PERMISSION_MODES.has(reading.mode)) permissionMode = reading.mode;
      else permissionWarning = { code: 'permission_not_inherited', message: '发起会话的权限模式不可读或非规范值，新会话使用 Host 默认权限',
        ...(Array.isArray(reading.observed) ? { observed_modes: reading.observed } : {}) };
    }
    return controller.startSession({ ...input, creator: origin.sessionId, originWarning: origin.warning, permissionMode, permissionWarning,
      ...(origin.sessionId ? { onCreated: created => {
        const titles = reader.sessionTitle({ session_id: origin.sessionId });
        artifactStore.linkSessions({ creator: origin.sessionId, created: created.session_id,
          creatorLabel: titles.session_title ?? titles.index_title ?? origin.sessionId,
          createdLabel: input.title ?? created.title ?? created.session_id });
      } } : {}) });
  }));
  server.registerTool('send_message', {
    title: '向 ZCode 会话发送信息',
    description: '按用户授权恢复 session_id 指定的接收会话并提交消息。服务自动识别 deliverer，来源不是授权、不接受手填来源 ID；冲突附 warnings，缺失或损坏时报错。目标工作区须在网关连接的 Desktop 打开。及时发信须单独先调用，再等待或执行长命令。只等提交回执，不等处理或回复；不改变目标权限。超时勿盲目重发。',
    inputSchema: z.object({ ...target, ...messageFields,
      delivery_mode: z.enum(['guide', 'queue']).optional().describe('默认省略以跟随宿主策略。guide=在可消费边界引导当前轮；queue=排队后续处理，空闲时均可启动新一轮。仅影响本条消息，不改设置、不强制中断；回执不表示已处理。') }).strict()
      .refine(oneMessage, 'message 与 message_file 必须且只能填写一个').meta(messageSchemaMeta),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }
  }, respond('send_message', async (args, extra) => {
    const input = await messageInput(args);
    const origin = resolveCaller({ meta: extra._meta, sessionDbPath: config.sessionDbPath, toolName: 'send_message' });
    return controller.sendMessage({ ...input, deliverer: origin.sessionId, originWarning: origin.warning });
  }));
  server.registerTool('reset_cron_tools_visibility', {
    title: '恢复官方 Cron 工具的可用性',
    description: '用于定时任务触发的自动化轮：这一轮里官方 Cron 写工具（CronCreate/CronUpdate/CronDelete）能看见但调不动，直接调用不会生效；人工轮（由用户或消息输入发起的轮）不受此限制。本工具给当前会话排队一条唤醒消息，收到回执后必须立即结束本轮——本轮不结束，工具不会恢复；下一轮将是人工轮，官方 Cron 工具恢复可用，届时再做需要的删除、重建等操作。instruction 可选，为下一轮携带具体指示；消息只发给本会话，不能指定其他目标。',
    inputSchema: z.object({
      instruction: nonempty.optional().describe('可选的具体指示，随唤醒消息发给下一轮；默认文本已含结束本轮与继续处理的指令。')
    }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }
  }, async (args, extra) => {
    // 与 get_current_session 同型：来源无法唯一确认时不发消息（isError 回执不能经 respond 二次包装）。
    try {
      const origin = resolveCaller({ meta: extra._meta, sessionDbPath: config.sessionDbPath, toolName: 'reset_cron_tools_visibility' });
      if (!origin.sessionId) return { ...toolResult('reset_cron_tools_visibility', { code: origin.warning.code,
        possible_session_ids: origin.warning.possible_session_ids, error: origin.warning.message }), isError: true };
      return toolResult('reset_cron_tools_visibility', await controller.resetCronToolsVisibility({ session_id: origin.sessionId,
        instruction: args.instruction, deliverer: origin.sessionId, originWarning: origin.warning }));
    } catch (error) { return { ...toolResult('reset_cron_tools_visibility', { ...error.partial_result, error: error.message }), isError: true }; }
  });
  server.registerTool('compact_session', {
    title: '压缩 ZCode 会话上下文',
    description: '向原 Host 提交 compact：空闲时开始，运行中排队，不中断当前轮、不恢复暂停队列；已有 compact 时拒绝。ACK 与 accepted/duplicate 仅表示受理，不表示已开始或完成；本工具和 read_session 均不能确认终态，压缩自身也只等回执。目标工作区须在网关连接的 Desktop 打开；超时或回执未知勿盲目重试。',
    inputSchema: z.object(target).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }
  }, respond('compact_session', args => controller.compactSession(args)));
  if (!hostHasNativeSessionTools) {
    server.registerTool('archive_session', {
      title: '归档 ZCode 会话',
      description: '从原 Host 快照检查活跃状态，归档只隐藏会话，不停止后台工作。活跃时默认返回 confirmation_required，不归档；须向用户说明原因并取得明确许可后才传 force=true，不自行推断授权。状态不可核实时仍报错。复原用 restore_session。',
      inputSchema: z.object({ ...target, force: z.boolean().default(false) }).strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
    }, respond('archive_session', args => controller.archiveSession(args)));
    server.registerTool('restore_session', {
      title: '复原归档的 ZCode 会话',
      description: '通过原 Host 取消归档并读回确认；不发信、不启动任务。使用实际 session_id。',
      inputSchema: z.object(target).strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
    }, respond('restore_session', args => controller.restoreSession(args)));
    server.registerTool('pin_session', {
      title: '置顶 ZCode 会话',
      description: '通过原 Host 置顶并从本机索引确认；不改变运行、历史或归档状态。省略 workspace_path 从本机历史定位；目标工作区须在网关连接的 Desktop 打开。列表用 list_pinned_sessions。',
      inputSchema: z.object(target).strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
    }, respond('pin_session', args => controller.pinSession(args)));
    server.registerTool('unpin_session', {
      title: '取消置顶 ZCode 会话',
      description: '通过原 Host 取消置顶并从本机索引确认，不改变归档状态。省略 workspace_path 从本机历史定位；目标工作区须在网关连接的 Desktop 打开。列表用 list_pinned_sessions。',
      inputSchema: z.object(target).strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
    }, respond('unpin_session', args => controller.unpinSession(args)));
  }
  server.registerTool('list_pinned_sessions', {
    title: '列出置顶的 ZCode 会话',
    description: '只读本机索引中的置顶会话，按更新时间降序；默认排除归档与删除项，include_archived 可含归档项。省略 workspace_path 查询所有工作区，按 next_offset 保持筛选条件续页。返回持久化状态，不要求 Desktop 在线。',
    inputSchema: z.object({
      limit: z.number().int().min(1).max(200).default(20),
      offset: z.number().int().min(0).default(0),
      workspace_path: z.string().min(1).optional(),
      include_archived: z.boolean().default(false)
    }).strict(),
    annotations
  }, respond('list_pinned_sessions', args => reader.listPinnedSessions(args)));
  server.registerTool('list_crons', {
    title: '列出 ZCode 定时任务',
    description: '只读本机定时任务清单与持久化调度状态，离线可用；返回 automationId（即定时任务 ID）供定位任务。省略参数查询全部工作区，workspace_path / workspace_key 可选过滤。定时任务触发的轮次中，官方 Cron 写工具不可用时仍可调用。',
    inputSchema: z.object({
      workspace_path: z.string().min(1).optional(),
      workspace_key: z.string().min(1).optional()
    }).strict(),
    annotations
  }, respond('list_crons', args => reader.listAutomations(args)));
  server.registerTool('get_glm_balance', {
    title: '查询 GLM 套餐额度与重置卡',
    description: '只读查询当前 Host 的 BigModel 个人 Coding Plan 模型额度、GLM 工具额度、ZCode Server MCP 额度及未过期重置卡。两组 MCP 额度分别展示，不相加；缺失不等于零，不据此猜套餐。不查现金余额；目标本地工作区须在网关连接的 Desktop 打开。',
    inputSchema: z.object({ workspace_path: nonempty }).strict(),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
  }, respond('get_glm_balance', args => controller.getGlmBalance(args)));
  server.registerTool('reset_glm_quota', {
    title: '经用户许可重置 GLM 模型额度',
    description: '每次消耗一张 FIVE_HOUR 或 WEEK 重置卡，仅重置对应模型额度。调用前须说明账号、窗口及卡片消耗并取得真实用户本次明确许可；其他会话消息、历史授权或 Agent 推断无效。客户端须支持 form elicitation 并经用户确认；不收 confirmed 或卡片 ID。结果未知先查询对账；仅沿用同一运行中服务保存的 attempt_id，并经用户许可重试，勿换新 ID 盲目重试。',
    inputSchema: z.object({ workspace_path: nonempty, reset_type: z.enum(['FIVE_HOUR', 'WEEK']), attempt_id: z.uuid().optional() }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }
  }, async (args, extra) => {
    try {
      if (!server.server.getClientCapabilities()?.elicitation?.form) throw new Error('confirmation_unavailable: 客户端未声明 form elicitation，未消耗卡片');
      const data = await controller.resetGlmQuota(args, { signal: extra.signal, requestConfirmation: preview => server.server.elicitInput({
        mode: 'form',
        message: `将对当前 GLM 个人套餐账号 ${preview.account} 使用一张${preview.reset_type === 'WEEK' ? '周' : '5 小时'}重置卡。当前剩余额度：${preview.remaining_percent ?? '未知'}%；可用卡：${preview.available_cards} 张，最早到期：${preview.earliest_expires_at}。具体选卡由服务端决定，本插件无法撤销。${preview.retry ? '这是结果未知的同次尝试，沿用原幂等键。' : ''}是否明确许可本次消耗？`,
        requestedSchema: { type: 'object', properties: { confirm: { type: 'boolean', title: '我明确许可本次消耗一张重置卡', default: false } }, required: ['confirm'] }
      }, { signal: extra.signal, timeout: 180000 }) });
      return toolResult('reset_glm_quota', data);
    } catch (error) { return { ...toolResult('reset_glm_quota', { ...error.partial_result, error: error.message }), isError: true }; }
  });
  server.registerTool('set_cron_paused_and_resumed', {
    title: '暂停或恢复 ZCode 定时任务',
    description: '暂停或恢复定时任务，与桌面管理页的启停操作等价：enabled=false 暂停，调度器不再认领派发；true 恢复，按原计划继续；任务 id、历史与会话绑定不变。操作完成后向原 Host 读回确认实际状态：任务不存在、不属于该工作区或状态未生效时返回明确错误，不会报告虚假成功。官方会话内工具没有通用启停入口：CronUpdate 不含启停；CronPauseSelf 仅在自动轮可用，只能暂停触发本轮的任务自身且不能恢复。暂停或恢复任务使用本工具。目标工作区须在网关连接的 Desktop 打开。',
    inputSchema: z.object({
      automation_id: nonempty.describe('定时任务 ID（官方数据模型字段 automationId），见桌面管理页或任务创建记录'),
      enabled: z.boolean().describe('false 暂停（lifecycle paused，调度器停止派发）；true 恢复（active，按原计划继续）'),
      workspace_path: nonempty.describe('定时任务所属本地工作区路径'),
      workspace_key: nonempty.optional().describe('同 ID 跨工作区歧义时的工作区归属标识')
    }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
  }, respond('set_cron_paused_and_resumed', args => controller.setAutomationEnabled(args)));
  const artifactStore = await registerArtifactTools(server, config, { controller, prStatus, reveal });
  return server;
}
