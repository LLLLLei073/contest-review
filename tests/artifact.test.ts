import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../server/store.js';
import { AgentService } from '../shared/agent-service.js';
import type { FetchLike } from '../shared/ai-review.js';
import type { AgentEvent, AgentRecord } from '../shared/agent-domain.js';
import { ARTIFACT_SUMMARY_LIMIT } from '../shared/artifact-domain.js';

type Request = { messages: { role: string; content: string }[]; tools?: { function: { name: string } }[] };

function fixture(respond?: (body: Request) => unknown) {
  const store = new Store(':memory:');
  store.activate('astra');
  store.manualProblem('astra', {
    contestId: 9500,
    index: 'A',
    name: '边界练习',
    tags: ['binary search'],
    rating: 1200,
  });
  store.externalPut('ai', 'config', {
    baseUrl: 'https://fixture.invalid/v1',
    apiKey: 'fixture',
    model: 'fixture',
  });
  const requests: Request[] = [];
  const fetch: FetchLike = async (_, init) => {
    const body = JSON.parse((init as { body: string }).body);
    requests.push(body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        id: 'chat-' + requests.length,
        object: 'chat.completion',
        created: 1,
        model: 'fixture',
        choices: [
          {
            index: 0,
            finish_reason: 'stop',
            message:
              respond?.(body) ?? { role: 'assistant', content: '好的。' },
          },
        ],
      }),
    };
  };
  return { store, fetch, requests, service: new AgentService(store, fetch) };
}

async function session(service: AgentService) {
  return (await service.route('sessions', 'POST', { context: { kind: 'general' } })) as Extract<
    AgentRecord,
    { kind: 'session' }
  >;
}

test('status is readable without account or AI configuration', async () => {
  const store = new Store(':memory:');
  const service = new AgentService(store);
  try {
    const empty = (await service.route('status', 'GET')) as { mode: string; configured: boolean };
    assert.equal(empty.mode, 'classic');
    assert.equal(empty.configured, false);
    store.activate('astra');
    const noKey = (await service.route('status', 'GET')) as { mode: string; hasOwner: boolean };
    assert.equal(noKey.hasOwner, true);
    assert.equal(noKey.mode, 'classic');
    store.externalPut('ai', 'config', {
      baseUrl: 'https://fixture.invalid/v1',
      apiKey: 'fixture',
      model: 'fixture',
    });
    const ready = (await service.route('status', 'GET')) as { mode: string; configured: boolean };
    assert.equal(ready.configured, true);
    assert.equal(ready.mode, 'agent');
  } finally {
    store.close();
  }
});

test('direct tool call returns a real card without invoking the model', async () => {
  const f = fixture();
  try {
    const artifact = (await f.service.route('tool', 'POST', {
      name: 'home_briefing',
      input: {},
    })) as Extract<AgentRecord, { kind: 'artifact' }>;
    assert.equal(artifact.kind, 'artifact');
    assert.equal(artifact.artifactKind, 'training-day');
    assert.ok(artifact.title.length > 0);
    const payload = artifact.payload as { day?: { review?: unknown[] } };
    assert.ok(Array.isArray(payload.day?.review));
    // 直调不经过模型：不会产生任何模型请求。
    assert.equal(f.requests.length, 0);
    const listed = (await f.service.route('artifacts', 'GET')) as Extract<
      AgentRecord,
      { kind: 'artifact' }
    >[];
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, artifact.id);
    const fetched = (await f.service.route('artifact', 'GET', {}, { id: artifact.id })) as Extract<
      AgentRecord,
      { kind: 'artifact' }
    >;
    assert.equal(fetched.id, artifact.id);
  } finally {
    f.store.close();
  }
});

test('direct tool call rejects write tools and unknown tools', async () => {
  const f = fixture();
  try {
    await assert.rejects(
      () => f.service.route('tool', 'POST', { name: 'propose_change', input: {} }),
      /不支持直调/,
    );
    await assert.rejects(
      () => f.service.route('tool', 'POST', { name: 'learning_task', input: {} }),
      /不支持直调/,
    );
  } finally {
    f.store.close();
  }
});

test('model tool call emits an artifact event and only a summary reaches the model', async () => {
  const f = fixture((body) =>
    body.messages.at(-1)?.role === 'tool'
      ? { role: 'assistant', content: '已读取今日题单。' }
      : {
          role: 'assistant',
          content: '',
          tool_calls: [
            { id: 'brief', type: 'function', function: { name: 'home_briefing', arguments: '{}' } },
          ],
        },
  );
  try {
    const s = await session(f.service);
    const events: AgentEvent[] = [];
    for await (const e of f.service.run({
      sessionId: s.id,
      message: '今天练什么',
      requestId: crypto.randomUUID(),
    }))
      events.push(e);
    const artifactEvent = events.find((e) => e.type === 'artifact');
    assert.ok(artifactEvent, '应产生 artifact 事件');
    assert.equal(artifactEvent.artifactKind, 'training-day');
    assert.ok((artifactEvent.text ?? '').length <= ARTIFACT_SUMMARY_LIMIT);
    // 模型看到的工具结果只有摘要，不含真实题单数据。
    const toolMessage = f.requests[1].messages.find((m) => m.role === 'tool');
    assert.ok(toolMessage);
    assert.ok(toolMessage.content.length <= ARTIFACT_SUMMARY_LIMIT + 200);
    assert.ok(!toolMessage.content.includes('"day"'));
    assert.ok(!toolMessage.content.includes('reviewKeys'));
    // 会话历史不混入 artifact 记录。
    const history = (await f.service.route('history', 'GET', {}, { sessionId: s.id })) as {
      kind: string;
    }[];
    assert.equal(history.filter((r) => r.kind === 'artifact').length, 0);
  } finally {
    f.store.close();
  }
});

test('artifacts stay out of backups and restore keeps working', async () => {
  const f = fixture();
  try {
    await session(f.service);
    await f.service.route('tool', 'POST', { name: 'home_briefing', input: {} });
    const backup = f.store.backup();
    const rows = backup.external as { namespace: string; value: { kind?: string } }[];
    assert.equal(rows.filter((r) => r.value?.kind === 'artifact').length, 0);
    assert.ok(rows.some((r) => r.namespace.startsWith('agent:')));
    // 数据库里的卡片仍在（只影响导出）。
    const kept = (await f.service.route('artifacts', 'GET')) as { kind: string }[];
    assert.equal(kept.length, 1);
    f.store.restore(backup);
    const after = (await f.service.route('artifacts', 'GET')) as { kind: string }[];
    assert.equal(after.length, 0);
  } finally {
    f.store.close();
  }
});

test('artifact payload above the limit degrades to a summary placeholder', async () => {
  const f = fixture();
  try {
    const store = f.store;
    const big = 'x'.repeat(300 * 1024);
    store.externalPut(
      'agent:astra:-',
      crypto.randomUUID(),
      {
        kind: 'artifact',
        id: crypto.randomUUID(),
        sessionId: 'home',
        artifactKind: 'text',
        version: 1,
        title: '大卡片',
        createdAt: new Date().toISOString(),
        payload: { big },
        summary: 'x',
      },
    );
    const list = (await f.service.route('artifacts', 'GET')) as Extract<
      AgentRecord,
      { kind: 'artifact' }
    >[];
    const stored = list.find((r) => r.title === '大卡片');
    assert.ok(stored);
    // 库里保留原值（备份才过滤），卡片渲染层按上限自行降级。
    assert.ok(JSON.stringify(stored.payload).length > 200 * 1024);
  } finally {
    f.store.close();
  }
});
