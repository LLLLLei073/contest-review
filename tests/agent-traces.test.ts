import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legacyTraceArtifacts } from '../src/agent/legacy-traces';
import type { AgentRecord } from '../shared/agent-domain';

type Artifact = Extract<AgentRecord, { kind: 'artifact' }>;
type Message = Extract<AgentRecord, { kind: 'message' }>;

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

test('旧会话里的模型轮次卡片补一行轨迹，不凭空消失', () => {
  const rows = legacyTraceArtifacts([artifact({ runId: 'r1' })], [message()]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, 'a1');
});

test('新消息的轨迹已经覆盖同一张卡时不再重复补', () => {
  const rows = legacyTraceArtifacts(
    [artifact({ runId: 'r1', summary: '今天要复习 3 道题（已补充两处说明）' })],
    [message({ tools: [{ name: 'home_briefing', summary: '今天要复习 3 道题' }] })],
  );
  assert.equal(rows.length, 0);
});

test('直调工具的卡片不由这条规则处理', () => {
  const rows = legacyTraceArtifacts([artifact({ id: 'a2', runId: undefined })], [message()]);
  assert.equal(rows.length, 0);
});

test('没有摘要的旧卡片也要留成一行轨迹', () => {
  const rows = legacyTraceArtifacts([artifact({ id: 'a3', runId: 'r3', summary: '' })], [message()]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, 'a3');
});

test('不同卡片的摘要互不覆盖，各自补一行', () => {
  const rows = legacyTraceArtifacts(
    [
      artifact({ id: 'a4', runId: 'r4', summary: '今天要复习 3 道题' }),
      artifact({ id: 'a5', runId: 'r5', summary: '数据中心：本周新题 12 道' }),
    ],
    [message({ tools: [{ name: 'home_briefing', summary: '今天要复习 3 道题' }] })],
  );
  assert.deepEqual(
    rows.map((r) => r.id),
    ['a5'],
  );
});
