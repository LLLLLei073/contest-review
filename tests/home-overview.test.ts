import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../server/store.js';
import { buildHomeOverview } from '../shared/home-overview.js';
import { ProgramService } from '../shared/program-service.js';
import { dailyPlanSchema } from '../shared/training.js';
import { NOW, TODAY, seededStore, stableBackup, sub } from './plan-fixture.js';

test('home overview returns an explicit empty state without an account', () => {
  const s = new Store(':memory:');
  try {
    const payload = buildHomeOverview(s, NOW);
    assert.equal(payload.hasOwner, false);
    assert.equal(payload.today, TODAY);
    assert.equal(payload.card, null);
    assert.equal(payload.briefing, null);
    assert.equal(payload.week.days.length, 7);
    assert.ok(payload.week.days.every((day) => day.restDay && day.badge === '休息日'));
    assert.equal(payload.week.from, '2026-12-14');
    assert.equal(payload.week.to, '2026-12-20');
    assert.equal(payload.headline.kind, 'habit');
    assert.match(payload.headline.title, /^日常训练养成 · 连续第 1 天$/);
    assert.equal(payload.headline.percent, 0);
    assert.equal(payload.headline.progressKind, 'none');
  } finally {
    s.close();
  }
});

test('home overview derives today card, week strip and briefing from real data without writing', () => {
  const s = seededStore();
  try {
    // 前一天（周三）：保存题单 2 题，当天 AC 1 题 → 上次完成率 50%。
    s.put(
      'daily_plans',
      'kaze',
      '2026-12-16',
      dailyPlanSchema.parse({
        date: '2026-12-16',
        review: [],
        newKeys: ['2100:A', '2101:A'],
        newReasons: {},
        newShortage: null,
        catalogReady: true,
        createdAt: '2026-12-16T10:00:00.000Z',
      }),
    );
    s.ingest('kaze', [sub(90, 2100, 'A', 'OK', '2026-12-16')]);
    // A 的复盘带错因，供错因分布统计。
    s.saveReview('kaze', '2500:A', {
      ...s.review('kaze', '2500:A'),
      status: 'reviewing',
      nextReview: new Date(NOW.getTime() - 3 * 86400000).toISOString(),
      reasons: ['思路缺失'],
    });
    s.combinedTrainingDay(NOW);
    const plan = s.get<{ newKeys: string[] }>('daily_plans', 'kaze', TODAY)!;
    assert.ok(plan.newKeys.length > 0);
    // 今日：AC 一道新知 + 借助提示完成一道复习。
    const [contestId, index] = plan.newKeys[0].split(':');
    s.ingest('kaze', [sub(91, Number(contestId), index, 'OK', TODAY)]);
    s.attempt('kaze', '2500:A', { result: 'hint', minutes: 18, note: '' }, NOW);

    const before = stableBackup(s);
    const payload = buildHomeOverview(s, NOW);
    assert.equal(stableBackup(s), before, '首页总览必须全程只读');
    assert.equal(payload.hasOwner, true);
    assert.equal(payload.today, TODAY);
    assert.equal(payload.week.from, '2026-12-14');
    assert.equal(payload.week.to, '2026-12-20');
    assert.equal(payload.week.days.length, 7);

    // 没有长期计划：标题退化为「日常训练养成」，天数按有训练记录的天数算（12-10 / 12-16 / 今天）。
    assert.equal(payload.headline.kind, 'habit');
    assert.equal(payload.headline.title, '日常训练养成 · 连续第 3 天');
    assert.equal(payload.headline.progressKind, 'weekly');
    assert.equal(payload.headline.percent, Math.round((payload.weekly.completed / payload.weekly.assigned) * 100));

    const today = payload.week.days.find((day) => day.isToday)!;
    assert.equal(today.date, TODAY);
    assert.equal(today.weekday, '周四');
    assert.equal(today.dayNumber, 17);
    assert.equal(today.reviewCount, 3);
    assert.equal(today.newCount, plan.newKeys.length);
    assert.equal(today.completed, 2);
    assert.equal(today.state, 'partial');
    assert.equal(today.badge, `2/${3 + plan.newKeys.length} 题`);

    // 未来有比赛的日子标出比赛，没有安排的日子标休息日。
    const contestDay = payload.week.days.find((day) => day.date === '2026-12-19')!;
    assert.equal(contestDay.contestCount, 0);
    assert.equal(contestDay.restDay, true);
    assert.equal(contestDay.badge, '休息日');

    const card = payload.card!;
    assert.ok(card);
    assert.equal(card.planned, 3 + plan.newKeys.length);
    assert.equal(card.completed, 2);
    assert.equal(card.reviewTotal, 3);
    assert.equal(card.reviewCompleted, 1);
    assert.equal(card.newTotal, plan.newKeys.length);
    assert.equal(card.newCompleted, 1);
    assert.equal(card.percent, Math.round((2 / card.planned) * 100));
    assert.equal(card.checklist.length, card.planned);
    assert.equal(card.checklist.filter((item) => item.completed).length, 2);
    assert.equal(card.attempts.total, 1);
    assert.equal(card.attempts.hint, 1);
    assert.equal(card.attempts.items[0].name, 'Task 2500A');
    assert.equal(card.acceptedToday, 1);
    assert.deepEqual(card.reasons, [{ name: '思路缺失', count: 1 }]);
    assert.equal(card.delta.previousDate, '2026-12-16');
    assert.equal(card.delta.previousPercent, 50);
    assert.equal(card.delta.value, card.percent - 50);
    assert.equal(
      card.delta.label,
      card.percent > 50 ? `↗${card.percent - 50} 分` : card.percent < 50 ? `↘${50 - card.percent} 分` : '持平',
    );
    assert.match(card.title, /^周四 · 今日训练小结$/);
    assert.match(card.subtitle, /^第 3 次训练 \| 今日 2\/\d+ 题/);
    assert.ok(card.preview.includes('完成率'));
    assert.ok(card.nextStep.includes('还剩'));

    // 复盘正文与卡片引用同一组数字，最后一段是引导语。
    assert.ok(payload.briefing);
    const text = payload.briefing.paragraphs
      .map((p) => p.segments.map((seg) => seg.text).join(''))
      .join('\n');
    assert.ok(text.includes(`${card.planned} 题`));
    assert.ok(text.includes(`${card.percent}%`));
    assert.ok(text.includes('思路缺失'));
    assert.equal(
      payload.briefing.guidance,
      '回解结合今日数据和训练安排，整理了具体表现和下一步建议。点击下方查看 👇',
    );
  } finally {
    s.close();
  }
});

test('home overview headline follows the active program and its completion percent', () => {
  const s = seededStore();
  try {
    s.combinedTrainingDay(NOW);
    const programService = new ProgramService(s, () => NOW);
    const generated = programService.generate({ duration: 7, dailyCount: 6, focus: ['数学'] });
    assert.ok(generated.draft);
    programService.activateProgram({ program: generated.draft });
    const payload = buildHomeOverview(s, NOW);
    assert.equal(payload.headline.kind, 'program');
    assert.equal(payload.headline.title, '数学训练计划 · 第 1 天');
    assert.deepEqual(payload.headline.program?.focus, ['数学']);
    assert.equal(payload.headline.program?.dayIndex, 1);
    assert.equal(payload.headline.program?.totalDays, 7);
    assert.equal(payload.headline.percent, payload.program!.percent);
    assert.equal(payload.headline.progressKind, 'program');
    assert.equal(payload.headline.percent, 0);
    // 计划覆盖的后续日期即使还没有保存题单，也应标出计划题量。
    const tomorrow = payload.week.days.find((day) => day.date === '2026-12-18')!;
    assert.ok(tomorrow.planned > 0);
    assert.equal(tomorrow.badge, `${tomorrow.planned} 题`);
    assert.ok(payload.briefing!.paragraphs[0].segments.some((s) => s.text.includes('第 1/7 天')));
  } finally {
    s.close();
  }
});

test('home overview marks a contest day in the week strip', () => {
  const s = seededStore();
  try {
    s.combinedTrainingDay(NOW);
    s.enrich(
      'kaze',
      [
        {
          id: 1900,
          name: 'Weekend Round',
          startTimeSeconds: Math.floor(new Date('2026-12-19T20:00:00+08:00').getTime() / 1000),
          durationSeconds: 7200,
        },
      ],
      [],
      [],
    );
    const payload = buildHomeOverview(s, NOW);
    const contestDay = payload.week.days.find((day) => day.date === '2026-12-19')!;
    assert.equal(contestDay.contestCount, 1);
    assert.equal(contestDay.contestName, 'Weekend Round');
    assert.equal(contestDay.badge, '比赛');
    assert.ok(contestDay.ariaLabel.includes('比赛 Weekend Round'));
  } finally {
    s.close();
  }
});
