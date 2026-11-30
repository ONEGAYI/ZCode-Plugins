import { spawn } from 'node:child_process';

const GH_FIELDS = 'state,isDraft,mergeable,additions,deletions';
const ISSUE_FIELDS = 'state,comments';

/** 保留原 GitHub 查询范围，不按工作区 Git remote 猜测服务。 */
function isGitHubRef(ref) {
  try {
    const host = new URL(ref).hostname.toLowerCase();
    return host === 'github.com' || host === 'www.github.com';
  } catch { return false; }
}

const gitLabMrPath = /^\/(\w[\w.-]*(?:\/\w[\w.-]*)+)\/-\/merge_requests\/([1-9]\d*)(?:\/|$)/;

function gitLabBasePaths(entries) {
  if (!Array.isArray(entries)) return;
  const hostname = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/i;
  const paths = new Map([['gitlab.com', '']]);
  for (const entry of entries) {
    if (typeof entry !== 'string') return;
    const [name, ...segments] = entry.trim().replace(/\/$/, '').split('/');
    if (!hostname.test(name) || segments.some(segment => !/^[\w.-]+$/.test(segment) || segment === '.' || segment === '..')) return;
    const host = name.toLowerCase(), path = segments.length ? '/' + segments.join('/') : '';
    if (paths.has(host) && paths.get(host) !== path) return;
    paths.set(host, path);
  }
  return paths;
}

/** GitLab 只接受已知实例上的项目 MR 链接；不把查询参数或片段交给 CLI。 */
export function createGitLabMrResolver(gitlabHosts = []) {
  const paths = gitLabBasePaths(gitlabHosts);
  return ref => {
    const url = URL.parse(ref);
    if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) return;
    const host = url.hostname, basePath = host === 'gitlab.com' ? '' : paths?.get(host);
    if (basePath === undefined) {
      if (!paths && gitLabMrPath.test(url.pathname)) return {
        error: 'mr_status_invalid_config: gitlabHosts 格式有误；填写域名或域名加部署子路径，不填协议、端口或凭证'
      };
      return;
    }
    if (!url.pathname.startsWith(basePath + '/')) return;
    const match = gitLabMrPath.exec(url.pathname.slice(basePath.length));
    if (!match) return;
    // URL.port 将显式默认端口归一为空；非默认网页端口不能复用只按域名选择的 glab 实例。
    if (url.port) return { error: 'mr_status_unsupported_port: GitLab MR 链接使用非默认网页端口，保留链接但不查询状态' };
    return { host, project: match[1], iid: match[2], cacheKey: JSON.stringify(['mr', ref, basePath]) };
  };
}

/**
 * gh 字段归并为五种展示状态。优先级：merged、closed > conflict（mergeable=CONFLICTING）> draft > open；
 * 字段缺失或未知（mergeable=UNKNOWN/BLACKED 等）不升级为冲突，回落开放。
 */
export function mergePrStatus({ state, isDraft, mergeable } = {}) {
  const value = input => String(input ?? '').toUpperCase();
  if (value(state) === 'MERGED') return 'merged';
  if (value(state) === 'CLOSED') return 'closed';
  if (value(mergeable) === 'CONFLICTING') return 'conflict';
  if (isDraft === true) return 'draft';
  return 'open';
}

/** gh issue view 的 state 只有 OPEN/CLOSED；缺失或未知值不臆断关闭，回落开放。 */
export function mergeIssueState(state) {
  return String(state ?? '').toUpperCase() === 'CLOSED' ? 'closed' : 'open';
}

function gitLabSnapshot(data) {
  if (!['opened', 'merged', 'closed'].includes(data?.state)) throw new Error('GitLab 未返回可用的 MR 状态');
  // 有详细状态时以它为准；旧版 GitLab 未提供该字段时才使用 has_conflicts。
  const conflict = data.detailed_merge_status === 'conflict' || (!data.detailed_merge_status && data.has_conflicts === true);
  return { provider: 'gitlab', status: mergePrStatus({
    state: data.state, isDraft: data.draft ?? data.work_in_progress, mergeable: conflict ? 'CONFLICTING' : undefined
  }) };
}

/**
 * gh issue view --json comments 实际返回完整评论对象数组（不含主帖，实测 149 条无截断），
 * 归并为评论条数；兼容数字形态原样透传。
 */
function countIssueComments(comments) {
  return Array.isArray(comments) ? comments.length : comments;
}

/** 沿用本机 CLI 环境与登录态；glab 的 stderr 可能含调试请求头，不捕获也不回显。 */
function runCliProcess(cli, args, { signal }) {
  return new Promise((resolve, reject) => {
    let stdout = '', stderr = '', settled = false;
    let child;
    const isGlab = cli === 'glab';
    try {
      child = spawn(cli, args, {
        stdio: ['ignore', 'pipe', isGlab ? 'ignore' : 'pipe'], windowsHide: true, signal,
        // 后台查询只消费无色 JSON，不触发遥测或查版本更新；登录与连接参数不变。
        env: isGlab ? { ...process.env, GLAB_COLOR: 'never', GLAB_SEND_TELEMETRY: 'false', GLAB_CHECK_UPDATE: 'false' } : undefined
      });
    }
    catch (error) { reject(error); return; }
    const finish = error => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve(stdout);
    };
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr?.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.on('error', finish);
    child.on('close', code => finish(code === 0 ? undefined
      : Object.assign(new Error(stderr.trim() || `${cli} 退出码 ${code}`), { exitCode: code })));
  });
}
const runGhProcess = (args, options) => runCliProcess('gh', args, options);
const runGlabProcess = (args, options) => runCliProcess('glab', args, options);

/**
 * 面板专用状态拉取服务：per-ref 缓存带成功时间戳；正式服务注入工件库缓存，新鲜期内不起子进程。
 * GitHub PR/议题和 GitLab MR 共用缓存、超时与出错分类；各自使用本机 gh / glab。
 * 超时沿用旧数据并标记 stale（stale_reason=timeout），无旧数据按出错处理；CLI 失败清空该 ref
 * 缓存并返回逐条 error。拉取只在面板标准刷新时机经 get_pr_statuses 到达，模型侧 get_artifacts 不经过本模块。
 */
export function createArtifactStatusService({
  runGh = runGhProcess, runGlab = runGlabProcess, gitlabHosts,
  resolveGitLabMr = createGitLabMrResolver(gitlabHosts),
  now = Date.now, timeoutMs = 5000, freshMs = 60000, maxConcurrent = 6, cache = new Map()
} = {}) {
  const inFlight = new Map(); // 与持久化缓存使用同一查询键；超时结果不入库

  const github = {
    pr: {
      fields: GH_FIELDS, code: 'pr_status', cli: 'gh', run: runGh,
      build: data => ({ status: mergePrStatus(data), additions: data.additions, deletions: data.deletions })
    },
    issue: {
      fields: ISSUE_FIELDS, code: 'issue_status', cli: 'gh', run: runGh,
      build: data => ({ state: mergeIssueState(data.state), comments: countIssueComments(data.comments) })
    }
  };
  const gitlab = { cli: 'glab', run: runGlab, code: 'mr_status', build: gitLabSnapshot };

  function requestFor(ref, kind) {
    if (isGitHubRef(ref)) {
      const spec = github[kind];
      return { spec, cacheKey: JSON.stringify([kind, ref]), args: [kind, 'view', ref, '--json', spec.fields] };
    }
    const mr = kind === 'pr' && resolveGitLabMr(ref);
    if (mr?.error) return mr;
    if (mr) return { spec: gitlab, cacheKey: mr.cacheKey, args: ['api', '--hostname', mr.host, '--method', 'GET',
      `projects/${encodeURIComponent(mr.project)}/merge_requests/${mr.iid}`] };
    return { error: kind === 'pr'
      ? 'pr_status_not_github: 仅查询 GitHub PR 与已配置实例的 GitLab MR；自建实例请核对 gitlabHosts'
      : 'issue_status_not_github: 仅支持 GitHub 议题链接，非 GitHub 引用不拉取' };
  }

  function fetchOne({ cacheKey: key, spec, args }) {
    if (inFlight.has(key)) return inFlight.get(key);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const attempt = (async () => {
      let status;
      try {
        const stdout = await spec.run(args, { signal: controller.signal });
        let data;
        try { data = JSON.parse(stdout); }
        catch { throw new Error(`${spec.cli} 返回的不是有效 JSON`); }
        status = spec.build(data);
      } catch (error) {
        if (controller.signal.aborted) {
          // 超时：有旧数据沿用（标记 stale），没有则按出错处理
          const cached = cache.get(key);
          if (cached) return { ...cached, stale: true, stale_reason: 'timeout' };
          return { error: `${spec.code}_timeout: 拉取超时（${timeoutMs}ms）且没有可沿用的旧数据` };
        }
        cache.delete(key);
        if (spec.cli === 'gh') return { error: `gh_failed: ${error.message}` };
        return { error: error?.code === 'ENOENT'
          ? 'glab_failed: 未找到 glab，请确保 ZCode 可从 PATH 找到它'
          : 'glab_failed: 无法读取 GitLab MR 状态，请检查 glab 登录、项目权限和连接' };
      }
      const snapshot = { ...status, fetched_at: now() };
      cache.set(key, snapshot);
      return snapshot;
    })().finally(() => { clearTimeout(timer); inFlight.delete(key); });
    inFlight.set(key, attempt);
    return attempt;
  }

  async function resolveRef(request) {
    const cached = cache.get(request.cacheKey);
    if (cached && now() - cached.fetched_at < freshMs) return cached;
    return fetchOne(request);
  }

  async function fetchBatch(refs, kind) {
    const statuses = new Map();
    const queue = [];
    for (const ref of new Set(refs)) {
      const request = requestFor(ref, kind);
      if (request.error) statuses.set(ref, request);
      else queue.push([ref, request]);
    }
    let cursor = 0;
    const worker = async () => {
      while (cursor < queue.length) {
        const [ref, request] = queue[cursor++];
        statuses.set(ref, await resolveRef(request));
      }
    };
    await Promise.all(Array.from({ length: Math.min(maxConcurrent, queue.length) }, worker));
    return Object.fromEntries(statuses);
  }

  return {
    /** 批量拉取 PR/MR 状态：逐 ref 返回，单条失败不影响其它条目；结果键保持输入 ref 原样。 */
    async fetchStatuses(refs) { return fetchBatch(refs, 'pr'); },
    /** 批量拉取议题状态与评论数，机制与 PR 一致；state 为 open/closed，comments 不含主帖。 */
    async fetchIssueStatuses(refs) { return fetchBatch(refs, 'issue'); }
  };
}
