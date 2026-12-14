import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../server/store.js';
import { PlanningService } from '../shared/planning-service.js';
import { localDay } from '../shared/core-store.js';
import { acmConfigSchema, syncJudgeDataWith, maskAcmToken } from '../shared/acm-bridge.js';

function acmStore() {
  const s = new Store(':memory:');
  s.activate('acm_tester');
  s.manualProblem('acm_tester', {
    contestId: 2280,
    index: 'B',
    name: 'Secret String Patterns',
    rating: 1600,
    tags: ['strings'],
  });
  // 把该题排入今日复习（due），reconcileAcceptedRedo 才会认领同日 OK 提交。
  s.saveReview('acm_tester', '2280:B', {
    ...s.review('acm_tester', '2280:B'),
    status: 'reviewing',
    stage: 1,
    nextReview: new Date().toISOString(),
  });
  return s;
}

/**
 * 夹具里的提交时间必须落在「今天」。
 *
 * 直接用「2 小时前 / 3 小时前」会在凌晨跑测试时跨天（例如 00:07 时 2 小时前是昨天），
 * 同日 AC 证据链随之失效，测试变成时间依赖的偶发失败。这里把时间夹到本地今天之内。
 */
const todayUtc = (hoursAgo = 2) => {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const earliest = Math.min(start.getTime() + 60_000, Date.now());
  return new Date(Math.max(Date.now() - hoursAgo * 3600000, earliest)).toISOString();
};
const JUDGE_BODY = () => ({
  generatedAt: new Date().toISOString(),
  problems: [
    {
      problemId: 'p1',
      title: 'Secret String Patterns（CF2280B）',
      cfKey: '2280:B',
      submissions: 4,
      acCount: 1,
      lastAcAt: todayUtc(2),
      lastStatus: 'AC',
    },
  ],
  recent: [
    {
      id: 'sub-42',
      problemId: 'p1',
      title: 'Secret String Patterns（CF2280B）',
      status: 'AC',
      createdAt: todayUtc(2),
      cfKey: '2280:B',
    },
    {
      id: 'sub-41',
      problemId: 'p1',
      title: 'Secret String Patterns（CF2280B）',
      status: 'WA',
      createdAt: todayUtc(3),
      cfKey: '2280:B',
    },
    {
      id: 'sub-self-1',
      problemId: 'p9',
      title: 'AcM 自建题',
      status: 'AC',
      createdAt: todayUtc(2),
      cfKey: null,
    },
  ],
});

test('acm config schema rejects non-loopback urls and masks token round-trip', () => {
  assert.throws(() => acmConfigSchema.parse({ url: 'https://example.com', token: 't', syncEnabled: true }));
  assert.throws(() =>
    acmConfigSchema.parse({ url: 'http://192.168.1.5:27123', token: 't', syncEnabled: true }),
  );
  const ok = acmConfigSchema.parse({
    url: 'http://127.0.0.1:27123/',
    token: 'secret-token-value',
    syncEnabled: true,
  });
  assert.equal(ok.url, 'http://127.0.0.1:27123/');
  assert.equal(maskAcmToken('secret-token-value'), 'secret…alue');
  assert.equal(maskAcmToken(''), '');
});

test('acm sync lands judge AC as source acm submission, aligns cfKey and is idempotent', async () => {
  const s = acmStore();
  const config = acmConfigSchema.parse({ url: 'http://127.0.0.1:27123', token: 'tok-1', syncEnabled: true });
  let calls = 0;
  const fetchLike = (async () => {
    calls++;
    return { ok: true, status: 200, json: async () => JUDGE_BODY() };
  }) as unknown as typeof fetch;
  const first = await syncJudgeDataWith(s, config, fetchLike);
  assert.equal(first.ingested, 2, 'AC + WA 都按 recent 幂等落库；自建题被跳过');
  const detail = s.detail('acm_tester', '2280:B');
  assert.ok(detail, 'cfKey 对齐到回解题');
  const acmRows = detail.submissions.filter((x) => x.source === 'acm');
  assert.equal(acmRows.length, 2, 'AC 与 WA 提交都落为 acm 源记录');
  assert.ok(acmRows.some((x) => x.verdict === 'OK'));
  // 幂等：第二次同步零新增。
  const second = await syncJudgeDataWith(s, config, fetchLike);
  assert.equal(second.ingested, 2, '游标推进后 recent 仍返回但按 id 幂等去重');
  assert.equal(calls, 2);
  assert.equal(s.detail('acm_tester', '2280:B')!.submissions.filter((x) => x.source === 'acm').length, 2);
  // 自建题（cfKey=null）不入回解题库。
  assert.equal(s.detail('acm_tester', 'p9'), null);
  s.close();
});

test('acm AC feeds the redo loop: awaiting evaluation resolves via independent attempt', async () => {
  const s = acmStore();
  // 题目处于复习流程且当日已安排（planned review），等待用户评价。
  const key = '2280:B';
  const before = s.trainingDay('acm_tester');
  const planned = before.review.find((t) => t.key === key);
  assert.ok(planned, 'fixture 应把该题排入今日复习');
  const config = acmConfigSchema.parse({ url: 'http://127.0.0.1:27123', token: 'tok', syncEnabled: true });
  const stubFetch = async () =>
    ({ ok: true, status: 200, json: async () => JUDGE_BODY() }) as unknown as Response;
  await syncJudgeDataWith(s, config, stubFetch);
  // AcM AC 已摄入：independent attempt 不再被「未检测到当天 AC」拒绝。
  s.attempt('acm_tester', key, { result: 'independent', minutes: 12, note: 'AcM 重做' });
  const review = s.review('acm_tester', key);
  assert.equal(review.awaitingEvaluation, null);
  assert.ok(review.stage >= 1);
  // 规划证据链：attempt 的 accepted 依赖同日 OK 提交，AcM 摄取后成立。
  const evidence = new PlanningService(s).observations();
  const obs = evidence.filter((o) => o.problemKey === key && o.result === 'independent');
  assert.ok(obs.length, 'BKT 观察包含该次独立尝试');
  assert.equal(obs.at(-1)!.accepted, true, 'AcM 同日 OK 提交使 accepted=true');
  s.close();
});

test('acm sync is fault tolerant: judge down keeps store intact and raises actionable error', async () => {
  const s = acmStore();
  const config = acmConfigSchema.parse({ url: 'http://127.0.0.1:27123', token: 'tok', syncEnabled: true });
  await assert.rejects(
    syncJudgeDataWith(s, config, async () => {
      throw new Error('ECONNREFUSED');
    }),
    /无法连接测评机/,
  );
  assert.equal(
    s.all<{ source?: string }>('submissions', 'acm_tester').filter((x) => x.source === 'acm').length,
    0,
  );
  // 令牌错误给出可执行提示。
  const unauthorizedFetch = async () =>
    ({ ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) }) as unknown as Response;
  await assert.rejects(syncJudgeDataWith(s, config, unauthorizedFetch), /令牌不正确/);
  s.close();
});

test('review complete accepts external mastered only with same-day acm evidence', async () => {
  const s = acmStore();
  const key = '2280:B';
  // 无 AcM 证据、也无重做记录：complete 传 mastered 直接被拒。
  assert.throws(
    () =>
      s.updateReview(
        'acm_tester',
        key,
        { ...s.review('acm_tester', key), status: 'mastered', nextReview: null },
        'complete',
      ),
    /请先重做题目/,
  );
  // 同步 AcM AC（真实判题证据）后，complete 的外部 mastered 被接受。
  const config = acmConfigSchema.parse({ url: 'http://127.0.0.1:27123', token: 'tok', syncEnabled: true });
  const acceptedFetch = async () =>
    ({ ok: true, status: 200, json: async () => JUDGE_BODY() }) as unknown as Response;
  return syncJudgeDataWith(s, config, acceptedFetch).then(() => {
    const accepted = s.updateReview(
      'acm_tester',
      key,
      { ...s.review('acm_tester', key), status: 'mastered', nextReview: null },
      'complete',
    );
    assert.equal(accepted.status, 'mastered');
    assert.equal(accepted.nextReview, null);
    s.close();
  });
});

test('autoConfirmAcm records independent attempts for planned same-day acm evidence', async () => {
  const s = acmStore();
  const key = '2280:B';
  s.trainingDay('acm_tester'); // 生成并持久化今日计划，autoConfirmAcm 只认计划内题目
  const config = acmConfigSchema.parse({ url: 'http://127.0.0.1:27123', token: 'tok', syncEnabled: true });
  const stubFetch = async () =>
    ({ ok: true, status: 200, json: async () => JUDGE_BODY() }) as unknown as Response;
  // 同步前无待评价：自动确认为空操作。
  assert.equal(s.autoConfirmAcm('acm_tester').length, 0);
  await syncJudgeDataWith(s, config, stubFetch);
  assert.ok(s.review('acm_tester', key).awaitingEvaluation, '同步后进入待评价');
  const confirmed = s.autoConfirmAcm('acm_tester');
  assert.deepEqual(confirmed, [key]);
  const after = s.review('acm_tester', key);
  assert.equal(after.awaitingEvaluation, null);
  assert.equal(after.lastEvaluatedDay, localDay(new Date()));
  const attempts = s
    .all<{ problemKey: string; result: string; note: string; minutes: number }>('attempts', 'acm_tester')
    .filter((a) => a.problemKey === key);
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].result, 'independent');
  assert.equal(attempts[0].note, 'AcM 自动确认');
  assert.equal(attempts[0].minutes, 0);
  // 重复调用幂等：当日已评价，不再新增。
  assert.equal(s.autoConfirmAcm('acm_tester').length, 0);
  s.close();
});
