import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as wire from '../vendor/conversation-wire.js';

// vendor/conversation-wire.js 的契约：评论状态流依赖的解码行为与来源清单自洽。
// 帧为手工构造，不经编码器；期望值来自 4.2.0 产物的实测（重建过程见 vendor-build/）。
const here = dirname(fileURLToPath(import.meta.url));
const vendorRoot = join(here, '..', 'vendor');
const {
  TopicWireFrameAssembler, conversationTopicFrameSchema, v4ConversationRowsRangeResultSchema,
  PROTOCOL_V4_LIMITS, encodeTopicWireFrames, measureTopicNotificationEnvelopeBytes,
} = wire;

const TOPIC = 'conversation/s1';
const userRow = (text, rowId = 1, extra = {}) => ({ rowId, turnId: `turn-${rowId}`, entityId: `message-${rowId}`, visibility: 'visible', createdAt: 1, createdAtSeq: rowId, kind: 'userInput', text, origin: 'realUser', ...extra });
const turnHeader = (rowId = 2, extra = {}) => ({ rowId, turnId: `turn-${rowId}`, createdAt: 1, createdAtSeq: rowId, kind: 'turnHeader', origin: 'userInput', state: 'completedSuccess', startedAt: 1, ...extra });
const dismissed = { at: 1, workIds: [], subagentIds: [], workflowRunIds: [] };
const baseSnapshot = (sessionId, rows = [], extra = {}) => ({
  protocolVersion: 1, sessionId, logEpoch: 'epoch', seq: rows.length, revision: rows.length,
  control: { phase: 'completedSuccess', sessionEnded: true, canStop: false, stopState: 'idle', stopTargetKind: 'unknown', activeWorks: [], lastError: null, apiRetry: null },
  availability: Object.fromEntries(['fork', 'compact', 'switchModelConfig', 'setFollowupMode', 'queueEdit', 'sendQueuedNow', 'pauseGoal', 'resumeGoal'].map(key => [key, { allowed: true }])),
  inputRouting: { mode: 'startNow' },
  config: { provider: 'fixture', model: 'fixture', thought: 'disabled', thoughtLevels: ['disabled'], followupMode: 'queue', mode: 'build', modelSelection: { providerId: 'fixture', modelId: 'fixture' }, planEnabled: false },
  usage: { contextWindow: null, cumulative: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } },
  queue: { items: [], autoDrain: true }, pendingInteractions: [], pendingCommands: [], backgroundWorks: [], goal: null, plan: null,
  rows: { window: rows.slice(-60), totalCount: rows.length, firstRowId: rows[0]?.rowId ?? 0 }, ...extra,
});
const quotes = count => Array.from({ length: count }, (_, index) => ({ text: `q${index}` }));

// 手工信封送入组装器：返回事件列表，故障事件以 fault:<故障码> 概括。
const accept = (label, payload, envelopeExtra) => new TopicWireFrameAssembler(conversationTopicFrameSchema).accept({
  wireVersion: 3, kind: 'complete', deliveryKind: 'initial', logicalFrameId: `id-${label}`, logicalFrameOrdinal: 1, topic: TOPIC,
  subscriptionId: 'sub', frame: { topic: TOPIC, subscriptionId: 'sub', fromSeq: 0, toSeq: 1, sentAt: 1, payload }, ...(envelopeExtra ?? {}),
});
const outcomes = events => events.map(event => (event.kind === 'fault' ? `fault:${event.fault.reasonCode}` : `complete:${event.frame.payload.kind}`));
const payloadOf = events => events.find(event => event.kind === 'complete')?.frame.payload;

// 三种输入通道：同一行分别经快照尾窗、分页结果 schema 与增量 row.appended 解码，返回事件概括与解码后的行。
const CHANNELS = {
  '快照尾窗': {
    accepted: ['complete:snapshot'], kinds: ['userInput', 'userInput', 'userInput'], texts: ['before', 'quoted', 'after'],
    run(row) {
      const snapshot = baseSnapshot('s1', [userRow('before', 1), row, userRow('after', row.rowId + 1)]);
      const events = accept('snapshot', { kind: 'snapshot', snapshot });
      return { events: outcomes(events), rows: payloadOf(events)?.snapshot.rows.window, quotedIndex: 1 };
    },
  },
  '分页结果': {
    accepted: ['complete:rowsRange'], kinds: ['userInput'], texts: ['quoted'],
    run(row) {
      const parsed = v4ConversationRowsRangeResultSchema.safeParse({ rows: [row], atSeq: 1, atRevision: 1, atLogEpoch: 'epoch', hasMore: false });
      return parsed.success
        ? { events: ['complete:rowsRange'], rows: parsed.data.rows, quotedIndex: 0 }
        : { events: [`fault:${parsed.error.issues.map(issue => issue.code).join(', ')}`], rows: undefined, quotedIndex: 0 };
    },
  },
  '增量 row.appended': {
    accepted: ['complete:deltas'], kinds: ['userInput'], texts: ['quoted'],
    run(row) {
      const events = accept('deltas', { kind: 'deltas', deltas: [{ op: 'row.appended', row }] });
      return { events: outcomes(events), rows: [payloadOf(events)?.deltas[0].row], quotedIndex: 0 };
    },
  },
};
const observe = ({ events, rows, quotedIndex }) => ({
  events,
  kinds: rows?.map(row => row.kind) ?? null,
  texts: rows?.map(row => row.text ?? null) ?? null,
  quotes: rows?.[quotedIndex]?.conversationQuotes?.map(quote => quote.text) ?? null,
});

for (const [count, label] of [[8, '旧上限内'], [9, '超过旧上限']]) {
  test(`userInput 行带 ${count} 条 conversationQuotes（${label}）在快照尾窗、分页结果、增量 row.appended 里都放行且文本保留`, () => {
    for (const [channel, { accepted, kinds, texts, run }] of Object.entries(CHANNELS)) {
      const quoteTexts = quotes(count).map(quote => quote.text);
      assert.deepEqual(observe(run(userRow('quoted', 2, { conversationQuotes: quotes(count) }))),
        { events: accepted, kinds, texts, quotes: quoteTexts }, channel);
    }
  });
}

const REJECTED = [
  ['闭集取新值', { kind: 'deltas', deltas: [{ op: 'state.updated', patch: { subagents: { revision: 1, childSessionIds: ['c1'], running: [{ childSessionId: 'c1', subagentType: 'g', title: 't', status: 'parked' }], endedTotal: 0 } } }] }, undefined, 'proto.frameAssemblyInvalidPayload'],
  ['物理信封多一个键', { kind: 'snapshot', snapshot: baseSnapshot('s1', [userRow('hello')]) }, { extraEnvelopeKey: 1 }, 'proto.frameAssemblyMetadataMismatch'],
  ['delta op 取闭集外新值', { kind: 'deltas', deltas: [{ op: 'row.newOp', row: userRow('x') }] }, undefined, 'proto.frameAssemblyInvalidPayload'],
];
for (const [label, payload, envelopeExtra, reasonCode] of REJECTED) {
  test(`反向对照仍被拒：${label} 整帧以 ${reasonCode} 拒收`, () => {
    const events = accept('reject', payload, envelopeExtra);
    assert.deepEqual(outcomes(events), [`fault:${reasonCode}`]);
  });
}

test('快照里的 4.2.0 新增可选字段与评论状态流依赖的字段原样保留，不被剥离', () => {
  const snapshot = baseSnapshot('s1', [
    userRow('hello', 1, { inputKind: 'sendText' }),
    turnHeader(2, { fileChanges: { version: 1, discontinuous: true, additions: 1, deletions: 2, files: 3, state: 'active' } }),
  ], {
    activityAvatarDismissed: dismissed,
    latestFileChanges: turnHeader(2, { fileChanges: { version: 1, discontinuous: false, additions: 1, deletions: 2, files: 3 } }),
    control: { phase: 'running', sessionEnded: false, canStop: true, stopState: 'stoppable', stopTargetKind: 'assistant', activeWorks: [{ kind: 'primaryTurn', clientId: 'client-1', startedAt: 1 }], lastError: null, apiRetry: null },
    backgroundWorks: [{ workId: 'w1', kind: 'bash', title: 't', status: 'running', startedAt: 1, parked: true, anchorRowId: null }],
    subagents: { revision: 1, childSessionIds: ['c1'], running: [{ childSessionId: 'c1', subagentType: 'general', title: 't', status: 'running', parked: true }], endedTotal: 1, ended: [{ childSessionId: 'c2', subagentType: 'general', title: 't', status: 'success' }] },
  });
  const parsed = payloadOf(accept('fields', { kind: 'snapshot', snapshot }))?.snapshot;
  assert.ok(parsed, '快照未放行');
  // 评论状态流读取的字段：会话忙闲判定与 userInput 正文。
  assert.equal(parsed.control.phase, 'running');
  assert.equal(parsed.control.activeWorks[0]?.kind, 'primaryTurn');
  assert.equal(parsed.control.stopState, 'stoppable');
  assert.equal(parsed.control.stopTargetKind, 'assistant');
  assert.equal(parsed.rows.window[0]?.kind, 'userInput');
  assert.equal(parsed.rows.window[0]?.text, 'hello');
  // 4.2.0 新增的可选字段。
  assert.equal(parsed.rows.window[0]?.inputKind, 'sendText');
  assert.equal(parsed.rows.window[1]?.fileChanges?.version, 1);
  assert.equal(parsed.rows.window[1]?.fileChanges?.discontinuous, true);
  assert.equal(parsed.rows.window[1]?.fileChanges?.state, 'active');
  assert.equal(parsed.control.activeWorks[0]?.clientId, 'client-1');
  assert.equal(parsed.backgroundWorks[0]?.parked, true);
  assert.deepEqual(parsed.activityAvatarDismissed, dismissed);
  assert.equal(parsed.latestFileChanges?.fileChanges?.version, 1);
  assert.equal(parsed.subagents.running[0]?.parked, true);
  assert.equal(parsed.subagents.ended[0]?.status, 'success');
});

test('增量帧里的 4.2.0 新增可选字段与 userInput 文本原样保留', () => {
  const deltas = [
    { op: 'state.updated', patch: { activityAvatarDismissed: dismissed, latestFileChanges: turnHeader(2, { fileChanges: { version: 1, discontinuous: true, additions: 1, deletions: 2, files: 3 } }) } },
    { op: 'row.appended', row: userRow('world', 3, { inputKind: 'sendText' }) },
  ];
  const payload = payloadOf(accept('fields-delta', { kind: 'deltas', deltas }));
  assert.ok(payload, '增量帧未放行');
  assert.deepEqual(Object.keys(payload.deltas[0].patch).sort(), ['activityAvatarDismissed', 'latestFileChanges']);
  assert.deepEqual(payload.deltas[0].patch.activityAvatarDismissed, dismissed);
  assert.equal(payload.deltas[1].row.kind, 'userInput');
  assert.equal(payload.deltas[1].row.text, 'world');
  assert.equal(payload.deltas[1].row.inputKind, 'sendText');
});

test('分页结果里的 4.2.0 新增可选字段与 userInput 文本原样保留', () => {
  const parsed = v4ConversationRowsRangeResultSchema.safeParse({
    rows: [userRow('hello', 1, { inputKind: 'sendText' }), turnHeader(2, { fileChanges: { version: 2, discontinuous: true, additions: 1, deletions: 0, files: 1 } })],
    atSeq: 2, atRevision: 2, atLogEpoch: 'epoch', hasMore: false,
  });
  assert.equal(parsed.success, true, JSON.stringify(parsed.error?.issues));
  assert.deepEqual(parsed.data.rows.map(row => row.kind), ['userInput', 'turnHeader']);
  assert.equal(parsed.data.rows[0].text, 'hello');
  assert.equal(parsed.data.rows[0].inputKind, 'sendText');
  assert.equal(parsed.data.rows[1].fileChanges?.version, 2);
  assert.equal(parsed.data.rows[1].fileChanges?.discontinuous, true);
  assert.equal(parsed.data.hasMore, false);
});

test('导出面：六个契约导出齐全且类型正确，装配预算常量不变', () => {
  assert.deepEqual(Object.keys(wire).sort(), ['PROTOCOL_V4_LIMITS', 'TopicWireFrameAssembler', 'conversationTopicFrameSchema', 'encodeTopicWireFrames', 'measureTopicNotificationEnvelopeBytes', 'v4ConversationRowsRangeResultSchema']);
  assert.equal(typeof TopicWireFrameAssembler, 'function');
  assert.equal(typeof encodeTopicWireFrames, 'function');
  assert.equal(typeof measureTopicNotificationEnvelopeBytes, 'function');
  for (const schema of [conversationTopicFrameSchema, v4ConversationRowsRangeResultSchema]) {
    assert.equal(typeof schema?.safeParse, 'function');
  }
  assert.equal(PROTOCOL_V4_LIMITS.logicalFrameAssemblyMaxFragments, 1024);
  assert.equal(PROTOCOL_V4_LIMITS.logicalFrameAssemblyMaxStagedBytes, 32 * 1024 * 1024);
});

// 产物与清单在 LF 与 CRLF 检出下都按 LF 字节比较。
const normalizeLf = buffer => Buffer.from(buffer.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');
const sha256 = buffer => createHash('sha256').update(buffer).digest('hex');

test('清单自洽：输入按 git blob 口径登记，产物摘要与 banner 提交号对得上', async () => {
  const manifest = JSON.parse(normalizeLf(await readFile(join(vendorRoot, 'conversation-wire.sources.json'))).toString('utf8'));
  const artifact = normalizeLf(await readFile(join(vendorRoot, 'conversation-wire.js')));
  const keys = Object.keys(manifest.inputs ?? {});
  const problems = [];
  if (!/^[0-9a-f]{40}$/.test(manifest.ref ?? '')) problems.push('ref 不是 40 位十六进制提交号');
  if (keys.length < 56) problems.push(`输入数 ${keys.length} 少于 56`);
  if (!keys.includes('packages/shared/src/media-preview.ts')) problems.push('缺少 4.2.0 新增输入 media-preview.ts');
  for (const key of keys) {
    const entry = manifest.inputs[key];
    if (!/^[0-9a-f]{40}$/.test(entry?.gitBlobSha1 ?? '')) problems.push(`${key} 的 gitBlobSha1 不是 40 位十六进制`);
    if (!/^[0-9a-f]{64}$/.test(entry?.sha256 ?? '')) problems.push(`${key} 的 sha256 不是 64 位十六进制`);
    if (!Number.isInteger(entry?.bytes) || entry.bytes <= 0) problems.push(`${key} 的 bytes 不是正整数`);
  }
  if (sha256(artifact) !== manifest.outputSha256) problems.push('产物的 SHA-256 与清单 outputSha256 不一致');
  if (artifact.length !== manifest.outputBytes) problems.push(`产物 ${artifact.length} 字节与清单 outputBytes ${manifest.outputBytes} 不一致`);
  const bannerRef = /^\/\/ Generated from zai-org\/ZCode ([0-9a-f]{40});/.exec(artifact.toString('utf8').slice(0, 256))?.[1];
  if (bannerRef !== manifest.ref) problems.push(`banner 提交号 ${bannerRef ?? '缺失'} 与清单 ref 不一致`);
  if (manifest.build?.sourceVerified !== 'git') problems.push('清单没有记为经 Git 核实（build.sourceVerified 应为 git）');
  if (JSON.stringify([...(manifest.entryExports ?? [])].sort()) !== JSON.stringify(Object.keys(wire).sort())) problems.push('清单 entryExports 与导出面不一致');
  assert.deepEqual(problems, []);
});
