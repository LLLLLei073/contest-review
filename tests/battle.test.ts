import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Store } from '../server/store.js';
import { buildApp } from '../server/app.js';
import { AgentService } from '../shared/agent-service.js';
import { BattleService, allBattleRewards } from '../shared/battle-service.js';
import {
  battleTheme,
  validateChallengeBattle,
  type BattleChallengeSession,
  type BattleSession,
  type BattleStored,
} from '../shared/battle-domain.js';
import { battleFacts } from '../shared/battle-summary.js';
import { buildHomeOverview } from '../shared/home-overview.js';
import { buildInsights } from '../shared/insights.js';
import { monthlyReport } from '../shared/monthly-report.js';
import type { Attempt } from '../shared/domain.js';
import type { AgentRecord, AgentEvent } from '../shared/agent-domain.js';
import type { FetchLike } from '../shared/ai-review.js';
import { localDay } from '../shared/core-store.js';
import { NOW, TODAY, seededStore, stableBackup, sub } from './plan-fixture.js';

function battleFixture() {
  const store = seededStore(NOW);
  // G 标记为已掌握，使错题候选恰好为 A/C（到期）、D（待复盘）、B/F（复习中）。
  store.saveReview('kaze', '2500:G', {
    ...store.review('kaze', '2500:G'),
    status: 'mastered',
    nextReview: null,
  });
  let now = new Date(NOW.getTime());
  const service = new BattleService(store, () => now);
  const advance = (seconds: number) => {
    now = new Date(now.getTime() + seconds * 1000);
  };
  const command = (id: string, action: 'answer' | 'end' | 'timer', extra: Record<string, unknown> = {}) => {
    const current = service.state(id).session!;
    return service.command(id, {
      handle: current.handle,
      operationId: crypto.randomUUID(),
      revision: current.revision,
      action,
      ...extra,
    });
  };
  const create = (input: Record<string, unknown> = {}) =>
    service.create({
      operationId: crypto.randomUUID(),
      count: 3,
      includeNew: false,
      timerEnabled: true,
      ...input,
    });
  return { store, service, advance, create, command };
}

test('battle preview ranks due → pending → review → new, stays read-only and explains empty states', () => {
  const f = battleFixture();
  try {
    const s = f.store;
    const before = stableBackup(s);
    const preview = f.service.preview({ count: 5, includeNew: false });
    assert.equal(stableBackup(s), before, '选局预览必须全程只读');
    assert.equal(preview.hasOwner, true);
    assert.equal(preview.owner, 'kaze');
    assert.equal(preview.ownerLabel, 'kaze · Codeforces');
    assert.equal(preview.platform, 'cf');
    assert.deepEqual(
      preview.selected.map((p) => p.key),
      ['2500:A', '2500:C', '2500:D', '2500:B', '2500:F'],
    );
    assert.deepEqual(
      preview.selected.map((p) => p.origin),
      ['due', 'due', 'pending', 'review', 'review'],
    );
    assert.deepEqual(preview.groups, { due: 2, pending: 1, review: 2, new: 0 });
    assert.equal(preview.available, 5);
    assert.equal(preview.shortage, null);
    assert.equal(preview.emptyReason, null);
    assert.equal(preview.message, null);
    assert.equal(preview.config.theme, '综合连战');
    assert.equal(preview.selected[0].detailHref, '/problems/2500%3AA');
    assert.equal(
      preview.selected[0].assistantHref,
      '/problems/2500%3AA?view=assistant&tool=hints',
    );

    // 题量不足给出 shortage；开启「补充今日新知」时从只读题单候选里补新题。
    const short = f.service.preview({ count: 10, includeNew: false });
    assert.equal(short.selected.length, 5);
    assert.match(short.shortage ?? '', /可用题目只有 5 题（请求 10 题）/);
    const withNew = f.service.preview({ count: 6, includeNew: true });
    assert.deepEqual(
      withNew.selected.map((p) => p.origin),
      ['due', 'due', 'pending', 'review', 'review', 'new'],
    );
    assert.equal(withNew.selected[5].key, '2141:A');
    assert.equal(withNew.groups.new, 8);
    assert.equal(withNew.shortage, null);
    assert.equal(withNew.selected[5].reviewStatus, null);

    // 领域与标签筛选：别名归一、标签命中与无匹配提示。
    const math = f.service.preview({ count: 5, includeNew: false, domain: '数学' });
    assert.equal(math.selected.length, 5);
    assert.equal(math.config.domain, '数学');
    assert.equal(math.config.theme, '数学');
    const graph = f.service.preview({ count: 5, includeNew: false, domain: '图论' });
    assert.equal(graph.selected.length, 0);
    assert.equal(graph.config.domain, '图与树');
    assert.equal(graph.emptyReason, 'filtered');
    assert.match(graph.message ?? '', /当前筛选下没有可用题目/);
    const mathTag = f.service.preview({ count: 5, includeNew: false, tag: '数学' });
    assert.equal(mathTag.selected.length, 5);
    assert.equal(mathTag.config.theme, '数学');
    const rawTag = f.service.preview({ count: 5, includeNew: false, tag: 'math' });
    assert.equal(rawTag.selected.length, 5);

    // 状态与筛选选项：查询串按同一 schema 生效；不存在的场次明确报错。
    const state = f.service.state();
    assert.equal(state.session, null);
    assert.equal(state.activeId, null);
    assert.deepEqual(state.history, []);
    assert.deepEqual(state.filterOptions.counts, [3, 5, 10]);
    assert.ok(state.filterOptions.domains.includes('数学'));
    assert.ok(state.filterOptions.tags.includes('math'));
    assert.equal(state.hints.accounts, '/settings?view=accounts');
    assert.equal(state.hints.problems, '/problems');
    const queried = f.service.state('', {
      count: '3',
      domain: '数学',
      tag: '',
      includeNew: 'false',
      timerEnabled: '0',
    });
    assert.equal(queried.preview.config.count, 3);
    assert.equal(queried.preview.config.domain, '数学');
    assert.equal(queried.preview.config.tag, null);
    assert.equal(queried.preview.config.includeNew, false);
    assert.equal(queried.preview.config.timerEnabled, false);
    assert.equal(queried.preview.selected.length, 3);
    assert.throws(() => f.service.state(crypto.randomUUID()), /连战不存在/);

    // 未绑定账号与空题库分别给出可执行的获取路径。
    const empty = new Store(':memory:');
    try {
      const noOwner = new BattleService(empty, () => NOW);
      const noOwnerPreview = noOwner.preview();
      assert.equal(noOwnerPreview.hasOwner, false);
      assert.equal(noOwnerPreview.owner, null);
      assert.equal(noOwnerPreview.emptyReason, 'no_owner');
      assert.match(noOwnerPreview.message ?? '', /请先绑定账号/);
      assert.equal(noOwnerPreview.hints.accounts, '/settings?view=accounts');
      assert.throws(
        () => noOwner.create({ operationId: crypto.randomUUID(), count: 3 }),
        /请先绑定账号/,
      );
      assert.equal(noOwner.state().hasOwner, false);
      assert.equal(noOwner.state().preview.emptyReason, 'no_owner');

      empty.activate('solo');
      const noProblem = noOwner.preview();
      assert.equal(noProblem.hasOwner, true);
      assert.equal(noProblem.emptyReason, 'no_problem');
      assert.match(noProblem.message ?? '', /当前没有可用题目/);
      assert.equal(noProblem.hints.sync, '/settings?view=sync');
      assert.equal(noProblem.hints.today, '/today');
    } finally {
      empty.close();
    }
  } finally {
    f.store.close();
  }
});

test('starting a battle validates input, is idempotent, replaces earlier active sessions and survives backup', () => {
  const f = battleFixture();
  try {
    assert.throws(() => f.service.create({ count: 3 }));
    assert.throws(() => f.service.create({ operationId: crypto.randomUUID(), count: 11 }));
    assert.throws(
      () => f.create({ domain: '量子力学' }),
      /未识别的训练领域/,
    );
    assert.throws(
      () => f.create({ tag: 'geometry' }),
      /当前筛选下没有可用题目/,
    );

    const input = {
      operationId: crypto.randomUUID(),
      count: 3,
      domain: '数学',
      includeNew: false,
      timerEnabled: false,
      origin: 'manual',
    };
    const first = f.service.create(input);
    const session = first.session!;
    assert.equal(session.theme, '数学');
    assert.equal(session.domain, '数学');
    assert.equal(session.status, 'active');
    assert.equal(session.origin, 'manual');
    assert.equal(session.revision, 0);
    assert.equal(session.requestedCount, 3);
    assert.equal(session.timerEnabled, false);
    assert.equal(session.includeNew, false);
    assert.equal(session.answeredCount, 0);
    assert.deepEqual(
      session.items.map((item) => item.problem.key),
      ['2500:A', '2500:C', '2500:D'],
    );
    assert.deepEqual(
      session.items.map((item) => item.origin),
      ['due', 'due', 'pending'],
    );
    assert.equal(session.items[0].isCurrent, true);
    assert.equal(session.items[1].isCurrent, false);
    assert.equal(session.handleLabel, 'kaze · Codeforces');

    const raw = f.store.externalGet<BattleChallengeSession>('battle:kaze', session.id)!;
    assert.equal(raw.ruleVersion, 'battle-2');
    assert.equal(raw.handle, 'kaze');
    assert.equal(raw.origin, 'manual');
    validateChallengeBattle(raw);

    // 同一 operationId 重放不会创建第二场。
    const replay = f.service.create(input);
    assert.equal(replay.session!.id, session.id);
    assert.equal(f.service.records().length, 1);
    assert.equal(f.service.state().activeId, session.id);

    // 新开一局自动结束旧场次，且只有一场进行中。
    f.advance(1);
    const second = f.create({ count: 3, domain: '数学' });
    const secondId = second.session!.id;
    assert.notEqual(secondId, session.id);
    assert.equal(second.session!.status, 'active');
    assert.equal(second.session!.revision, 0);
    const old = f.service.state(session.id).session!;
    assert.equal(old.status, 'ended');
    assert.equal(old.endedAt, new Date(NOW.getTime() + 1000).toISOString());
    assert.equal(old.revision, 1);
    const history = f.service.state().history;
    assert.equal(history.length, 2);
    assert.equal(history[0].id, secondId);
    assert.equal(history[1].id, session.id);
    assert.equal(history[1].status, 'ended');
    assert.equal(f.service.state().activeId, secondId);

    const backup = f.store.backup();
    assert.equal(backup.version, 13);
    const restored = new Store(':memory:');
    try {
      restored.restore(structuredClone(backup));
      assert.equal(restored.active(), 'kaze');
      assert.equal(new BattleService(restored).state().session!.id, secondId);
      assert.equal(
        restored.externalGet<BattleStored>('battle:kaze', session.id)?.status,
        'ended',
      );
    } finally {
      restored.close();
    }
  } finally {
    f.store.close();
  }
});

test('answers feed back into reviews and attempts, guard stale revisions and account switches', () => {
  const f = battleFixture();
  try {
    const created = f.create();
    const id = created.session!.id;
    const [itemA, itemC, itemD] = created.session!.items;
    assert.equal(itemA.problem.key, '2500:A');
    assert.equal(itemC.problem.key, '2500:C');
    assert.equal(itemD.problem.key, '2500:D');

    // 第一题独立做对：推进 3 天、写入重做记录、计 100 分。
    f.advance(90);
    const answerA = {
      handle: 'kaze',
      operationId: crypto.randomUUID(),
      revision: 0,
      action: 'answer',
      itemId: itemA.id,
      result: 'independent',
      reason: '独立作答不应保留错因',
    };
    const r1 = f.service.command(id, answerA);
    const at1 = new Date(NOW.getTime() + 90000);
    assert.equal(r1.answeredItemId, itemA.id);
    const s1 = r1.session!;
    assert.equal(s1.answeredCount, 1);
    assert.equal(s1.score, 100);
    assert.equal(s1.maxStreak, 1);
    assert.equal(s1.accuracy, 100);
    assert.equal(s1.stats.currentStreak, 1);
    const a1 = s1.items[0];
    assert.equal(a1.result, 'independent');
    assert.equal(a1.resultLabel, '独立做对');
    assert.equal(a1.reason, null);
    assert.equal(a1.elapsedSeconds, 90);
    assert.equal(a1.answeredAt, at1.toISOString());
    assert.equal(a1.isCurrent, false);
    assert.match(a1.feedback!.summary, /独立做对，已推进复习计划：阶段 1\/5，下次复习 2026-12-20/);
    assert.equal(
      a1.feedback!.nextReview,
      new Date(at1.getTime() + 3 * 86400000).toISOString(),
    );
    assert.equal(s1.items[1].isCurrent, true);
    const reviewA = f.store.review('kaze', '2500:A');
    assert.equal(reviewA.status, 'reviewing');
    assert.equal(reviewA.stage, 1);
    assert.equal(reviewA.nextReview, new Date(at1.getTime() + 3 * 86400000).toISOString());
    assert.equal(reviewA.firstRedoAt, at1.toISOString());
    assert.equal(reviewA.lastEvaluatedDay, localDay(at1));
    const attempts1 = f.store.all<Attempt>('attempts', 'kaze');
    assert.equal(attempts1.length, 1);
    assert.equal(attempts1[0].problemKey, '2500:A');
    assert.equal(attempts1[0].result, 'independent');
    assert.equal(attempts1[0].minutes, 1.5);
    assert.equal(attempts1[0].note, '连战作答');

    // 同一 operationId 重放不会重复推进或追加记录。
    const replay = f.service.command(id, answerA);
    assert.equal(replay.answeredItemId, undefined);
    assert.equal(replay.session!.revision, 1);
    assert.equal(replay.session!.items[0].answeredAt, at1.toISOString());
    assert.equal(f.store.all('attempts', 'kaze').length, 1);

    // 旧 revision 被拒绝，要求刷新。
    assert.throws(
      () =>
        f.service.command(id, {
          handle: 'kaze',
          operationId: crypto.randomUUID(),
          revision: 0,
          action: 'answer',
          itemId: itemC.id,
          result: 'independent',
        }),
      /连战进度已变化/,
    );

    // 第二题借助提示：保持阶段、+1 天、记错因并保存错因快照。
    f.advance(60);
    const r2 = f.command(id, 'answer', {
      itemId: itemC.id,
      result: 'hint',
      reason: '边界遗漏',
    });
    const at2 = new Date(NOW.getTime() + 150000);
    const s2 = r2.session!;
    assert.equal(r2.answeredItemId, itemC.id);
    assert.equal(s2.score, 150);
    assert.equal(s2.accuracy, 100);
    assert.equal(s2.maxStreak, 1);
    assert.equal(s2.stats.currentStreak, 0);
    const c2 = s2.items[1];
    assert.equal(c2.result, 'hint');
    assert.equal(c2.reason, '边界遗漏');
    assert.equal(c2.elapsedSeconds, 60);
    assert.match(c2.feedback!.summary, /借助提示完成，已回流错题本：阶段 0\/5，下次复习 2026-12-18/);
    const reviewC = f.store.review('kaze', '2500:C');
    assert.equal(reviewC.stage, 0);
    assert.equal(reviewC.status, 'reviewing');
    assert.deepEqual(reviewC.reasons, ['边界遗漏']);
    assert.equal(reviewC.nextReview, new Date(at2.getTime() + 86400000).toISOString());
    assert.equal(reviewC.lastEvaluatedDay, localDay(at2));
    const snapshots = f.store.externalAll<{ problemKey: string; reasons: string[] }>('reason:kaze');
    assert.equal(snapshots.length, 1);
    assert.equal(snapshots[0].problemKey, '2500:C');
    assert.deepEqual(snapshots[0].reasons, ['边界遗漏']);
    assert.equal(f.store.all('attempts', 'kaze').length, 2);

    // 第三题没做出来：自动结束，复习阶段重置，统计与时长正确。
    f.advance(30);
    const r3 = f.command(id, 'answer', {
      itemId: itemD.id,
      result: 'failed',
      reason: '思路缺失',
    });
    const at3 = new Date(NOW.getTime() + 180000);
    assert.equal(r3.answeredItemId, itemD.id);
    const s3 = r3.session!;
    assert.equal(s3.status, 'ended');
    assert.equal(s3.endedAt, at3.toISOString());
    assert.equal(s3.answeredCount, 3);
    assert.equal(s3.independent, 1);
    assert.equal(s3.hint, 1);
    assert.equal(s3.failed, 1);
    assert.equal(s3.unanswered, 0);
    assert.equal(s3.accuracy, 67);
    assert.equal(s3.score, 150);
    assert.equal(s3.maxStreak, 1);
    assert.equal(s3.durationSeconds, 180);
    assert.equal(s3.durationMinutes, 3);
    assert.equal(s3.stats.averageSeconds, 60);
    assert.ok(s3.items.every((item) => item.result !== null && item.isCurrent === false));
    const d3 = s3.items[2];
    assert.equal(d3.result, 'failed');
    assert.equal(d3.elapsedSeconds, 30);
    assert.match(d3.feedback!.summary, /没做出来，已回流错题本：复习阶段重置为 0/);
    const reviewD = f.store.review('kaze', '2500:D');
    assert.equal(reviewD.status, 'reviewing');
    assert.equal(reviewD.stage, 0);
    assert.deepEqual(reviewD.reasons, ['思路缺失']);
    assert.equal(reviewD.firstReflectionRequired, true);
    assert.equal(reviewD.nextReview, new Date(at3.getTime() + 86400000).toISOString());
    const attempts3 = f.store.all<Attempt>('attempts', 'kaze');
    assert.equal(attempts3.length, 3);
    const attemptD = attempts3.find((a) => a.problemKey === '2500:D')!;
    assert.equal(attemptD.result, 'failed');
    assert.equal(attemptD.minutes, 0.5);
    assert.equal(attemptD.note, '连战作答 · 思路缺失');

    const raw = f.store.externalGet<BattleChallengeSession>('battle:kaze', id)!;
    validateChallengeBattle(raw);

    // 结束后任何操作都被拒绝。
    assert.throws(
      () => f.command(id, 'answer', { itemId: itemD.id, result: 'independent' }),
      /这轮连战已结束/,
    );
    assert.throws(() => f.command(id, 'end'), /这轮连战已结束/);
    assert.throws(() => f.command(id, 'timer', { timerEnabled: false }), /这轮连战已结束/);

    // 备份可恢复且恢复后数据一致。
    const backup = f.store.backup();
    assert.equal(backup.version, 13);
    const restored = new Store(':memory:');
    try {
      restored.restore(structuredClone(backup));
      const restoredService = new BattleService(restored, () => at3);
      const restoredSession = restoredService.state(id).session!;
      assert.equal(restoredSession.status, 'ended');
      assert.equal(restoredSession.score, 150);
      assert.equal(restored.review('kaze', '2500:A').stage, 1);
      assert.equal(restored.all('attempts', 'kaze').length, 3);
    } finally {
      restored.close();
    }

    // 账号切换后旧页面提交会被拒绝。
    f.store.activate('other');
    assert.throws(
      () =>
        f.service.command(id, {
          handle: 'kaze',
          operationId: crypto.randomUUID(),
          revision: 3,
          action: 'end',
        }),
      /连战账号已变化/,
    );
  } finally {
    f.store.close();
  }
});

test('today new items only enter the mistake book when not solved independently, and early end leaves unanswered items untouched', () => {
  // 今日新知独立做对：只存题目快照与战绩，不进入错题本、不写重做记录。
  const independent = battleFixture();
  try {
    const created = independent.create({ count: 6, includeNew: true });
    const id = created.session!.id;
    assert.deepEqual(
      created.session!.items.map((item) => `${item.problem.key}:${item.origin}`),
      [
        '2500:A:due',
        '2500:C:due',
        '2500:D:pending',
        '2500:B:review',
        '2500:F:review',
        '2141:A:new',
      ],
    );
    for (const item of created.session!.items.slice(0, 5)) {
      independent.advance(10);
      const res = independent.command(id, 'answer', {
        itemId: item.id,
        result: 'independent',
      });
      assert.equal(res.answeredItemId, item.id);
    }
    const beforeNew = independent.service.state(id).session!;
    assert.equal(beforeNew.status, 'active');
    assert.equal(beforeNew.answeredCount, 5);
    assert.equal(beforeNew.items[5].isCurrent, true);
    assert.equal(independent.store.all('attempts', 'kaze').length, 5);
    assert.equal(independent.store.get('reviews', 'kaze', '2141:A'), undefined);

    independent.advance(10);
    const done = independent.command(id, 'answer', {
      itemId: beforeNew.items[5].id,
      result: 'independent',
      reason: '独立做对不应记录',
    });
    const ended = done.session!;
    assert.equal(ended.status, 'ended');
    const newItem = ended.items[5];
    assert.equal(newItem.result, 'independent');
    assert.equal(newItem.reason, null);
    assert.equal(newItem.elapsedSeconds, 10);
    assert.match(newItem.feedback!.summary, /独立做对，已计入连战战绩；本题未加入错题本/);
    assert.equal(newItem.feedback!.status, null);
    assert.equal(independent.store.get('reviews', 'kaze', '2141:A'), undefined);
    assert.ok(independent.store.get('problems', 'kaze', '2141:A'));
    assert.equal(
      independent.store.problems('kaze').some((p) => p.key === '2141:A'),
      false,
    );
    assert.equal(independent.store.all('attempts', 'kaze').length, 5);
    const backup = independent.store.backup();
    const restored = new Store(':memory:');
    try {
      restored.restore(structuredClone(backup));
      assert.equal(new BattleService(restored).state(id).session!.status, 'ended');
    } finally {
      restored.close();
    }
  } finally {
    independent.store.close();
  }

  // 今日新知借助提示：回流错题本并写入一条重做记录。
  const hinted = battleFixture();
  try {
    const created = hinted.create({ count: 6, includeNew: true });
    const id = created.session!.id;
    for (const item of created.session!.items.slice(0, 5)) {
      hinted.advance(5);
      hinted.command(id, 'answer', { itemId: item.id, result: 'hint' });
    }
    const beforeNew = hinted.service.state(id).session!;
    assert.equal(beforeNew.items[5].origin, 'new');
    hinted.advance(5);
    const at = new Date(NOW.getTime() + 30000);
    const done = hinted.command(id, 'answer', {
      itemId: beforeNew.items[5].id,
      result: 'hint',
      reason: '算法不熟',
    });
    const ended = done.session!;
    assert.equal(ended.status, 'ended');
    const newItem = ended.items[5];
    assert.equal(newItem.result, 'hint');
    assert.match(newItem.feedback!.summary, /借助提示完成，已回流错题本/);
    assert.ok(hinted.store.get('reviews', 'kaze', '2141:A'));
    const reviewNew = hinted.store.review('kaze', '2141:A');
    assert.equal(reviewNew.status, 'reviewing');
    assert.equal(reviewNew.stage, 0);
    assert.deepEqual(reviewNew.reasons, ['算法不熟']);
    assert.equal(reviewNew.nextReview, new Date(at.getTime() + 86400000).toISOString());
    assert.equal(localDay(new Date(reviewNew.nextReview!)), '2026-12-18');
    assert.equal(hinted.store.problems('kaze').some((p) => p.key === '2141:A'), true);
    const attempts = hinted.store.all<Attempt>('attempts', 'kaze');
    assert.equal(attempts.length, 6);
    const last = attempts.at(-1)!;
    assert.equal(last.problemKey, '2141:A');
    assert.equal(last.result, 'hint');
    assert.equal(last.note, '连战作答 · 算法不熟');
    const backup = hinted.store.backup();
    const restored = new Store(':memory:');
    try {
      restored.restore(structuredClone(backup));
      assert.equal(restored.review('kaze', '2141:A').reasons[0], '算法不熟');
    } finally {
      restored.close();
    }
  } finally {
    hinted.store.close();
  }

  // 计时开关与提前结束：未作答保持空，不回流复习与重做记录。
  const early = battleFixture();
  try {
    const created = early.create({ count: 3, includeNew: false });
    const id = created.session!.id;
    const items = created.session!.items;
    const timer = early.command(id, 'timer', { timerEnabled: false });
    assert.equal(timer.session!.timerEnabled, false);
    assert.equal(timer.session!.revision, 1);

    early.advance(40);
    const answered = early.command(id, 'answer', {
      itemId: items[0].id,
      result: 'independent',
    });
    assert.equal(answered.session!.items[0].elapsedSeconds, 40);
    assert.equal(answered.session!.revision, 2);

    early.advance(25);
    const ended = early.command(id, 'end').session!;
    assert.equal(ended.status, 'ended');
    assert.equal(ended.endedAt, new Date(NOW.getTime() + 65000).toISOString());
    assert.equal(ended.revision, 3);
    assert.equal(ended.answeredCount, 1);
    assert.equal(ended.unanswered, 2);
    assert.equal(ended.accuracy, 100);
    assert.equal(ended.score, 100);
    for (const item of ended.items.slice(1)) {
      assert.equal(item.result, null);
      assert.equal(item.reason, null);
      assert.equal(item.elapsedSeconds, null);
      assert.equal(item.answeredAt, null);
      assert.equal(item.isCurrent, false);
      assert.equal(item.feedback, null);
    }
    assert.equal(early.store.review('kaze', '2500:C').status, 'reviewing');
    assert.equal(early.store.review('kaze', '2500:C').nextReview, NOW.toISOString());
    assert.equal(early.store.review('kaze', '2500:D').status, 'pending');
    assert.equal(early.store.all('attempts', 'kaze').length, 1);
    assert.throws(
      () => early.command(id, 'answer', { itemId: items[1].id, result: 'independent' }),
      /这轮连战已结束/,
    );
    const backup = early.store.backup();
    const restored = new Store(':memory:');
    try {
      restored.restore(structuredClone(backup));
      assert.equal(new BattleService(restored).state(id).session!.status, 'ended');
    } finally {
      restored.close();
    }
  } finally {
    early.store.close();
  }
});

test('battle completion flows into home summary, insights and monthly report without double counting active sessions', () => {
  const f = battleFixture();
  try {
    const s = f.store;
    s.combinedTrainingDay(NOW);
    const baseline = buildHomeOverview(s, NOW);
    const basePlanned = baseline.card!.planned;
    assert.equal(baseline.card!.battle.sessions, 0);
    assert.equal(baseline.card!.battle.answered, 0);

    const created = f.create({ count: 3, includeNew: false });
    const id = created.session!.id;
    assert.deepEqual(
      created.session!.items.map((item) => item.problem.key),
      ['2500:A', '2500:C', '2500:D'],
    );
    f.advance(60);
    f.command(id, 'answer', {
      itemId: created.session!.items[0].id,
      result: 'independent',
    });
    f.advance(60);
    f.command(id, 'answer', {
      itemId: created.session!.items[1].id,
      result: 'hint',
      reason: '边界遗漏',
    });
    f.advance(60);
    f.command(id, 'end');

    const raw = s.externalGet<BattleChallengeSession>('battle:kaze', id)!;
    assert.equal(raw.status, 'ended');
    assert.equal(battleTheme(raw), '综合连战');
    const facts = battleFacts(s, raw);
    assert.equal(facts.theme, '综合连战');
    assert.equal(facts.problemCount, 3);
    assert.equal(facts.accepted, 2);
    assert.equal(facts.failed, 0);
    assert.equal(facts.skipped, 1);
    assert.equal(facts.bestStreak, 1);
    assert.equal(facts.score, 150);
    assert.equal(facts.durationMinutes, 3);
    assert.equal(facts.problems.length, 3);
    assert.deepEqual(facts.problems.map((p) => p.outcome), ['independent', 'hint', 'skipped']);
    assert.equal(facts.problems[2].evaluation, null);

    const at = new Date(NOW.getTime() + 300000);
    const beforeOverview = stableBackup(s);
    const overview = buildHomeOverview(s, at);
    assert.equal(stableBackup(s), beforeOverview, '首页总览必须只读');
    const card = overview.card!;
    assert.equal(card.battle.sessions, 1);
    assert.equal(card.battle.questions, 3);
    assert.equal(card.battle.answered, 2);
    assert.equal(card.battle.independent, 1);
    assert.equal(card.battle.hint, 1);
    assert.equal(card.battle.failed, 0);
    assert.equal(card.battle.unanswered, 1);
    assert.equal(card.battle.score, 150);
    assert.equal(card.battle.maxStreak, 1);
    assert.equal(card.battle.minutes, 3);
    assert.equal(card.battle.items.length, 1);
    assert.deepEqual(card.battle.items[0], {
      id,
      theme: '综合连战',
      answered: 2,
      questions: 3,
      score: 150,
      maxStreak: 1,
      completed: false,
    });
    assert.equal(card.planned, basePlanned + 3);
    assert.equal(card.completed, card.reviewCompleted + card.newCompleted + 2);
    const today = overview.week.days.find((day) => day.isToday)!;
    assert.equal(today.date, TODAY);
    assert.equal(today.planned, card.planned);
    assert.equal(today.completed, card.completed);
    assert.ok(card.preview.includes('连战 1 场，完成 2/3 题，得分 150'));
    assert.ok(card.subtitle.endsWith('连战 1 场（2/3 题）'));
    const briefingText = overview.briefing!.paragraphs
      .map((p) => p.segments.map((seg) => seg.text).join(''))
      .join('\n');
    assert.ok(briefingText.includes('含连战 1 场、2/3 题'));

    const insights = buildInsights(s, NOW);
    assert.equal(insights.battles.total, 1);
    assert.equal(insights.battles.totalProblems, 3);
    assert.equal(insights.battles.solvedProblems, 2);
    assert.equal(insights.battles.totalMinutes, 3);
    assert.equal(insights.battles.recent[0].id, id);
    assert.equal(insights.battles.recent[0].theme, '综合连战');
    assert.equal(insights.battles.recent[0].status, 'ended');

    const report = monthlyReport(s, { month: '2026-12' }, new Date('2026-12-20T00:00:00+08:00'));
    assert.equal(report.battles.length, 1);
    assert.equal(report.battles[0].theme, '综合连战');
    assert.equal(report.battles[0].status, 'ended');
    assert.equal(report.battles[0].problemCount, 3);
    assert.equal(report.battles[0].solvedCount, 2);
    assert.equal(report.battles[0].durationMinutes, 3);

    assert.deepEqual(allBattleRewards(s, 'kaze'), []);

    // 进行中（未结算）的场次不计入首页完成度。
    f.advance(300);
    const active = f.create({ count: 3, includeNew: false });
    assert.equal(active.session!.status, 'active');
    const afterActive = buildHomeOverview(s, new Date(NOW.getTime() + 360000));
    assert.equal(afterActive.card!.battle.sessions, 1);
    assert.equal(afterActive.card!.battle.answered, 2);
    assert.equal(afterActive.card!.battle.questions, 3);
  } finally {
    f.store.close();
  }
});

test('agent proposes a battle without writing, then creates and returns the entry after confirmation', async () => {
  const store = new Store(':memory:');
  try {
    store.activate('astra');
    const now = new Date();
    store.saveWeeklyGoal({ mode: 'focus', categories: ['图与树'] }, now);
    store.ingest('astra', [
      sub(1, 9500, 'A', 'WRONG_ANSWER', '2026-12-16', 1200, ['graphs']),
      sub(2, 9500, 'B', 'WRONG_ANSWER', '2026-12-16', 1200, ['trees']),
      sub(3, 9500, 'C', 'WRONG_ANSWER', '2026-12-16', 1200, ['graphs']),
      sub(4, 9500, 'D', 'WRONG_ANSWER', '2026-12-16', 1200, ['trees']),
    ]);
    const due = new Date(now.getTime() - 86400000).toISOString();
    store.saveReview('astra', '9500:A', {
      ...store.review('astra', '9500:A'),
      status: 'reviewing',
      nextReview: due,
    });
    store.saveReview('astra', '9500:B', {
      ...store.review('astra', '9500:B'),
      status: 'reviewing',
      nextReview: due,
    });
    store.enrich(
      'astra',
      [],
      [],
      Array.from({ length: 12 }, (_, i) => ({
        contestId: 9600 + i,
        index: 'A',
        name: `Graph New ${i}`,
        rating: 1300,
        tags: ['graphs'],
      })),
    );
    store.externalPut('ai', 'config', {
      baseUrl: 'https://fixture.invalid/v1',
      apiKey: 'fixture',
      model: 'fixture',
    });
    const fetchImpl: FetchLike = async (_url, init) => {
      const body = JSON.parse((init as { body: string }).body);
      const message =
        body.messages.at(-1)?.role === 'tool'
          ? { role: 'assistant', content: '已生成连战方案，等待你确认。' }
          : {
              role: 'assistant',
              content: '',
              tool_calls: [
                {
                  id: 'battle-call',
                  type: 'function',
                  function: {
                    name: 'propose_change',
                    arguments: JSON.stringify({
                      action: 'battle',
                      input: { count: 3, domain: '图论', includeNew: true },
                    }),
                  },
                },
              ],
            };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: 'battle-fixture',
          object: 'chat.completion',
          created: 1,
          model: 'fixture',
          choices: [{ index: 0, finish_reason: 'stop', message }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
      };
    };
    const service = new AgentService(store, fetchImpl);
    const session = (await service.route('sessions', 'POST', {
      context: { kind: 'general' },
    })) as Extract<AgentRecord, { kind: 'session' }>;
    const events: AgentEvent[] = [];
    for await (const event of service.run({
      sessionId: session.id,
      message: '开一局图论连战',
      requestId: crypto.randomUUID(),
    }))
      events.push(event);
    assert.equal(events.at(-1)?.type, 'complete');
    // 提案事件给聊天流的是人话摘要，不是原始 JSON。
    const proposalEvent = events.find((event) => event.type === 'proposal');
    assert.ok(proposalEvent?.text);
    assert.match(proposalEvent.text, /^方案已生成：/);
    assert.ok(!/[{}[\]"]/.test(proposalEvent.text), '提案事件文本不应是原始 JSON');

    const proposal = service
      .records()
      .find((record): record is Extract<AgentRecord, { kind: 'proposal' }> => record.kind === 'proposal')!;
    assert.equal(proposal.action, 'battle');
    assert.equal(proposal.status, 'pending');
    assert.equal(store.externalAll('battle:astra').length, 0, '确认前不得写库');
    assert.match(proposal.preview, /开启连战：图与树 · 3\/3 题/);
    assert.match(proposal.preview, /到期复习 2、待复盘 2、复习中 0、今日新知 \d+/);
    const storedInput = proposal.input as { config: Record<string, unknown>; summary: string };
    assert.equal(storedInput.config.count, 3);
    assert.equal(storedInput.config.domain, '图与树');
    assert.equal(storedInput.config.tag, null);
    assert.equal(storedInput.config.includeNew, true);
    const before = JSON.parse(proposal.preview) as { 修改前: unknown; 修改后: Record<string, unknown> };
    assert.equal(before.修改前, null);
    assert.equal(before.修改后.主题, '图与树');
    assert.equal(before.修改后.题量, 3);
    const previewSources = before.修改后.来源 as Record<string, number>;
    assert.equal(previewSources.到期复习, 2);
    assert.equal(previewSources.待复盘错题, 2);
    assert.equal(previewSources.复习中错题, 0);
    assert.ok(previewSources.今日新知 >= 0);
    assert.equal((before.修改后.题目 as unknown[]).length, 3);

    const decided = await service.decide({ id: proposal.id, approve: true });
    assert.equal((decided as { status: string }).status, 'applied');
    const result = JSON.parse((decided as { result: string }).result) as Record<string, unknown>;
    assert.equal(result.状态, '已创建');
    assert.equal(result.主题, '图与树');
    assert.equal(result.题量, 3);
    assert.deepEqual(result.来源, { 到期复习: 2, 待复盘错题: 1, 复习中错题: 0, 今日新知: 0 });
    assert.equal(result.入口, `/battle?session=${String(result.连战编号)}`);
    const stored = store.externalAll<BattleStored>('battle:astra');
    assert.equal(stored.length, 1);
    assert.equal(stored[0].ruleVersion, 'battle-2');
    assert.equal(stored[0].origin, 'agent');
    assert.equal(stored[0].status, 'active');
    assert.equal(stored[0].theme, '图与树');
    assert.equal(stored[0].items.length, 3);
    assert.equal(stored[0].id, result.连战编号);
  } finally {
    store.close();
  }
});

test('legacy battle-1 rows stay readable and are closed when a new battle-2 starts', () => {
  const legacy = JSON.parse(
    readFileSync(new URL('./fixtures/legacy-v13-with-branches.json', import.meta.url), 'utf8'),
  );
  const legacyId = '87aff36c-599e-4a95-8ab7-9c7caf82550f';
  const store = new Store(':memory:');
  try {
    store.restore(structuredClone(legacy));
    assert.equal(store.active(), 'design_seed');
    const before = store.externalGet<BattleSession>('battle:design_seed', legacyId)!;
    assert.equal(before.status, 'paused');
    assert.equal(before.skillId, 'dp');

    const service = new BattleService(store, () => NOW);
    const state = service.create({
      operationId: crypto.randomUUID(),
      count: 3,
      includeNew: false,
    });
    const id = state.session!.id;
    assert.equal(state.session!.origin, 'manual');
    assert.equal(state.session!.items.length, 3);

    const after = store.externalGet<BattleSession>('battle:design_seed', legacyId)!;
    assert.equal(after.status, 'ended');
    assert.equal(after.exhausted, false);
    assert.equal(after.revision, before.revision + 1);
    assert.equal(after.operations.length, before.operations.length + 1);
    const raw = store.externalGet<BattleStored>('battle:design_seed', id)!;
    assert.equal(raw.ruleVersion, 'battle-2');
    assert.deepEqual(allBattleRewards(store, 'design_seed'), []);

    const backup = store.backup();
    assert.equal(backup.version, 13);
    const keys = backup.external!.map((row) => `${row.namespace}\0${row.key}`);
    assert.ok(keys.includes(`battle:design_seed\0${legacyId}`));
    assert.ok(keys.includes(`battle:design_seed\0${id}`));
    const restored = new Store(':memory:');
    try {
      restored.restore(structuredClone(backup));
      assert.equal(
        restored.externalGet<{ status: string }>('battle:design_seed', legacyId)?.status,
        'ended',
      );
      assert.equal(new BattleService(restored).state(id).session!.id, id);
      const again = restored.backup();
      const againKeys = again.external!.map((row) => `${row.namespace}\0${row.key}`);
      assert.ok(againKeys.includes(`battle:design_seed\0${legacyId}`));
      assert.ok(againKeys.includes(`battle:design_seed\0${id}`));
    } finally {
      restored.close();
    }
  } finally {
    store.close();
  }
});

test('battle HTTP routes share the same state machine and require the local app header', async () => {
  const store = seededStore(new Date());
  const { app } = await buildApp(store);
  try {
    const headers = { host: '127.0.0.1:3210', 'x-review-app': '1' };
    const stateResponse = await app.inject({
      method: 'GET',
      url: '/api/training/battle?count=3&includeNew=false',
    });
    assert.equal(stateResponse.statusCode, 200);
    const stateBody = stateResponse.json();
    assert.equal(stateBody.hasOwner, true);
    assert.equal(stateBody.session, null);
    assert.equal(stateBody.preview.config.count, 3);
    assert.equal(stateBody.preview.config.includeNew, false);
    assert.equal(stateBody.preview.selected.length, 3);

    const previewResponse = await app.inject(
      '/api/training/battle/preview?count=3&domain=%E6%95%B0%E5%AD%A6',
    );
    assert.equal(previewResponse.statusCode, 200);
    assert.equal(previewResponse.json().config.domain, '数学');
    assert.equal(previewResponse.json().selected.length, 3);

    const denied = await app.inject({
      method: 'POST',
      url: '/api/training/battle',
      payload: { operationId: crypto.randomUUID(), count: 3, includeNew: false },
    });
    assert.equal(denied.statusCode, 403);
    assert.match(denied.json().error, /缺少本地应用标识/);

    const created = await app.inject({
      method: 'POST',
      url: '/api/training/battle',
      headers,
      payload: {
        operationId: crypto.randomUUID(),
        count: 3,
        includeNew: false,
        timerEnabled: false,
      },
    });
    assert.equal(created.statusCode, 200);
    const session = created.json().session;
    assert.equal(session.items.length, 3);
    assert.equal(session.timerEnabled, false);
    assert.equal(session.handleLabel, `${store.active()} · Codeforces`);

    const single = await app.inject(`/api/training/battle/${session.id}?count=3`);
    assert.equal(single.statusCode, 200);
    assert.equal(single.json().session.id, session.id);

    const first = session.items[0];
    const answered = await app.inject({
      method: 'POST',
      url: `/api/training/battle/${session.id}`,
      headers,
      payload: {
        handle: session.handle,
        operationId: crypto.randomUUID(),
        revision: session.revision,
        action: 'answer',
        itemId: first.id,
        result: 'independent',
      },
    });
    assert.equal(answered.statusCode, 200);
    assert.equal(answered.json().answeredItemId, first.id);
    assert.equal(answered.json().session.answeredCount, 1);

    const records = await app.inject('/api/training/battle/records');
    assert.equal(records.statusCode, 200);
    assert.equal(records.json().length, 1);
    assert.equal(records.json()[0].id, session.id);

    const missing = await app.inject('/api/training/battle/not-a-session');
    assert.equal(missing.statusCode, 400);
    assert.match(missing.json().error, /连战不存在/);
  } finally {
    await app.close();
    store.close();
  }
});
