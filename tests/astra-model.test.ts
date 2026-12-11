import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { agentTool, runReAct } from '../shared/astra-model.js';
import { AgentService } from '../shared/agent-service.js';
import { Store } from '../server/store.js';
import type { FetchLike } from '../shared/ai-review.js';
import type { AgentEvent } from '../shared/agent-domain.js';

const config = { baseUrl: 'https://fixture.invalid/v1', apiKey: 'fixture', model: 'fixture-model' };

// 生产路径不注入 fetch，走 SSE 流式补全；设置里的能力探测走非流式。
// 两条路径的请求体必须同样带 model，否则「设置检测通过、运行时 400」。
test('生产流式请求体带 model 与 stream，且不显式发送 tool_choice', async () => {
  const bodies: Record<string, unknown>[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
    bodies.push(JSON.parse(String(init?.body)));
    const chunk = 'data: ' + JSON.stringify({ choices: [{ delta: { content: '好' } }] }) + '\n\n';
    return new Response(chunk + 'data: [DONE]\n\n', {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    });
  }) as typeof fetch;
  try {
    const updates: { type: string; text?: string }[] = [];
    for await (const update of runReAct(config, {
      system: '系统',
      history: [],
      user: '你好',
      tools: [agentTool('probe', '探测', z.object({}), () => async () => 'ok')],
    }))
      updates.push(update as { type: string; text?: string });
    assert.equal(bodies.length, 1);
    assert.equal(bodies[0].model, 'fixture-model');
    assert.equal(bodies[0].stream, true);
    // 「auto」是带 tools 时的默认值；显式发送会被 MiniMax 判为非法设置。
    assert.equal(bodies[0].tool_choice, undefined);
    assert.equal(bodies[0].temperature, 0.2);
    assert.deepEqual(updates, [{ type: 'text', text: '好' }]);
  } finally {
    globalThis.fetch = original;
  }
});

test('服务商返回 400 时，错误文本保留服务商原文', async () => {
  const store = new Store(':memory:');
  store.activate('astra');
  store.externalPut('ai', 'config', config);
  const fetch: FetchLike = async () => ({
    ok: false,
    status: 400,
    json: async () => ({ error: { message: 'invalid chat setting (2013)' } }),
  });
  const service = new AgentService(store, fetch);
  try {
    const session = (await service.route('sessions', 'POST', { context: { kind: 'general' } })) as {
      id: string;
    };
    const events: AgentEvent[] = [];
    for await (const event of service.run({
      sessionId: session.id,
      message: '你好',
      requestId: crypto.randomUUID(),
    }))
      events.push(event);
    const last = events.at(-1) as { type: string; text?: string };
    assert.equal(last.type, 'error');
    assert.match(String(last.text), /invalid chat setting/);
    assert.match(String(last.text), /结构化任务/);
  } finally {
    store.close();
  }
});
