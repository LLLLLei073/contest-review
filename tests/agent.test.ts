import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../server/store.js';
import { buildApp } from '../server/app.js';
import { AgentService } from '../shared/agent-service.js';
import { AiReviewer, type FetchLike } from '../shared/ai-review.js';
import { LearningService } from '../shared/learning-service.js';
import { ASTRA_PERSONA } from '../shared/astra-model.js';
import type { AgentRecord, AgentEvent } from '../shared/agent-domain.js';
import { agentNamespace } from '../shared/agent-domain.js';
import { localDay } from '../shared/core-store.js';
type Request = { messages: { role: string; content: string }[]; tools?: { function: { name: string } }[] };
function fixture(
  respond: (body: Request) => unknown | Promise<unknown> = () => ({
    role: 'assistant',
    content: '一起把思路梳理清楚。',
  }),
) {
  const store = new Store(':memory:');
  store.activate('astra');
  const key = store.manualProblem('astra', {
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
    const b = JSON.parse((init as { body: string }).body);
    requests.push(b);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        id: 'chat-' + requests.length,
        object: 'chat.completion',
        created: 1,
        model: 'fixture',
        choices: [{ index: 0, finish_reason: 'stop', message: await respond(b) }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }),
    };
  };
  return { store, key, fetch, requests, service: new AgentService(store, fetch) };
}
async function session(service: AgentService, context: unknown = { kind: 'general' }) {
  return (await service.route('sessions', 'POST', { context })) as Extract<AgentRecord, { kind: 'session' }>;
}
async function run(service: AgentService, id: string, message = '你好', requestId = crypto.randomUUID()) {
  const events: AgentEvent[] = [];
  for await (const e of service.run({ sessionId: id, message, requestId })) events.push(e);
  return events;
}
test('ReAct tool loop, persona, request deduplication and account isolation', async () => {
  const f = fixture((b) =>
    b.messages.at(-1)?.role === 'tool'
      ? { role: 'assistant', content: '已根据真实证据查询学习进度。' }
      : {
          role: 'assistant',
          content: '',
          tool_calls: [
            { id: 'call-1', type: 'function', function: { name: 'learning_snapshot', arguments: '{}' } },
          ],
        },
  );
  try {
    const s = await session(f.service),
      id = crypto.randomUUID();
    const events = await run(f.service, s.id, '我的学习进度如何？', id);
    assert.equal(events.at(-1)?.type, 'complete');
    assert.ok(events.some((e) => e.type === 'tool-start'));
    assert.ok(events.some((e) => e.type === 'text'));
    assert.match(JSON.stringify(f.requests[0].messages[0].content), /星澪/);
    assert.equal(f.requests.length, 2);
    assert.ok(f.requests[0].tools?.some((t) => t.function.name === 'propose_change'));
    await run(f.service, s.id, '我的学习进度如何？', id);
    assert.equal(f.requests.length, 2);
    f.store.activate('other');
    assert.deepEqual(await f.service.route('sessions', 'GET'), []);
    await assert.rejects(() => run(f.service, s.id), /会话不存在/);
  } finally {
    f.store.close();
  }
});
test('explicit long term memory is manageable, can be disabled and survives backup', async () => {
  const f = fixture();
  try {
    const s = await session(f.service);
    await run(f.service, s.id, '请记住：我更喜欢先讲直觉再讲证明');
    let memories = (await f.service.route('memories', 'GET')) as Extract<AgentRecord, { kind: 'memory' }>[];
    assert.equal(memories.length, 1);
    await f.service.route('memory', 'PUT', { id: memories[0].id, content: '先讲直觉' });
    await f.service.route('settings', 'PUT', { memory: false, proactive: false });
    await run(f.service, s.id, '请记住：另一个目标');
    memories = (await f.service.route('memories', 'GET')) as typeof memories;
    assert.equal(memories.length, 1);
    const b = f.store.backup();
    assert.equal(b.version, 13);
    f.store.restore(b);
    assert.equal(((await f.service.route('memories', 'GET')) as typeof memories)[0].content, '先讲直觉');
    await f.service.route('memory', 'DELETE', { id: memories[0].id });
    assert.deepEqual(await f.service.route('memories', 'GET'), []);
    assert.ok(ASTRA_PERSONA.includes('AI 回答不是学习证据'));
  } finally {
    f.store.close();
  }
});
test('review proposals require approval, revalidate data and execute only once', async () => {
  let key = '';
  const f = fixture((b) =>
    b.messages.at(-1)?.role === 'tool'
      ? { role: 'assistant', content: '已准备具体变更，等待确认。' }
      : {
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              id: 'change',
              type: 'function',
              function: {
                name: 'propose_change',
                arguments: JSON.stringify({
                  action: 'review',
                  input: { problemKey: key, patch: { rootCause: '二分边界' } },
                }),
              },
            },
          ],
        },
  );
  key = f.key;
  try {
    const s = await session(f.service);
    await run(f.service, s.id);
    const p = f.service.records().find((r) => r.kind === 'proposal');
    assert.ok(p && p.kind === 'proposal');
    assert.equal(f.store.review('astra', key).rootCause, '');
    assert.match(p.preview, /修改前/);
    assert.match(p.preview, /二分边界/);
    await f.service.decide({ id: p.id, approve: true });
    assert.equal(f.store.review('astra', key).rootCause, '二分边界');
    const at = f.store.review('astra', key).firstReflectionAt;
    await f.service.decide({ id: p.id, approve: true });
    assert.equal(f.store.review('astra', key).firstReflectionAt, at);
    await run(f.service, s.id);
    const second = f.service
      .records()
      .filter((r) => r.kind === 'proposal')
      .at(-1)!;
    f.store.saveReview('astra', key, { ...f.store.review('astra', key), solution: '用户新增的笔记' });
    await assert.rejects(() => f.service.decide({ id: second.id, approve: true }), /数据已变化/);
  } finally {
    f.store.close();
  }
});
test('problem assistance records hints, progress queries do not, restored proposals expire', async () => {
  const f = fixture();
  try {
    const s = await session(f.service, { kind: 'problem', problemKey: f.key });
    await run(f.service, s.id, '我的经验等级进度？');
    assert.equal(f.store.externalAll('learning-source:astra').length, 0);
    await run(f.service, s.id, '这道题的边界应该怎么思考？');
    assert.ok(f.store.externalAll<{ kind: string }>('learning-source:astra').some((r) => r.kind === 'hint'));
    const r = f.service.records().find((x) => x.kind === 'run')!;
    f.store.externalPut(f.service.namespace(), 'pending', {
      kind: 'proposal',
      id: 'pending',
      runId: r.id,
      sessionId: s.id,
      action: 'delete',
      input: { id: 'x' },
      preview: 'x',
      fingerprint: 'x',
      xcpc: '',
      status: 'pending',
      createdAt: new Date().toISOString(),
    });
    const b = f.store.backup();
    f.store.restore(b);
    assert.equal(
      (f.service.records().find((x) => x.id === 'pending') as { status: string }).status,
      'expired',
    );
    const bad = f.store.backup();
    bad.external!.push({
      namespace: agentNamespace('intruder', ''),
      key: 'settings',
      value: { kind: 'settings', id: 'settings', memory: true, proactive: false },
    });
    assert.throws(() => f.store.restore(bad), /账号组合/);
  } finally {
    f.store.close();
  }
});
test('capability probe detects unsupported models without affecting learning state', async () => {
  const f = fixture();
  try {
    const result = await new AiReviewer(f.fetch).capabilities({
      baseUrl: 'https://fixture.invalid/v1',
      apiKey: 'test',
      model: 'fixture',
    });
    assert.equal(result.toolCalling, false);
    assert.match(result.message, /结构化任务/);
    assert.equal(f.service.records().length, 0);
  } finally {
    f.store.close();
  }
});
test('native streaming API and browser service share the event contract', async () => {
  const f = fixture();
  const { app } = await buildApp(f.store, undefined, { aiFetch: f.fetch });
  try {
    const headers = { 'X-Review-App': '1' };
    const created = await app.inject({
      method: 'POST',
      url: '/api/agent/sessions',
      headers,
      payload: { context: { kind: 'general' } },
    });
    assert.equal(created.statusCode, 200);
    const result = await app.inject({
      method: 'POST',
      url: '/api/agent/run',
      headers,
      payload: { sessionId: created.json().id, requestId: crypto.randomUUID(), message: '你好' },
    });
    assert.equal(result.statusCode, 200);
    assert.match(String(result.headers['content-type']), /ndjson/);
    const events = result.body
      .trim()
      .split('\n')
      .map((x) => JSON.parse(x));
    assert.equal(events.at(-1).type, 'complete');
  } finally {
    await app.close();
    f.store.close();
  }
});
test('cancelling a pending model call retains the user message and does not save an answer', async () => {
  let release: (v: unknown) => void = () => {};
  const f = fixture(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  try {
    const s = await session(f.service);
    const pending = run(f.service, s.id, '你好');
    while (!f.requests.length) await new Promise((resolve) => setTimeout(resolve, 1));
    await assert.rejects(() => run(f.service, s.id, '另一条消息'), /正在生成/);
    await f.service.route('cancel', 'POST', { sessionId: s.id });
    release({ role: 'assistant', content: '不应保存' });
    const events = await pending;
    assert.equal(events.at(-1)?.type, 'error');
    assert.equal(f.service.records().filter((r) => r.kind === 'message' && r.role === 'assistant').length, 0);
    assert.equal(
      (f.service.records().find((r) => r.kind === 'run') as { status: string }).status,
      'cancelled',
    );
  } finally {
    f.store.close();
  }
});
test('account switch while awaiting a model result cannot save to the new account', async () => {
  let release: (v: unknown) => void = () => {};
  const f = fixture(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  try {
    const s = await session(f.service);
    const pending = run(f.service, s.id);
    while (!f.requests.length) await new Promise((resolve) => setTimeout(resolve, 1));
    f.store.activate('new_owner');
    release({ role: 'assistant', content: '旧账号的内容' });
    await pending;
    assert.deepEqual(f.service.records(), []);
  } finally {
    f.store.close();
  }
});
test('proactive advice is opt in, deduplicated, dismissible and limited to two daily requests', async () => {
  const f = fixture();
  try {
    assert.equal(await f.service.suggest({}), null);
    assert.equal(f.requests.length, 0);
    await f.service.route('settings', 'PUT', { memory: true, proactive: true });
    const first = await f.service.suggest({});
    assert.ok(first);
    await f.service.suggest({});
    assert.equal(f.requests.length, 1);
    await f.service.route('dismiss', 'POST', { id: first.id });
    assert.equal(await f.service.suggest({}), null);
    f.store.saveReview('astra', f.key, { ...f.store.review('astra', f.key), rootCause: '第一次变化' });
    assert.ok(await f.service.suggest({}));
    f.store.saveReview('astra', f.key, { ...f.store.review('astra', f.key), rootCause: '第二次变化' });
    assert.equal(await f.service.suggest({}), null);
    assert.equal(f.requests.length, 2);
  } finally {
    f.store.close();
  }
});
test('model call limit stops repeated tool requests and still ends with an answer', async () => {
  // 模型一直要工具；只有在请求里没有 tools 时才肯写正文。
  const f = fixture((b) =>
    b.tools?.length
      ? {
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              id: crypto.randomUUID(),
              type: 'function',
              function: { name: 'learning_snapshot', arguments: '{}' },
            },
          ],
        }
      : { role: 'assistant', content: '已根据已经读取的学习记录给出结论。' },
  );
  try {
    const s = await session(f.service);
    const events = await run(f.service, s.id);
    // 预算与轮次都是闸门，不是死刑：这一轮仍然要有回答。
    assert.equal(events.at(-1)?.type, 'complete');
    assert.ok(f.requests.length <= 9);
    const message = f.service.records().find((r) => r.kind === 'message' && r.role === 'assistant');
    assert.ok(message && message.kind === 'message');
    assert.match(message.content, /已经读取的学习记录/);
  } finally {
    f.store.close();
  }
});

test('tool budget exhaustion refuses new tools but still delivers an answer', async () => {
  // 每次三个新工具调用：缓存不命中，工具预算会在第 13 次被拒。
  let round = 0;
  const f = fixture((b) => {
    if (!b.tools?.length) return { role: 'assistant', content: '已用现有数据给出结论。' };
    return {
      role: 'assistant',
      content: '',
      tool_calls: [0, 1, 2].map(() => {
        round++;
        return {
          id: 'call-' + round,
          type: 'function',
          function: { name: 'learning_snapshot', arguments: JSON.stringify({ round }) },
        };
      }),
    };
  });
  try {
    const s = await session(f.service);
    const events = await run(f.service, s.id, '总结一下我的情况');
    assert.equal(events.at(-1)?.type, 'complete');
    assert.ok(!events.some((e) => e.type === 'error'));
    const message = f.service.records().find((r) => r.kind === 'message' && r.role === 'assistant');
    assert.ok(message && message.kind === 'message');
    // 触到上限要如实记录：回答基于已读取的数据，不假装读全了。
    assert.equal(message.limited, true);
    assert.ok(message.tools.length > 0);
    assert.equal(message.tools[0].name, '学习概况');
    // 模型收到过「不要再调用工具」的提示，而不是一句无出处的报错。
    const refusal = f.requests
      .flatMap((r) => r.messages)
      .find((m) => m.role === 'tool' && m.content.includes('本轮工具调用次数已达上限'));
    assert.ok(refusal, '预算耗尽时应告知模型不要再调用工具');
  } finally {
    f.store.close();
  }
});

test('conversation records persist: sessions are titled, counted, renamable and keep tool traces', async () => {
  const f = fixture((b) =>
    b.messages.at(-1)?.role === 'tool'
      ? { role: 'assistant', content: '已按真实记录给出结论。' }
      : {
          role: 'assistant',
          content: '',
          tool_calls: [
            { id: 'snapshot', type: 'function', function: { name: 'learning_snapshot', arguments: '{}' } },
          ],
        },
  );
  try {
    const s = await session(f.service);
    await run(f.service, s.id, '帮我看看这周的训练安排');
    const list = (await f.service.route('sessions', 'GET')) as (Extract<AgentRecord, { kind: 'session' }> & {
      messageCount?: number;
      lastActivityAt?: string;
    })[];
    const target = list.find((x) => x.id === s.id)!;
    // 首条用户消息给会话起名：历史列表要能一眼认出这段对话。
    assert.match(target.title, /帮我看看这周的训练安排/);
    assert.equal(target.messageCount, 2);
    assert.ok(target.lastActivityAt);
    const renamed = (await f.service.route('session', 'PUT', {
      id: s.id,
      title: '本周安排',
    })) as Extract<AgentRecord, { kind: 'session' }>;
    assert.equal(renamed.title, '本周安排');
    // 工具轨迹随消息落库：刷新后对话里仍能看到调用过什么。
    const message = f.service.records().find((r) => r.kind === 'message' && r.role === 'assistant');
    assert.ok(message && message.kind === 'message');
    assert.equal(message.tools.length, 1);
    assert.equal(message.tools[0].name, '学习概况');
  } finally {
    f.store.close();
  }
});

test('同一轮里重复请求同一工具只显示一条轨迹', async () => {
  // 模型连着两次要同一个工具、同一组参数：服务端复用结果，
  // 但对话里不该出现两条一模一样的轨迹。
  let toolRounds = 0;
  const f = fixture((b) => {
    if (b.messages.at(-1)?.role === 'tool') return { role: 'assistant', content: '已给出结论。' };
    toolRounds++;
    return {
      role: 'assistant',
      content: '',
      tool_calls: [
        {
          id: 'call-' + toolRounds,
          type: 'function',
          function: { name: 'learning_snapshot', arguments: '{}' },
        },
      ],
    };
  });
  try {
    const s = await session(f.service);
    await run(f.service, s.id, '再看一次');
    const message = f.service.records().find((r) => r.kind === 'message' && r.role === 'assistant');
    assert.ok(message && message.kind === 'message');
    // 轨迹只有一条：缓存命中不再新增轨迹行。
    assert.equal(message.tools.length, 1);
    assert.equal(message.tools[0].name, '学习概况');
    // 分段序列里也只有一条工具段。
    const toolSegments = message.segments.filter((s) => s.kind === 'tool');
    assert.equal(toolSegments.length, 1);
  } finally {
    f.store.close();
  }
});

test('工具轨迹与正文按真实顺序交错写入 segments', async () => {
  const f = fixture((b) =>
    b.messages.at(-1)?.role === 'tool'
      ? { role: 'assistant', content: '这是基于真实记录的回答。' }
      : {
          role: 'assistant',
          content: '',
          tool_calls: [
            { id: 'call-1', type: 'function', function: { name: 'learning_snapshot', arguments: '{}' } },
          ],
        },
  );
  try {
    const s = await session(f.service);
    await run(f.service, s.id, '我的进度如何');
    const message = f.service.records().find((r) => r.kind === 'message' && r.role === 'assistant');
    assert.ok(message && message.kind === 'message');
    // 工具调用发生在回答之前：轨迹段应在正文段之前。
    const kinds = message.segments.map((x) => x.kind);
    assert.equal(kinds[0], 'tool');
    assert.ok(kinds.includes('text'));
    // 正文段拼接等于 content：两处内容不会走偏。
    const joined = message.segments
      .filter((x) => x.kind === 'text')
      .map((x) => x.text ?? '')
      .join('');
    assert.equal(joined, message.content);
    // 消息带上 runId：能与事件流对上。
    assert.ok(message.runId);
  } finally {
    f.store.close();
  }
});

test('timeline 接口返回该会话的有序事件流', async () => {
  const f = fixture((b) =>
    b.messages.at(-1)?.role === 'tool'
      ? { role: 'assistant', content: '已给出结论。' }
      : {
          role: 'assistant',
          content: '',
          tool_calls: [
            { id: 'call-1', type: 'function', function: { name: 'learning_snapshot', arguments: '{}' } },
          ],
        },
  );
  try {
    const s = await session(f.service);
    await run(f.service, s.id, '查一下');
    const stream = (await f.service.route('timeline', 'GET', {}, { sessionId: s.id })) as {
      id: string;
      events: AgentEvent[];
    }[];
    assert.equal(stream.length, 1);
    // 事件流里能看到工具调用与正文，顺序即发生顺序。
    assert.ok(stream[0].events.some((e) => e.type === 'tool-end'));
    assert.ok(stream[0].events.some((e) => e.type === 'text'));
  } finally {
    f.store.close();
  }
});

test('同名工具读不同来源时摘要可区分，不会看起来像重复调用', async () => {
  // 模型先后读「全部来源」与「Codeforces」的数据中心：
  // 两次都是合法调用，但摘要必须能区分，否则像重复调用。
  const sources = ['all', 'cf'];
  let index = 0;
  const f = fixture((b) => {
    const toolResults = b.messages.filter((m: { role: string }) => m.role === 'tool');
    if (toolResults.length >= sources.length) return { role: 'assistant', content: '已给出结论。' };
    const source = sources[index++];
    return {
      role: 'assistant',
      content: '',
      tool_calls: [
        {
          id: 'stats-' + index,
          type: 'function',
          function: { name: 'training_stats', arguments: JSON.stringify({ source }) },
        },
      ],
    };
  });
  try {
    const s = await session(f.service);
    await run(f.service, s.id, '看看数据中心');
    const message = f.service.records().find((r) => r.kind === 'message' && r.role === 'assistant');
    assert.ok(message && message.kind === 'message');
    // 两次调用都留下轨迹（参数不同，是合法调用）。
    assert.equal(message.tools.length, 2);
    const summaries = message.tools.map((t) => t.summary ?? '');
    assert.notEqual(summaries[0], summaries[1]);
  } finally {
    f.store.close();
  }
});
test('同一轮里错题检索按不同状态各查一次：摘要能看出差在哪', async () => {
  // 两次都是合法调用，但摘要必须能区分，否则用户会当成重复调用。
  const statuses = ['pending', 'reviewing'];
  let index = 0;
  const f = fixture((b) => {
    const toolResults = b.messages.filter((m: { role: string }) => m.role === 'tool');
    if (toolResults.length >= statuses.length) return { role: 'assistant', content: '已给出结论。' };
    const status = statuses[index++];
    return {
      role: 'assistant',
      content: '',
      tool_calls: [
        {
          id: 'wrong-' + index,
          type: 'function',
          function: { name: 'problem_query', arguments: JSON.stringify({ status }) },
        },
      ],
    };
  });
  try {
    const s = await session(f.service);
    await run(f.service, s.id, '查一下错题');
    const message = f.service.records().find((r) => r.kind === 'message' && r.role === 'assistant');
    assert.ok(message && message.kind === 'message');
    assert.equal(message.tools.length, 2);
    const summaries = message.tools.map((t) => t.summary ?? '');
    assert.notEqual(summaries[0], summaries[1]);
    // 区分标记放在前面：界面只显示摘要开头 60 字。
    assert.match(summaries[0], /^状态 /);
    assert.match(summaries[1], /^状态 /);
  } finally {
    f.store.close();
  }
});
test('hint evidence is separate for two problems in the same Beijing day and attempt session', async () => {
  const f = fixture();
  try {
    const second = f.store.manualProblem('astra', {
      contestId: 9501,
      index: 'A',
      name: '另一题',
      tags: ['math'],
      rating: 1000,
    });
    const a = await session(f.service, { kind: 'problem', problemKey: f.key }),
      b = await session(f.service, { kind: 'problem', problemKey: second });
    await run(f.service, a.id, '请讲讲思路');
    await run(f.service, b.id, '请讲讲思路');
    assert.equal(
      f.store.externalAll<{ kind: string }>('learning-source:astra').filter((r) => r.kind === 'hint').length,
      2,
    );
  } finally {
    f.store.close();
  }
});
test('future plan approval applies the exact generated preview without another model request', async () => {
  const f = fixture((b) => {
    if (!b.tools) {
      const data = JSON.parse(b.messages[1].content) as { candidates: { key: string }[] };
      return {
        role: 'assistant',
        content: JSON.stringify({
          keys: data.candidates
            .slice(0, 5)
            .map((p) => p.key)
            .reverse(),
          reason: '保持目标覆盖，复核边界',
        }),
      };
    }
    return b.messages.at(-1)?.role === 'tool'
      ? { role: 'assistant', content: '未来题单方案已准备好，等待确认。' }
      : {
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              id: 'plan',
              type: 'function',
              function: { name: 'propose_change', arguments: JSON.stringify({ action: 'agent', input: {} }) },
            },
          ],
        };
  });
  try {
    f.store.enrich(
      'astra',
      [],
      [],
      Array.from({ length: 30 }, (_, i) => ({
        contestId: 9600 + i,
        index: 'A',
        key: 9600 + i + ':A',
        name: '新知' + i,
        rating: 1200,
        tags: ['math'],
      })),
    );
    const tomorrow = new Date(Date.now() + 86400000);
    f.store.saveWeeklyGoal({ mode: 'focus', categories: ['数学'] }, tomorrow);
    f.store.combinedTrainingDay(tomorrow);
    const keys = () => f.store.combinedTrainingDay(tomorrow).newProblems.map((p) => p.key);
    const before = keys(),
      s = await session(f.service);
    await run(f.service, s.id, '请调整未来题单');
    const p = f.service.records().find((r) => r.kind === 'proposal');
    assert.ok(p && p.kind === 'proposal');
    assert.deepEqual(keys(), before);
    const planned = (p.input.revision as { after: { newKeys: string[] } }).after.newKeys;
    const count = f.requests.length;
    await f.service.decide({ id: p.id, approve: true });
    assert.deepEqual(keys(), planned);
    assert.equal(f.requests.length, count);
    assert.equal(localDay(tomorrow), (p.input.revision as { date: string }).date);
  } finally {
    f.store.close();
  }
});

test('bad planning_preview arguments are repaired in the tool layer instead of English rejection', async () => {
  const f = fixture((b) =>
    b.messages.at(-1)?.role === 'tool'
      ? { role: 'assistant', content: '已基于真实计划数据完成预览。' }
      : {
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              id: 'plan-1',
              type: 'function',
              function: { name: 'planning_preview', arguments: '{"date":"明天","budget":"60"}' },
            },
          ],
        },
  );
  try {
    const s = await session(f.service);
    const events = await run(f.service, s.id, '帮我看看明天的计划');
    assert.equal(events.at(-1)?.type, 'complete');
    assert.ok(events.some((e) => e.type === 'tool-start' && e.name === '未来计划预览'));
    assert.ok(!events.some((e) => e.type === 'error'));
    const toolRound = f.requests[1].messages.find((m) => m.role === 'tool');
    assert.ok(toolRound, '工具结果应回传给模型');
    assert.ok(!String(toolRound.content).includes('did not match expected schema'));
  } finally {
    f.store.close();
  }
});

test('double encoded tool input is unwrapped once and unparseable input fails with a Chinese error', async () => {
  const inner = JSON.stringify({ mode: 'focus', categories: ['数学'] });
  const f = fixture((b) =>
    b.messages.at(-1)?.role === 'tool'
      ? { role: 'assistant', content: '周目标调整方案已生成，等待你确认。' }
      : {
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              id: 'weekly-1',
              type: 'function',
              function: {
                name: 'propose_change',
                arguments: JSON.stringify({ action: 'weekly', input: inner }),
              },
            },
          ],
        },
  );
  try {
    const s = await session(f.service);
    const events = await run(f.service, s.id, '把本周目标调成数学');
    assert.equal(events.at(-1)?.type, 'complete');
    assert.ok(
      events.some((e) => e.type === 'proposal'),
      '双重编码的 input 应解开后正常生成提案',
    );
  } finally {
    f.store.close();
  }
  const broken = fixture((b) =>
    b.messages.at(-1)?.role === 'tool'
      ? { role: 'assistant', content: '参数有误，我基于已有信息说明。' }
      : {
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              id: 'weekly-2',
              type: 'function',
              function: {
                name: 'propose_change',
                arguments: JSON.stringify({ action: 'weekly', input: 'not-json' }),
              },
            },
          ],
        },
  );
  try {
    const s = await session(broken.service);
    const events = await run(broken.service, s.id, '调整周目标');
    assert.equal(events.at(-1)?.type, 'complete');
    const end = events.find((e) => e.type === 'tool-end' && e.name === '操作方案');
    assert.ok(end && 'text' in end && String(end.text).includes('input 需要是一个 JSON 对象'));
    const toolRound = broken.requests[1].messages.find((m) => m.role === 'tool');
    assert.ok(toolRound && String(toolRound.content).includes('请直接基于已获取的信息回答'));
    assert.ok(!String(toolRound.content).includes('did not match expected schema'));
  } finally {
    broken.store.close();
  }
});
test('skill context validates the card id and grounds answers in skill-tree progress', async () => {
  const f = fixture();
  try {
    // 未知知识点拒绝建会话。
    await assert.rejects(session(f.service, { kind: 'skill', skillId: 'missing-card' }), /知识点不存在/);
    // 合法知识点：会话创建成功，上下文带 skillId。
    const s = await session(f.service, { kind: 'skill', skillId: 'binary-search' });
    assert.equal(s.context.kind, 'skill');
    assert.equal(s.context.skillId, 'binary-search');
    // 对话可进行（接地数据不阻断），且技能树讨论不误记为提示工具使用。
    const events = await run(f.service, s.id, '请结合我的掌握进度讲解二分答案。');
    assert.ok(events.some((e) => e.type === 'text'));
    assert.equal(f.store.externalAll('learning-source:astra').length, 0);
  } finally {
    f.store.close();
  }
});
test('skill sessions inject confirmed user templates as grounding data', async () => {
  const f = fixture();
  try {
    // 模板入库走 AI 审核：用固定通过的审核响应驱动 AiReviewer。
    const reviewAi = new AiReviewer(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                verdict: 'approved',
                explanation: '审核通过：二分模板正确。',
                problems: [],
                suggestions: [],
              }),
            },
          },
        ],
      }),
    }));
    const learning = new LearningService(f.store, reviewAi);
    const draft = await learning.saveTemplate({
      title: '二分答案 upper_bound 模板',
      language: 'cpp',
      content:
        '```cpp\nwhile (lo < hi) { int mid = (lo + hi + 1) / 2; if (check(mid)) lo = mid; else hi = mid - 1; }\n```',
      knowledgeIds: ['binary-search'],
      confirmed: false,
    });
    // 未确认草稿不进入接地。
    let s = await session(f.service, { kind: 'skill', skillId: 'binary-search' });
    await run(f.service, s.id, '结合我的模板讲讲二分。');
    assert.ok(!JSON.stringify(f.requests.at(-1)!.messages[0].content).includes('upper_bound 模板'));
    await learning.saveTemplate({
      id: draft.id,
      title: '二分答案 upper_bound 模板',
      language: 'cpp',
      content:
        '```cpp\nwhile (lo < hi) { int mid = (lo + hi + 1) / 2; if (check(mid)) lo = mid; else hi = mid - 1; }\n```',
      knowledgeIds: ['binary-search'],
      confirmed: true,
    });
    s = await session(f.service, { kind: 'skill', skillId: 'binary-search' });
    await run(f.service, s.id, '结合我的模板讲讲二分。');
    const system = JSON.stringify(f.requests.at(-1)!.messages[0].content);
    assert.match(system, /二分答案 upper_bound 模板/);
    assert.match(system, /check\(mid\)/);
    // 模板接地是只读数据，不产生提示使用记录。
    assert.equal(f.store.externalAll('learning-source:astra').length, 0);
  } finally {
    f.store.close();
  }
});
