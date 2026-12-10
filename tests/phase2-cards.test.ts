import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../server/store.js';
import { AgentService } from '../shared/agent-service.js';
import type { FetchLike } from '../shared/ai-review.js';
import type { AgentEvent, AgentRecord } from '../shared/agent-domain.js';
import { ARTIFACT_SUMMARY_LIMIT } from '../shared/artifact-domain.js';

type Request = { messages: { role: string; content: string }[] };

/** 上个月的月报键，避免用例依赖固定日期。 */
function lastMonth() {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return start.toISOString().slice(0, 7);
}

function fixture(respond?: (body: Request) => unknown) {
  const store = new Store(':memory:');
  store.activate('astra');
  const start = Math.floor(Date.now() / 1000) - 3 * 86400;
  store.put('contests', 'astra', '9600', {
    id: 9600,
    name: 'Phase Two Round',
    type: 'CF',
    phase: 'FINISHED',
    durationSeconds: 7200,
    startTimeSeconds: start,
    rating: {
      contestId: 9600,
      contestName: 'Phase Two Round',
      oldRating: 1200,
      newRating: 1241,
      rank: 4000,
      ratingUpdateTimeSeconds: start + 8100,
    },
  });
  store.ingest('astra', [
    {
      id: 1,
      contestId: 9600,
      creationTimeSeconds: start + 300,
      problem: { contestId: 9600, index: 'A', name: 'Alpha', rating: 1000, tags: ['dp'] },
      verdict: 'OK',
      programmingLanguage: 'C++',
      author: { participantType: 'CONTESTANT' },
    },
    {
      id: 2,
      contestId: 9600,
      creationTimeSeconds: start + 1200,
      problem: { contestId: 9600, index: 'B', name: 'Beta', rating: 1400, tags: ['dp'] },
      verdict: 'WRONG_ANSWER',
      programmingLanguage: 'C++',
      author: { participantType: 'CONTESTANT' },
    },
  ]);
  store.put('contest_reviews', 'astra', '9600', {
    timeAllocation: '前 20 分钟 A',
    mistakes: 'B 题贪心',
    improvements: '先读题',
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
            message: respond?.(body) ?? { role: 'assistant', content: '好的。' },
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

test('contest_report card carries real contests, review notes and in-contest performance', async () => {
  const f = fixture();
  try {
    const artifact = (await f.service.route('tool', 'POST', {
      name: 'contest_report',
      input: {},
    })) as Extract<AgentRecord, { kind: 'artifact' }>;
    assert.equal(artifact.artifactKind, 'contest-report');
    assert.equal(artifact.title, '比赛复盘');
    const payload = artifact.payload as {
      contests: {
        name: string;
        rating: { delta: number } | null;
        hasReview: boolean;
        review: { mistakes: string };
      }[];
      upsolve: unknown[];
      performance: { ratingTrend: { delta: number | null }; contests: { solvedCount: number }[] } | null;
      totals: { contests: number; reviewed: number };
    };
    assert.equal(payload.contests.length, 1);
    assert.equal(payload.contests[0].name, 'Phase Two Round');
    assert.equal(payload.contests[0].rating?.delta, 41);
    assert.equal(payload.contests[0].hasReview, true);
    assert.equal(payload.contests[0].review.mistakes, 'B 题贪心');
    assert.equal(payload.totals.reviewed, 1);
    // 赛时表现与规划侧同一口径：同一场里 AC 1 题、失败 1 次。
    assert.equal(payload.performance?.ratingTrend.delta, 41);
    assert.equal(payload.performance?.contests[0].solvedCount, 1);
    // 直调不经过模型。
    assert.equal(f.requests.length, 0);
  } finally {
    f.store.close();
  }
});

test('contest report card also lists xcpc contests with their own review notes', async () => {
  const f = fixture();
  try {
    f.store.setSetting('xcpc-active', 'player');
    f.store.externalPut('xcpc:player', 'history:regional', {
      contestId: 'regional',
      title: 'Regional 2026',
      startAt: '2026-10-12T00:00:00Z',
      teamName: 'Team',
      rank: 10,
      teamCount: 100,
      official: true,
      rated: true,
      ratedOfficial: true,
      solved: 5,
    });
    f.store.externalPut('xcpc:player', 'review:regional', {
      timeAllocation: '前两小时稳',
      mistakes: '中期卡题',
      improvements: '先拿简单题',
    });
    const artifact = (await f.service.route('tool', 'POST', {
      name: 'contest_report',
      input: {},
    })) as Extract<AgentRecord, { kind: 'artifact' }>;
    const payload = artifact.payload as {
      contests: {
        source: string;
        name: string;
        solved: number | null;
        teams: number | null;
        rank: number | null;
        hasReview: boolean;
      }[];
    };
    const xcpc = payload.contests.find((c) => c.source === 'xcpc');
    assert.ok(xcpc, '校赛应出现在复盘卡里');
    assert.equal(xcpc.name, 'Regional 2026');
    assert.equal(xcpc.solved, 5);
    assert.equal(xcpc.teams, 100);
    assert.equal(xcpc.rank, 10);
    assert.equal(xcpc.hasReview, true);
    // 按来源筛选时只返回对应比赛。
    const onlyCf = (await f.service.route('tool', 'POST', {
      name: 'contest_report',
      input: { source: 'cf' },
    })) as Extract<AgentRecord, { kind: 'artifact' }>;
    const cfPayload = onlyCf.payload as { contests: { source: string }[] };
    assert.equal(cfPayload.contests.some((c) => c.source === 'xcpc'), false);
  } finally {
    f.store.close();
  }
});

test('training_stats card carries platform scores, mastery and error reasons', async () => {  const f = fixture();
  try {
    const artifact = (await f.service.route('tool', 'POST', {
      name: 'training_stats',
      input: {},
    })) as Extract<AgentRecord, { kind: 'artifact' }>;
    assert.equal(artifact.artifactKind, 'insights');
    assert.equal(artifact.title, '数据中心');
    const payload = artifact.payload as {
      totals: { solved: number; submissions: number };
      accounts: { platform: string; handle: string }[];
      mastery: { all: unknown[] };
      statistics: { reasons: unknown[] };
      forecast: { pacePerWeek: number };
    };
    assert.ok(payload.totals.solved >= 1);
    assert.ok(payload.totals.submissions >= 1);
    assert.equal(payload.accounts[0].platform, 'cf');
    assert.equal(payload.accounts[0].handle, 'astra');
    assert.ok(Array.isArray(payload.mastery.all));
    assert.ok(Array.isArray(payload.statistics.reasons));
    assert.equal(typeof payload.forecast.pacePerWeek, 'number');
    assert.equal(f.requests.length, 0);
  } finally {
    f.store.close();
  }
});

test('monthly report is reachable from the direct channel and produces a card', async () => {
  const f = fixture();
  try {
    const artifact = (await f.service.route('tool', 'POST', {
      name: 'monthly_report',
      input: { month: lastMonth() },
    })) as Extract<AgentRecord, { kind: 'artifact' }>;
    assert.equal(artifact.artifactKind, 'monthly');
    const payload = artifact.payload as { report: { month: string; metrics: { attempted: number } } };
    assert.equal(payload.report.month, lastMonth());
    assert.equal(typeof payload.report.metrics.attempted, 'number');
    assert.equal(f.requests.length, 0);
  } finally {
    f.store.close();
  }
});

test('model call to contest_report yields a card event and only a summary in context', async () => {
  const f = fixture((body) =>
    body.messages.at(-1)?.role === 'tool'
      ? { role: 'assistant', content: '已读取比赛复盘。' }
      : {
          role: 'assistant',
          content: '',
          tool_calls: [
            { id: 'review', type: 'function', function: { name: 'contest_report', arguments: '{}' } },
          ],
        },
  );
  try {
    const s = await session(f.service);
    const events: AgentEvent[] = [];
    for await (const e of f.service.run({
      sessionId: s.id,
      message: '最近的比赛复盘怎么样？',
      requestId: crypto.randomUUID(),
    }))
      events.push(e);
    const artifactEvent = events.find((e) => e.type === 'artifact');
    assert.ok(artifactEvent, '应产生 artifact 事件');
    assert.equal(artifactEvent.artifactKind, 'contest-report');
    assert.ok((artifactEvent.text ?? '').length <= ARTIFACT_SUMMARY_LIMIT);
    const toolMessage = f.requests[1].messages.find((m) => m.role === 'tool');
    assert.ok(toolMessage);
    assert.ok(toolMessage.content.length <= ARTIFACT_SUMMARY_LIMIT + 200);
    // 模型上下文里没有真实比赛记录与复盘笔记。
    assert.ok(!toolMessage.content.includes('"contests"'));
    assert.ok(!toolMessage.content.includes('B 题贪心'));
  } finally {
    f.store.close();
  }
});

test('direct channel still refuses write tools after the new tools are added', async () => {
  const f = fixture();
  try {
    for (const name of ['contest_report', 'training_stats', 'monthly_report']) {
      const artifact = (await f.service.route('tool', 'POST', { name, input: {} })) as Extract<
        AgentRecord,
        { kind: 'artifact' }
      >;
      assert.equal(artifact.kind, 'artifact');
    }
    await assert.rejects(
      () => f.service.route('tool', 'POST', { name: 'propose_change', input: {} }),
      /不支持直调/,
    );
    await assert.rejects(
      () => f.service.route('tool', 'POST', { name: 'contest_report_write', input: {} }),
      /不支持直调/,
    );
  } finally {
    f.store.close();
  }
});
