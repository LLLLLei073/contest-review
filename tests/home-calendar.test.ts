import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../server/store.js';
import type { CFContest } from '../shared/domain.js';
import { learningNamespace, type LearningRecord } from '../shared/learning-domain.js';
import { ProgramService } from '../shared/program-service.js';
import { buildHomeCalendar, monthGridRange } from '../shared/home-calendar.js';
import { normalizeCategoryName, normalizeWeeklyGoalInput, weekStart } from '../shared/weekly.js';
import { NOW, TODAY, TOMORROW, seededStore, stableBackup, sub } from './plan-fixture.js';

test('weekly goal normalization accepts aliases, string forms and infers mode', () => {
  assert.equal(normalizeCategoryName('图论'), '图与树');
  assert.equal(normalizeCategoryName('DP'), '动态规划');
  assert.equal(normalizeCategoryName('贪心'), '贪心与构造');
  assert.equal(normalizeCategoryName('不存在的领域'), null);

  const single = normalizeWeeklyGoalInput({ categories: ['图论'] }, NOW);
  assert.equal(single.mode, 'focus');
  assert.deepEqual(single.categories, ['图与树']);
  assert.equal(single.week, weekStart(NOW));

  const balanced = normalizeWeeklyGoalInput({ categories: '数学，DP'.split('，') }, NOW);
  assert.equal(balanced.mode, 'balanced');
  assert.deepEqual(balanced.categories, ['数学', '动态规划']);

  const fromCategory = normalizeWeeklyGoalInput({ category: '贪心' }, NOW);
  assert.equal(fromCategory.mode, 'focus');
  assert.deepEqual(fromCategory.categories, ['贪心与构造']);

  assert.throws(() => normalizeWeeklyGoalInput({ mode: 'focus', categories: ['数学', 'DP'] }, NOW), /专注模式只能选择一个领域/);
  assert.throws(() => normalizeWeeklyGoalInput({ mode: 'balanced', categories: ['数学'] }, NOW), /均衡模式至少选择两个领域/);
  assert.throws(() => normalizeWeeklyGoalInput({ categories: ['量子力学'] }, NOW), /未识别的训练领域「量子力学」/);
  assert.throws(() => normalizeWeeklyGoalInput({}, NOW), /请至少选择一个训练领域/);
  assert.throws(() => normalizeWeeklyGoalInput(null, NOW), /周目标需要是一个对象/);
});

test('home calendar aggregates today plan, due reviews, program, transfers, contests, upsolve and weekly goal', () => {
  const s = seededStore();
  try {
    // 先生成并保存今天的题单（与真实使用一致：题单固定后长期计划再启用）。
    s.combinedTrainingDay(NOW);
    const programService = new ProgramService(s, () => NOW);
    const generated = programService.generate({ duration: 7, dailyCount: 6, focus: ['数学'] });
    assert.ok(generated.draft);
    programService.activateProgram({ program: generated.draft });

    const contests: CFContest[] = [
      { id: 1900, name: 'Upcoming Round', startTimeSeconds: Math.floor(new Date('2026-12-20T20:00:00+08:00').getTime() / 1000), durationSeconds: 7200 },
      { id: 1800, name: 'Past Round', startTimeSeconds: Math.floor(new Date('2026-12-01T20:00:00+08:00').getTime() / 1000), durationSeconds: 7200 },
    ];
    s.enrich('kaze', contests, [], []);
    const transfer: LearningRecord = {
      id: 'transfer-1',
      createdAt: NOW.toISOString(),
      kind: 'transfer',
      problemKey: '2500:D',
      targetKey: '2100:A',
      knowledgeIds: [],
      date: TOMORROW,
      reason: '错题迁移练习',
      result: 'pending',
      minutes: 0,
    };
    s.externalPut(learningNamespace('kaze', ''), transfer.id, transfer);
    s.addUpsolve({
      key: '2101:A',
      source: 'cf',
      contestKey: '2101',
      contestName: 'Upsolve Round',
      name: 'Catalog 1',
      url: 'https://codeforces.com/contest/2101/problem/A',
      rating: 1100,
    });

    const before = stableBackup(s);
    const range = monthGridRange(2026, 11);
    const payload = buildHomeCalendar(s, range, NOW);
    assert.equal(stableBackup(s), before, '日历查询必须全程只读');

    assert.equal(payload.today, TODAY);
    assert.equal(payload.from, range.from);
    assert.equal(payload.to, range.to);
    assert.equal(payload.days.length, 42);
    assert.equal(payload.hasOwner, true);

    const day = payload.days.find((d) => d.date === TODAY)!;
    assert.ok(day.isToday);
    assert.deepEqual(
      day.review.map((r) => [r.key, r.kind]),
      [
        ['2500:A', 'due'],
        ['2500:C', 'due'],
        ['2500:D', 'pending'],
      ],
    );
    // 今天题单中的到期复习保留逾期标记：A 逾期 3 天，C 今天到期，D 只是待复盘。
    assert.deepEqual(
      day.review.map((r) => r.overdue === true),
      [true, false, false],
    );
    assert.ok(day.newProblems.length > 0);
    assert.equal(day.newProblems[0].kind, 'new');
    assert.ok(day.newProblems.every((p) => p.href.startsWith('/today') || p.href.startsWith('/problems/')));
    assert.ok(day.program);
    assert.equal(day.program!.index, 1);
    assert.equal(day.program!.total, 7);
    assert.ok(day.program!.theme.length > 0);
    assert.ok(day.program!.problems.length > 0);
    assert.ok(day.program!.problems.every((p) => p.href === '/today?view=plan'));
    assert.deepEqual(
      day.events.map((e) => e.kind),
      ['review', 'new', 'program'],
    );

    // 今天到期的 A / C 已排进复习栏，不在「到期复习」里重复列出。
    assert.equal(day.dueReviews.length, 0);

    const tomorrow = payload.days.find((d) => d.date === TOMORROW)!;
    assert.deepEqual(
      tomorrow.dueReviews.map((t) => t.key),
      ['2500:B', '2500:F', '2500:G'],
    );
    assert.ok(tomorrow.dueReviews.every((t) => !t.overdue && t.href.startsWith('/problems/')));
    assert.equal(tomorrow.transfers.length, 1);
    assert.equal(tomorrow.transfers[0].sourceName, 'Task 2500D');
    assert.equal(tomorrow.transfers[0].name, 'Catalog 0');
    assert.equal(tomorrow.transfers[0].href, '/today?view=transfers');
    assert.ok(tomorrow.program);
    assert.equal(tomorrow.program!.index, 2);
    assert.ok(tomorrow.events.some((e) => e.kind === 'due'));
    assert.ok(tomorrow.events.some((e) => e.kind === 'transfer'));
    assert.ok(tomorrow.events.some((e) => e.kind === 'program'));

    const contestDay = payload.days.find((d) => d.date === '2026-12-20')!;
    assert.equal(contestDay.contests.length, 1);
    assert.equal(contestDay.contests[0].name, 'Upcoming Round');
    assert.equal(contestDay.contests[0].status, 'upcoming');
    assert.equal(contestDay.contests[0].href, '/contests');
    assert.ok(contestDay.events.some((e) => e.kind === 'contest'));

    assert.deepEqual(
      payload.upcomingContests.map((c) => c.name),
      ['Upcoming Round'],
    );

    assert.deepEqual(payload.todaySummary, {
      reviewCount: 3,
      newCount: day.newProblems.length,
      dueCount: 2,
      totalCount: 3 + day.newProblems.length,
      completedCount: 0,
      program: {
        index: 1,
        total: 7,
        phase: day.program!.phase,
        phaseLabel: day.program!.phaseLabel,
        theme: day.program!.theme,
      },
    });
    assert.equal(payload.weekly.goal?.mode, 'focus');
    assert.deepEqual(payload.weekly.goal?.categories, ['数学']);
    assert.equal(payload.weekly.assigned, s.weeklyProgress(NOW).assigned);
    assert.ok(payload.program);
    assert.equal(payload.program!.duration, 7);
    assert.equal(payload.program!.dailyCount, 6);
    assert.deepEqual(payload.program!.focus, ['数学']);
    assert.equal(payload.program!.startDate, TODAY);
    assert.equal(payload.upsolve.length, 1);
    assert.equal(payload.upsolve[0].name, 'Catalog 1');
    assert.equal(payload.upsolve[0].href, '/contests?view=upsolve');
  } finally {
    s.close();
  }
});

test('home calendar returns an explicit empty state without an account and validates range', () => {
  const s = new Store(':memory:');
  try {
    const payload = buildHomeCalendar(s, {}, NOW);
    assert.equal(payload.hasOwner, false);
    assert.equal(payload.today, TODAY);
    assert.equal(payload.days.length, 42);
    assert.ok(payload.days.every((d) => d.events.length === 0));
    assert.deepEqual(payload.todaySummary, {
      reviewCount: 0,
      newCount: 0,
      dueCount: 0,
      totalCount: 0,
      completedCount: 0,
      program: null,
    });
    assert.equal(payload.weekly.goal, null);
    assert.equal(payload.program, null);
    assert.deepEqual(payload.upcomingContests, []);
    assert.deepEqual(payload.upsolve, []);

    assert.throws(() => buildHomeCalendar(s, { from: TODAY }, NOW), /同时提供 from 与 to/);
    assert.throws(
      () => buildHomeCalendar(s, { from: '2026-12-01', to: '2027-02-01' }, NOW),
      /不能超过 62 天/,
    );
    assert.throws(() => buildHomeCalendar(s, { from: HERE(), to: HERE() }, NOW), /日期格式/);
    assert.throws(() => buildHomeCalendar(s, { from: '2026-02-30', to: '2026-03-01' }, NOW), /日期不存在/);
    // 默认范围：当月 6 周网格。
    const defaults = buildHomeCalendar(s, {}, NOW);
    assert.deepEqual([defaults.from, defaults.to], [monthGridRange(2026, 11).from, monthGridRange(2026, 11).to]);
  } finally {
    s.close();
  }
});

function HERE() {
  return 'not-a-date';
}

test('home calendar marks completed items from today attempts/AC as done', () => {
  const s = seededStore();
  try {
    s.combinedTrainingDay(NOW);
    const plan = s.get<{ newKeys: string[] }>('daily_plans', 'kaze', TODAY)!;
    assert.ok(plan.newKeys.length > 0);
    const firstNew = plan.newKeys[0];
    s.ingest('kaze', [
      sub(50, Number(firstNew.split(':')[0]), firstNew.split(':')[1], 'OK', TODAY),
    ]);
    const payload = buildHomeCalendar(s, monthGridRange(2026, 11), NOW);
    const day = payload.days.find((d) => d.date === TODAY)!;
    assert.equal(day.newProblems.find((p) => p.key === firstNew)?.completed, true);
    assert.equal(day.newProblems.find((p) => p.key === firstNew)?.phase, 'done');
    assert.equal(payload.todaySummary.completedCount, 1);
  } finally {
    s.close();
  }
});
