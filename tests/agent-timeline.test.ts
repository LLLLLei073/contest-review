import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTimeline,
  cardTraces,
  messageSegments,
  segmentsFromEvents,
  type RunTimeline,
} from '../src/agent/timeline';
import type { AgentEvent, AgentRecord } from '../shared/agent-domain';

type Message = Extract<AgentRecord, { kind: 'message' }>;
type Artifact = Extract<AgentRecord, { kind: 'artifact' }>;

function message(overrides: Partial<Message> = {}): Message {
  return {
    kind: 'message',
    id: 'm1',
    sessionId: 's1',
    role: 'assistant',
    content: '已读取今日题单。',
    citations: [],
    tools: [],
    segments: [],
    limited: false,
    createdAt: '2026-12-12T10:00:01.000Z',
    ...overrides,
  };
}

function artifact(overrides: Partial<Artifact> = {}): Artifact {
  return {
    kind: 'artifact',
    id: 'a1',
    sessionId: 's1',
    artifactKind: 'training-day',
    version: 1,
    title: '今日题单',
    payload: {},
    summary: '今天要复习 3 道题',
    createdAt: '2026-12-12T10:00:00.000Z',
    ...overrides,
  };
}

function run(events: AgentEvent[], overrides: Partial<RunTimeline> = {}): RunTimeline {
  return { id: 'r1', createdAt: '2026-12-12T10:00:00.000Z', events, ...overrides };
}

test('工具轨迹按事件到达顺序切分，与正文交错', () => {
  const events: AgentEvent[] = [
    { type: 'tool-start', name: '学习概况', seq: 1, args: 'a1' },
    { type: 'tool-end', name: '学习概况', text: '已读取学习概况', seq: 1, args: 'a1' },
    { type: 'text', text: '先看概况。' },
    { type: 'tool-start', name: '计划预览', seq: 2, args: 'b1' },
    { type: 'tool-end', name: '计划预览', text: '已预览未来题单', seq: 2, args: 'b1' },
    { type: 'text', text: '再排计划。' },
  ];
  const segments = segmentsFromEvents(events);
  assert.deepEqual(
    segments.map((s) => [s.kind, s.kind === 'tool' ? s.name : s.text]),
    [
      ['tool', '学习概况'],
      ['text', '先看概况。'],
      ['tool', '计划预览'],
      ['text', '再排计划。'],
    ],
  );
});

test('tool-start 不生成轨迹段：同一次调用只显示一行', () => {
  const segments = segmentsFromEvents([
    { type: 'tool-start', name: '学习概况', seq: 1, args: 'a1' },
    { type: 'tool-end', name: '学习概况', text: '已读取学习概况', seq: 1, args: 'a1' },
  ]);
  assert.equal(segments.length, 1);
  assert.equal(segments[0].kind, 'tool');
});

test('同工具同参数只保留一条轨迹：缓存命中不该显示两遍', () => {
  const segments = segmentsFromEvents([
    { type: 'tool-end', name: '月度报告', text: '已读取月度报告 2026-11', seq: 1, args: 'm1' },
    { type: 'tool-end', name: '月度报告', text: '已读取月度报告 2026-11', seq: 2, args: 'm1' },
  ]);
  assert.equal(segments.length, 1);
});

test('不同参数的同名工具各保留一条：读不同月份是合法调用', () => {
  const segments = segmentsFromEvents([
    { type: 'tool-end', name: '月度报告', text: '已读取月度报告 2026-11', seq: 1, args: 'm1' },
    { type: 'tool-end', name: '月度报告', text: '已读取月度报告 2026-12', seq: 2, args: 'm2' },
  ]);
  assert.equal(segments.length, 2);
  assert.deepEqual(
    segments.map((s) => s.summary),
    ['已读取月度报告 2026-11', '已读取月度报告 2026-12'],
  );
});

test('「已达本轮工具调用上限」不生成轨迹段', () => {
  const segments = segmentsFromEvents([
    { type: 'tool-end', name: '学习概况', text: '已达本轮工具调用上限', seq: 1, args: 'a1' },
  ]);
  assert.equal(segments.length, 0);
});

test('工具执行失败仍保留一行轨迹：用户要看到失败', () => {
  const segments = segmentsFromEvents([
    { type: 'tool-end', name: '题目资料', text: '题目不存在', seq: 1, args: 'x1' },
  ]);
  assert.equal(segments.length, 1);
  assert.equal(segments[0].summary, '题目不存在');
});

test('新消息用自身 segments：顺序与事件流一致', () => {
  const record = message({
    segments: [
      { kind: 'tool', name: '学习概况', summary: '已读取学习概况', seq: 1, args: 'a1' },
      { kind: 'text', text: '这是回答。' },
    ],
  });
  const segments = messageSegments(record, [], 0);
  assert.deepEqual(
    segments.map((s) => s.kind),
    ['tool', 'text'],
  );
});

test('旧消息没有 segments 时按事件流复原顺序', () => {
  const record = message({ content: '先看概况。' });
  const events: AgentEvent[] = [
    { type: 'tool-end', name: '学习概况', text: '已读取学习概况', seq: 1, args: 'a1' },
    { type: 'text', text: '先看概况。' },
  ];
  const segments = messageSegments(record, [run(events)], 0);
  assert.deepEqual(
    segments.map((s) => s.kind),
    ['tool', 'text'],
  );
});

test('旧消息既无 segments 也无事件流时回落到「正文 + 轨迹在下方」', () => {
  const record = message({
    content: '这是正文。',
    tools: [{ name: '学习概况', summary: '已读取学习概况' }],
  });
  const segments = messageSegments(record, [], 0);
  assert.deepEqual(
    segments.map((s) => s.kind),
    ['text', 'tool'],
  );
  assert.equal(segments[0].text, '这是正文。');
});

test('正文段拼接等于消息 content：两处内容不会走偏', () => {
  const content = '第一段。第二段。';
  const record = message({
    content,
    segments: [
      { kind: 'text', text: '第一段。' },
      { kind: 'tool', name: '学习概况', summary: '已读取学习概况' },
      { kind: 'text', text: '第二段。' },
    ],
  });
  const joined = record.segments
    .filter((s) => s.kind === 'text')
    .map((s) => s.text ?? '')
    .join('');
  assert.equal(joined, content);
});

test('用户消息只显示自己的话：不借用那一轮的运行事件', () => {
  const user = message({
    role: 'user',
    content: '这周该练什么？',
    runId: 'r1',
    createdAt: '2026-12-12T10:00:00.000Z',
  });
  const events: AgentEvent[] = [
    { type: 'text', text: '我先看一下你的学习记录。' },
    { type: 'tool-end', name: '学习概况', text: '已读取学习概况', seq: 1, args: 'a1' },
  ];
  assert.deepEqual(messageSegments(user, [run(events)], 0), [{ kind: 'text', text: '这周该练什么？' }]);
});

test('时间线里用户消息的分段不会带上那一轮的工具轨迹', () => {
  const records: AgentRecord[] = [
    message({
      id: 'u1',
      role: 'user',
      content: '这周该练什么？',
      runId: 'r1',
      createdAt: '2026-12-12T10:00:00.000Z',
    }),
    message({ id: 'm1', createdAt: '2026-12-12T10:00:01.000Z' }),
  ];
  const events: AgentEvent[] = [
    { type: 'tool-end', name: '学习概况', text: '已读取学习概况', seq: 1, args: 'a1' },
  ];
  const { segments } = buildTimeline(records, [run(events)], []);
  assert.deepEqual(segments.get('u1'), [{ kind: 'text', text: '这周该练什么？' }]);
});

test('历史会话没有 runId 时按时间配对：这一轮不会拿到下一轮的工具轨迹', () => {
  // 两轮对话，助手消息都没有 runId（老记录），运行各有各的时间。
  const records: AgentRecord[] = [
    message({ id: 'u0', role: 'user', content: '第一问', createdAt: '2026-12-12T10:00:00.000Z' }),
    message({ id: 'a0', content: '第一答', createdAt: '2026-12-12T10:00:05.000Z' }),
    message({ id: 'u1', role: 'user', content: '第二问', createdAt: '2026-12-12T10:01:00.000Z' }),
    message({ id: 'a1', content: '第二答', createdAt: '2026-12-12T10:01:05.000Z' }),
  ];
  const runs: RunTimeline[] = [
    run([{ type: 'tool-end', name: '学习概况', text: '第一轮的概况', seq: 1, args: 'a1' }], {
      id: 'r0',
      createdAt: '2026-12-12T10:00:01.000Z',
    }),
    run([{ type: 'tool-end', name: '月度报告', text: '第二轮的报告', seq: 1, args: 'b1' }], {
      id: 'r1',
      createdAt: '2026-12-12T10:01:01.000Z',
    }),
  ];
  const { segments } = buildTimeline(records, runs, []);
  assert.equal(segments.get('a0')?.[0]?.name, '学习概况');
  assert.equal(segments.get('a1')?.[0]?.name, '月度报告');
});

test('本轮新产生的卡片先不单独成行：生成中同一批工具会显示两遍', () => {
  // 这一轮的卡片已经以「生成中的轨迹」出现了一次，
  // 再单独成行就会在界面上显示两遍；本轮结束时由助手消息的轨迹接手。
  const artifacts = [
    artifact({ id: 'a1', runId: 'r1', createdAt: '2026-12-12T10:00:03.000Z' }),
    artifact({ id: 'a2', runId: 'r1', createdAt: '2026-12-12T10:00:04.000Z' }),
  ];
  // 本轮收到的卡片：先藏起来（按 id 判断，不看时钟）。
  assert.equal(cardTraces(artifacts, [], ['a1', 'a2']).length, 0);
  // 别的卡片（旧的直调产物 / 旧会话遗留）：照常显示。
  const older = [artifact({ id: 'a0', createdAt: '2026-12-12T09:00:00.000Z' })];
  assert.equal(cardTraces(older, [], ['a1', 'a2']).length, 1);
});

test('时间线按时间排列消息与卡片', () => {
  const records: AgentRecord[] = [
    message({ id: 'm2', role: 'user', content: '问题', createdAt: '2026-12-12T10:00:02.000Z' }),
    message({ id: 'm1', createdAt: '2026-12-12T10:00:01.000Z' }),
  ];
  const { items } = buildTimeline(records, [], []);
  assert.deepEqual(
    items.map((i) => i.record.id),
    ['m1', 'm2'],
  );
});

test('助手消息自带轨迹时，它产生的卡片不再单独成行', () => {
  const records: Message[] = [
    message({
      id: 'm1',
      runId: 'r1',
      segments: [{ kind: 'tool', name: '数据中心', summary: '总通过 186 题' }],
    }),
  ];
  const cards = [artifact({ id: 'a1', runId: 'r1', summary: '总通过 186 题' })];
  assert.equal(cardTraces(cards, records).length, 0);
});

test('直调产物单独成行，且今日题单只保留最新一张', () => {
  const cards = [
    artifact({ id: 'a1', artifactKind: 'training-day', createdAt: '2026-12-12T09:00:00.000Z' }),
    artifact({ id: 'a2', artifactKind: 'training-day', createdAt: '2026-12-12T10:00:00.000Z' }),
    artifact({ id: 'a3', artifactKind: 'insights', createdAt: '2026-12-12T10:00:00.000Z' }),
  ];
  const kept = cardTraces(cards, []);
  assert.deepEqual(kept.map((a) => a.id).sort(), ['a2', 'a3']);
});
