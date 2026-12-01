import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../server.mjs';
import { fixture } from './fixtures.mjs';
import { verifyArtifactMrStatus } from './artifact-page.browser.mjs';

// 按需运行：复用已有的 Playwright 和 Chromium，不访问真实仓库或登录态。
const { chromium } = createRequire(import.meta.url)(process.env.SUIAN_APP_MCP_PLAYWRIGHT_MODULE ?? 'playwright');

test('工件面板从 MR 快照起步，刷新到冲突，权限失败只清该 MR', async t => {
  const f = fixture(t);
  const pr = 'https://github.com/example/repo/pull/1';
  const mr = 'https://gitlab.example.org/apps/gitlab/team/subgroup/repo/-/merge_requests/42';
  let now = Date.UTC(2026, 10, 30), phase = 'merged';
  const server = await createMcpServer({ ...f, now: () => now, gitlabHosts: ['gitlab.example.org/apps/gitlab'],
    runGh: async () => JSON.stringify({ state: 'OPEN', additions: 12, deletions: 3 }),
    runGlab: async () => {
      if (phase === 'denied') throw new Error('fixture: access denied');
      return JSON.stringify(phase === 'merged' ? { state: 'merged' } : { state: 'opened', detailed_merge_status: 'conflict' });
    }
  });
  const client = new Client({ name: 'zcode', version: '3.15.1' }, { capabilities: {
    extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } }
  } });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st); await client.connect(ct);
  const call = (name, args) => client.callTool({ name, arguments: args, _meta: { session_id: 'sess_alpha' } });
  const written = await call('set_artifacts', { expected_revision: 0, upsert: [
    { kind: 'pr', ref: pr, label: '实现 PR', purpose: '查看 GitHub 审查结果' },
    { kind: 'pr', ref: mr, label: '实现 MR', purpose: '查看 GitLab 审查结果' }
  ] });
  assert.equal(written.isError, undefined);
  const seed = await call('get_pr_statuses', { refs: [pr, mr] });
  assert.equal(seed.structuredContent.statuses[mr].status, 'merged');
  const html = (await client.readResource({ uri: 'ui://suian-zcode-app-mcp/artifacts.html' })).contents[0].text;

  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 500 } });
  page.setDefaultTimeout(5000);
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  const gate = Promise.withResolvers();
  t.after(gate.resolve);
  await page.exposeFunction('fixtureCallTool', async (name, args) => {
    if (name === 'get_pr_statuses') await gate.promise;
    return call(name, args);
  });
  await page.addInitScript(() => { window.zcode = {
    theme: 'dark', subscribe() {}, ready() {}, callTool: window.fixtureCallTool, hostCapabilities: { openLinks: true }
  }; });
  const endpoint = 'http://artifact.fixture/';
  await page.route(endpoint, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
  await page.goto(endpoint);
  await verifyArtifactMrStatus(page, {
    releaseStatuses() { now += 100000; phase = 'conflict'; gate.resolve(); },
    denyMr() { now += 100000; phase = 'denied'; }
  });
  assert.deepEqual(pageErrors, []);
});
