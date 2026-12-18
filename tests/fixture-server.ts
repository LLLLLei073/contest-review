// Test-only entrypoint. Production never loads or enables these fixtures.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../server/store.js';
import { buildApp } from '../server/app.js';
import type { CFClient } from '../server/sync.js';
import type { CFSubmission } from '../shared/domain.js';
import { fixtureNewProblems } from './cf-fixtures.js';
import { learningReply } from './learning-fixture.js';
import { guidedReply } from './guided-fixture.js';
const names = [
  'Two Screens',
  'Turtle and a MEX Problem',
  'Longest Good Array',
  'Doremy’s Connecting Plan',
  'Beautiful Sequence',
  'Counting Paths',
  'Binary String Reconstruction',
  'Equalize',
];
const tags = [
  ['greedy', 'strings'],
  ['dp', 'number theory'],
  ['math', 'binary search'],
  ['graphs', 'dsu'],
  ['dp', 'combinatorics'],
  ['trees', 'dfs and similar'],
  ['constructive algorithms'],
  ['data structures', 'sortings'],
];
const submissions: CFSubmission[] = names
  .flatMap((name, i) => [
    {
      id: 100 + i * 2,
      contestId: 2000 + i,
      creationTimeSeconds: 1789600000 + i * 100,
      problem: {
        contestId: 2000 + i,
        index: i % 3 === 0 ? 'C' : 'B',
        name,
        tags: tags[i],
        rating: 1200 + i * 100,
      },
      verdict: i === 2 ? 'TIME_LIMIT_EXCEEDED' : 'WRONG_ANSWER',
      programmingLanguage: 'GNU C++20',
      author: { participantType: i === 3 ? 'PRACTICE' : i === 4 ? 'VIRTUAL' : 'CONTESTANT' },
    },
    ...(i % 2 === 0
      ? [
          {
            id: 101 + i * 2,
            contestId: 2000 + i,
            creationTimeSeconds: 1789600100 + i * 100,
            problem: {
              contestId: 2000 + i,
              index: i % 3 === 0 ? 'C' : 'B',
              name,
              tags: tags[i],
              rating: 1200 + i * 100,
            },
            verdict: 'OK',
            programmingLanguage: 'GNU C++20',
            author: { participantType: 'CONTESTANT' },
          },
        ]
      : []),
  ])
  .sort((a, b) => b.id - a.id);
const cf: CFClient = {
  async call<T>(method: string, params: Record<string, string | number> = {}) {
    if (Number(params.contestId) === 9000)
      return (await import('./cf-fixtures')).fixtureResult(method, params) as T;
    await new Promise((r) => setTimeout(r, 100));
    if (method === 'user.info') return [{ handle: String(params.handles) }] as T;
    if (method === 'user.status')
      return submissions.slice(Number(params.from) - 1, Number(params.from) - 1 + Number(params.count)) as T;
    if (method === 'contest.list')
      return names.map((_, i) => ({
        id: 2000 + i,
        name: `Codeforces Round ${980 + i} (Div. 2)`,
        startTimeSeconds: 1789500000 + i * 86400,
      })) as T;
    if (method === 'problemset.problems')
      return { problems: [...submissions.map((s) => s.problem), ...fixtureNewProblems] } as T;
    if (method === 'user.rating')
      return [
        {
          contestId: 2000,
          contestName: 'Codeforces Round 980 (Div. 2)',
          oldRating: 1400,
          newRating: 1447,
          rank: 1200,
        },
      ] as T;
    return [] as T;
  },
};
const dir = mkdtempSync(join(tmpdir(), 'contest-review-e2e-'));
let astraFailureSeen = false;
// AcM judge-data 桩：固定一份判题记录（含一条 AC），供联动 e2e 使用。
const judgeDataStub = async (url: string) => {
  const since = new URL(url).searchParams.get('since');
  if (since)
    return {
      ok: true,
      status: 200,
      json: async () => ({ generatedAt: new Date().toISOString(), problems: [], recent: [] }),
    };
  return {
    ok: true,
    status: 200,
    json: async () => ({
      generatedAt: new Date().toISOString(),
      problems: [
        {
          problemId: 'acm-1',
          title: 'Two Screens（CF2000A）',
          cfKey: '2000:A',
          submissions: 3,
          acCount: 1,
          lastAcAt: new Date().toISOString(),
          lastStatus: 'AC',
        },
      ],
      recent: [
        {
          id: 'acm-sub-1',
          problemId: 'acm-1',
          title: 'Two Screens（CF2000A）',
          status: 'AC',
          createdAt: new Date().toISOString(),
          cfKey: '2000:A',
        },
      ],
    }),
  };
};
const { app } = await buildApp(new Store(join(dir, 'review.sqlite')), cf, {
  acmFetch: judgeDataStub as unknown as typeof fetch,
  aiFetch: async (url, init) => {
    if (url.endsWith('/models'))
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: [{ id: 'fixture-model' }, { id: 'learning-fixture' }] }),
      };
    const request = JSON.parse((init as { body: string }).body);
    if (request.tools) {
      if (request.tools.some((t: { function: { name: string } }) => t.function.name === 'review_context'))
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: 'guided-fixture',
            object: 'chat.completion',
            created: 1,
            model: 'fixture',
            choices: [{ index: 0, finish_reason: 'stop', message: guidedReply(request) }],
          }),
        };
      const user = String(request.messages.findLast((m: { role: string }) => m.role === 'user')?.content);
      if (user.includes('暂停测试')) await new Promise((resolve) => setTimeout(resolve, 800));
      // 「慢速」：给「生成中用户上滚」留出时间窗。
      if (user.includes('慢速')) await new Promise((resolve) => setTimeout(resolve, 1200));
      if (user.includes('模拟失败') && !astraFailureSeen) {
        astraFailureSeen = true;
        throw new Error('Connection error.');
      }
      // 计划类写操作：模型只能走 propose_change 生成待确认方案。
      const planChange = user.includes('调题单');
      const weeklyChange = user.includes('换图论');
      const programChange = user.includes('七天计划');
      const battleChange = user.includes('连战');
      const change = user.includes('修改复盘') || planChange || weeklyChange || programChange || battleChange;
      const proposeInput = battleChange
        ? { action: 'battle', input: { count: 3, domain: '图论', includeNew: false } }
        : planChange
          ? { action: 'plan', input: { date: 'today', removeKeys: ['2500:D'] } }
          : programChange
            ? { action: 'program', input: { duration: 7, focus: ['数学'], dailyCount: 6 } }
            : weeklyChange
              ? { action: 'weekly', input: { categories: ['图论'] } }
              : {
                  action: 'review',
                  input: { problemKey: '9900:A', patch: { rootCause: '星澪帮助确认边界' } },
                };
      // 「重复调用」场景：模型连着两次要同一个工具、同一组参数。
      // 服务端应复用结果，对话里也只该出现一条轨迹。
      const repeat = user.includes('重复调用');
      // 「卡片」场景：调用一个会产出卡片的只读工具（错题检索）。
      // 生成中卡片与「生成中的轨迹」会同时出现，界面不能因此显示两遍。
      const card = user.includes('卡片');
      // 「交错」：模型先说一句话再调工具 —— 正文与工具轨迹必须同序出现在对话里。
      const interleaved = user.includes('交错');
      const toolResults = request.messages.filter((m: { role: string }) => m.role === 'tool');
      // 「很慢」：工具跑完后停几秒再回话，给「生成中」留出一个确定的时间窗。
      if (user.includes('很慢') && toolResults.length >= 1)
        await new Promise((resolve) => setTimeout(resolve, 4000));
      const done = repeat ? toolResults.length >= 2 : toolResults.length >= 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: 'astra-fixture',
          object: 'chat.completion',
          created: 1,
          model: 'fixture',
          choices: [
            {
              index: 0,
              finish_reason: 'stop',
              message: done
                ? { role: 'assistant', content: '星澪已查询真实学习记录。我们先讲直觉，再讲证明。' }
                : {
                    role: 'assistant',
                    content: interleaved ? '我先看一下你的学习记录。' : '',
                    tool_calls: [
                      {
                        id: 'snapshot',
                        type: 'function',
                        function: {
                          name: card ? 'problem_query' : change ? 'propose_change' : 'learning_snapshot',
                          arguments: card ? '{}' : change ? JSON.stringify(proposeInput) : '{}',
                        },
                      },
                    ],
                  },
            },
          ],
        }),
      };
    }
    const result = learningReply(request.messages[0].content, JSON.parse(request.messages[1].content));
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: JSON.stringify(result) } }] }),
    };
  },
});
await app.listen({ host: '127.0.0.1', port: 3211 });
