import { localDay, problemKey, type CoreStore } from './core-store.js';
import { atcoderProfile } from './atcoder.js';
import type { Attempt, CFSubmission, Problem } from './domain.js';
import { battleNamespace, battleOwner } from './battle-service.js';
import {
  battleChallengeSessionSchema,
  battleStats,
  isChallengeSession,
  type BattleChallengeSession,
  type BattleStored,
} from './battle-domain.js';
import {
  addDaysToDateString,
  buildHomeCalendar,
  localNoon,
  weekStartOf,
  type CalendarDay,
  type CalendarTask,
  type HomeCalendarPayload,
} from './home-calendar.js';
import type { DailyPlan } from './training.js';
import { combinedDailyNamespace } from './training-baseline.js';

export type HomeWeekState = 'done' | 'partial' | 'todo' | 'rest' | 'contest';

export interface HomeWeekDay {
  date: string;
  /** 周一…周日 */
  weekday: string;
  /** 一…日 */
  weekdayShort: string;
  dayNumber: number;
  isToday: boolean;
  isPast: boolean;
  planned: number;
  completed: number;
  percent: number;
  reviewCount: number;
  newCount: number;
  dueCount: number;
  contestCount: number;
  contestName: string | null;
  restDay: boolean;
  /** 当天是否有真实训练记录（公开提交、重做、复盘或完成的题单）。 */
  hasTraining: boolean;
  state: HomeWeekState;
  badge: string;
  ariaLabel: string;
}

export interface HomeHeadline {
  kind: 'program' | 'habit';
  title: string;
  percent: number;
  progressKind: 'program' | 'weekly' | 'none';
  progressLabel: string;
  program: {
    id: string;
    focus: string[];
    dayIndex: number;
    totalDays: number;
    phaseLabel: string;
    theme: string | null;
  } | null;
  /** 有训练记录的天数；0 表示还没有记录。 */
  activeDays: number;
  /** 展示用天数：没有记录时按第 1 天起始。 */
  streakDays: number;
}

export interface HomeBriefingSegment {
  text: string;
  emphasis?: boolean;
}

export interface HomeBriefingParagraph {
  segments: HomeBriefingSegment[];
}

export interface HomeBriefing {
  paragraphs: HomeBriefingParagraph[];
  guidance: string;
}

export interface TodaySummaryChecklistItem {
  key: string;
  name: string;
  kind: 'review' | 'new';
  kindLabel: string;
  completed: boolean;
  overdue: boolean;
  statusLabel: string;
  href: string;
}

export interface TodaySummaryAttempt {
  key: string;
  name: string;
  result: 'independent' | 'hint' | 'failed';
  resultLabel: string;
  minutes: number;
}

export interface TodaySummaryBattleSession {
  id: string;
  theme: string;
  answered: number;
  questions: number;
  score: number;
  maxStreak: number;
  completed: boolean;
}
export interface TodaySummaryBattle {
  sessions: number;
  questions: number;
  answered: number;
  independent: number;
  hint: number;
  failed: number;
  unanswered: number;
  score: number;
  maxStreak: number;
  minutes: number;
  items: TodaySummaryBattleSession[];
}
export interface TodaySummaryCard {
  title: string;
  subtitle: string;
  /** 0–100 的今日完成率（环形进度）。 */
  percent: number;
  completed: number;
  planned: number;
  reviewTotal: number;
  reviewCompleted: number;
  newTotal: number;
  newCompleted: number;
  dueCount: number;
  overdueCount: number;
  trainingCount: number;
  delta: {
    value: number;
    direction: 'up' | 'down' | 'flat' | 'none';
    label: string;
    previousDate: string | null;
    previousPercent: number | null;
  };
  preview: string;
  checklist: TodaySummaryChecklistItem[];
  attempts: {
    total: number;
    independent: number;
    hint: number;
    failed: number;
    items: TodaySummaryAttempt[];
  };
  acceptedToday: number;
  reasons: { name: string; count: number }[];
  nextStep: string;
  /** 今日已结算的连战场次（未结束/仅开局不改变完成度）。 */
  battle: TodaySummaryBattle;
}

export interface HomeOverviewPayload {
  today: string;
  hasOwner: boolean;
  headline: HomeHeadline;
  week: { from: string; to: string; days: HomeWeekDay[] };
  briefing: HomeBriefing | null;
  /** AI 未配置时同样返回；未绑定账号时为 null。 */
  card: TodaySummaryCard | null;
  todaySummary: HomeCalendarPayload['todaySummary'];
  weekly: HomeCalendarPayload['weekly'];
  program: HomeCalendarPayload['program'];
  generatedAt: string;
}

const WEEKDAY_SHORT = ['一', '二', '三', '四', '五', '六', '日'];
const WEEKDAY_LONG = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const ATTEMPT_LABELS: Record<TodaySummaryAttempt['result'], string> = {
  independent: '独立做对',
  hint: '借助提示',
  failed: '仍未做出',
};

function profilesOf(store: CoreStore): string[] {
  const cf = store.active();
  const ac = store.activeAtcoder();
  return [cf, ac ? atcoderProfile(ac) : ''].filter(Boolean) as string[];
}

function emptyBattleSummary(): TodaySummaryBattle {
  return {
    sessions: 0,
    questions: 0,
    answered: 0,
    independent: 0,
    hint: 0,
    failed: 0,
    unanswered: 0,
    score: 0,
    maxStreak: 0,
    minutes: 0,
    items: [],
  };
}
function battleSessionsOf(store: CoreStore): BattleChallengeSession[] {
  const owner = battleOwner(store);
  if (!owner) return [];
  return store
    .externalAll<BattleStored>(battleNamespace(owner))
    .filter(isChallengeSession)
    .map((session) => battleChallengeSessionSchema.parse(session));
}
/** 按本地结束日聚合已结算的 battle-2 场次，供小结卡与周条复用。 */
function battlesByDayOf(store: CoreStore): Map<string, TodaySummaryBattle> {
  const map = new Map<string, TodaySummaryBattle>();
  const sessions = battleSessionsOf(store).filter(
    (session) => session.status === 'ended' && !!session.endedAt,
  );
  sessions.sort((a, b) => (a.endedAt ?? '').localeCompare(b.endedAt ?? '') || a.id.localeCompare(b.id));
  for (const session of sessions) {
    const day = localDay(new Date(session.endedAt!));
    const stats = battleStats(session);
    if (!stats.answered) continue;
    const aggregate = map.get(day) ?? emptyBattleSummary();
    aggregate.sessions++;
    aggregate.questions += stats.total;
    aggregate.answered += stats.answered;
    aggregate.independent += stats.independent;
    aggregate.hint += stats.hint;
    aggregate.failed += stats.failed;
    aggregate.unanswered += stats.unanswered;
    aggregate.score += stats.score;
    aggregate.maxStreak = Math.max(aggregate.maxStreak, stats.maxStreak);
    aggregate.minutes += Math.round(stats.durationSeconds / 60);
    aggregate.items.push({
      id: session.id,
      theme: session.theme,
      answered: stats.answered,
      questions: stats.total,
      score: stats.score,
      maxStreak: stats.maxStreak,
      completed: stats.unanswered === 0,
    });
    map.set(day, aggregate);
  }
  return map;
}

/**
 * 有训练记录的本地日期：公开提交、重做尝试、复盘痕迹与已完成的题单条目。
 * 与「连续第 N 天」口径一致——按天去重，而不是按提交次数。
 */
function trainingDays(store: CoreStore, today: string): Set<string> {
  const days = new Set<string>();
  const add = (day: string | null | undefined) => {
    if (day && day <= today) days.add(day);
  };
  for (const profile of profilesOf(store)) {
    for (const s of store.all<CFSubmission>('submissions', profile))
      add(localDay(new Date(s.creationTimeSeconds * 1000)));
    for (const a of store.all<Attempt>('attempts', profile)) add(localDay(new Date(a.createdAt)));
  }
  for (const row of store.combinedProblems()) {
    const r = row.review;
    add(r.lastEvaluatedDay);
    if (r.firstRedoAt) add(localDay(new Date(r.firstRedoAt)));
    if (r.firstReflectionAt) add(localDay(new Date(r.firstReflectionAt)));
    add(r.awaitingEvaluation?.date);
  }
  const cf = store.active();
  const plans: DailyPlan[] = [
    ...(cf ? store.all<DailyPlan>('daily_plans', cf) : []),
    ...store.externalAll<DailyPlan>(combinedDailyNamespace(store)),
  ];
  for (const plan of plans)
    if (plan.review.some((item) => !!item.completedAt)) add(plan.date);
  for (const session of battleSessionsOf(store)) {
    if (session.status !== 'ended' || !session.endedAt) continue;
    if (battleStats(session).answered > 0) add(localDay(new Date(session.endedAt)));
  }
  return days;
}

function percentOf(done: number, total: number): number {
  if (!total) return 0;
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
}

function taskKindLabel(task: CalendarTask): string {
  if (task.kind === 'new') return '新知';
  if (task.kind === 'due') return '到期复习';
  if (task.kind === 'pending') return '待复盘';
  if (task.kind === 'reflection') return '首轮反思';
  return '待评价';
}

function taskStatusLabel(task: CalendarTask): string {
  if (task.completed) return '已完成';
  if (task.phase === 'reflection') return '待反思';
  if (task.phase === 'evaluation') return '待评价';
  return '待完成';
}

function dayPlannedCount(day: CalendarDay | undefined): number {
  if (!day) return 0;
  const base = day.review.length + day.newProblems.length + day.dueReviews.length + day.transfers.length;
  if (base > 0) return base;
  return day.program?.problems.length ?? 0;
}

function dayCompletedCount(day: CalendarDay | undefined): number {
  if (!day) return 0;
  return (
    day.review.filter((task) => task.completed).length +
    day.newProblems.filter((task) => task.completed).length
  );
}

function buildWeekDays(
  from: string,
  today: string,
  dayMap: Map<string, CalendarDay>,
  activeDays?: Set<string>,
  battleByDay?: Map<string, TodaySummaryBattle>,
): HomeWeekDay[] {
  const list: HomeWeekDay[] = [];
  let cursor = from;
  for (let i = 0; i < 7; i++) {
    const date = cursor;
    const day = dayMap.get(date);
    const isToday = date === today;
    const isPast = date < today;
    const reviewCount = day?.review.length ?? 0;
    const newCount = day?.newProblems.length ?? 0;
    const dueCount = day?.dueReviews.length ?? 0;
    const battle = battleByDay?.get(date);
    const planned = dayPlannedCount(day) + (battle?.questions ?? 0);
    const completed = dayCompletedCount(day) + (battle?.answered ?? 0);
    const contests = day?.contests ?? [];
    const contestCount = contests.length;
    const contestName = contests[0]?.name ?? null;
    const hasTraining = activeDays?.has(date) ?? false;
    const restDay = planned === 0 && contestCount === 0 && !hasTraining;
    let state: HomeWeekState;
    if (restDay) state = 'rest';
    else if (planned === 0 && contestCount > 0) state = 'contest';
    else if (planned === 0 && hasTraining) state = 'done';
    else if (completed >= planned) state = 'done';
    else if (completed > 0) state = 'partial';
    else state = 'todo';
    const badge = contestCount
      ? '比赛'
      : restDay
        ? '休息日'
        : planned === 0 && hasTraining
          ? '已训练'
          : isToday
            ? `${completed}/${planned} 题`
            : `${planned} 题`;
    const noon = localNoon(date);
    const weekday = WEEKDAY_LONG[i];
    const summary = contestCount
      ? `比赛 ${contestName ?? ''}`.trim()
      : restDay
        ? '休息日'
        : planned === 0 && hasTraining
          ? '有训练记录'
          : `计划 ${planned} 题，已完成 ${completed} 题`;
    list.push({
      date,
      weekday,
      weekdayShort: WEEKDAY_SHORT[i],
      dayNumber: noon.getDate(),
      isToday,
      isPast,
      planned,
      completed,
      percent: percentOf(completed, planned),
      reviewCount,
      newCount,
      dueCount,
      contestCount,
      contestName,
      restDay,
      hasTraining,
      state,
      badge,
      ariaLabel: `${noon.getMonth() + 1} 月 ${noon.getDate()} 日 ${weekday}，${summary}`,
    });
    cursor = addDaysToDateString(date, 1);
  }
  return list;
}

/**
 * 首页总览：顶部计划标题与进度、本周七天安排、复盘正文、今日训练小结卡。
 * 全程只读，不落库；所有数字都从真实训练记录派生，AI 未配置时同样可用。
 */
export function buildHomeOverview(store: CoreStore, now = new Date()): HomeOverviewPayload {
  const today = localDay(now);
  const weekFrom = weekStartOf(today);
  const weekTo = addDaysToDateString(weekFrom, 6);
  // 历史窗口用于「较上次」对比；连同本周一起控制在 62 天限制内。
  const historyFrom = addDaysToDateString(today, -34);
  const from = historyFrom < weekFrom ? historyFrom : weekFrom;
  const to = weekTo > today ? weekTo : today;
  const calendar = buildHomeCalendar(store, { from, to }, now);
  const dayMap = new Map(calendar.days.map((day) => [day.date, day]));
  const generatedAt = now.toISOString();

  if (!calendar.hasOwner) {
    const emptyCard: TodaySummaryCard | null = null;
    return {
      today,
      hasOwner: false,
      headline: {
        kind: 'habit',
        title: '日常训练养成 · 连续第 1 天',
        percent: 0,
        progressKind: 'none',
        progressLabel: '训练进度',
        program: null,
        activeDays: 0,
        streakDays: 1,
      },
      week: { from: weekFrom, to: weekTo, days: buildWeekDays(weekFrom, today, dayMap) },
      briefing: null,
      card: emptyCard,
      todaySummary: calendar.todaySummary,
      weekly: calendar.weekly,
      program: calendar.program,
      generatedAt,
    };
  }

  const activeDaySet = trainingDays(store, today);
  const activeDays = activeDaySet.size;
  const streakDays = Math.max(1, activeDays);

  /* ---- 顶部标题：长期计划优先，否则按有训练记录的天数计「日常训练养成」 ---- */
  const program = calendar.program;
  let dayIndex = 1;
  if (program) {
    dayIndex =
      program.currentIndex != null
        ? program.currentIndex + 1
        : today < program.startDate
          ? 1
          : today > program.endDate
            ? program.duration
            : 1;
  }
  const weeklyGoal = calendar.weekly.goal;
  const weeklyPercent = weeklyGoal
    ? percentOf(calendar.weekly.completed, calendar.weekly.assigned)
    : 0;
  const percent = program ? program.percent : weeklyGoal ? weeklyPercent : 0;
  const progressKind: HomeHeadline['progressKind'] = program
    ? 'program'
    : weeklyGoal
      ? 'weekly'
      : 'none';
  const headline: HomeHeadline = {
    kind: program ? 'program' : 'habit',
    title: program
      ? `${program.focus.join('、')}训练计划 · 第 ${dayIndex} 天`
      : `日常训练养成 · 连续第 ${streakDays} 天`,
    percent,
    progressKind,
    progressLabel: program
      ? '当前计划完成度'
      : weeklyGoal
        ? '本周目标完成度'
        : '训练进度',
    program: program
      ? {
          id: program.id,
          focus: [...program.focus],
          dayIndex,
          totalDays: program.duration,
          phaseLabel: dayMap.get(today)?.program?.phaseLabel ?? '',
          theme: program.currentTheme,
        }
      : null,
    activeDays,
    streakDays,
  };

  const battleByDay = battlesByDayOf(store);
  const battleToday = battleByDay.get(today) ?? emptyBattleSummary();
  const weekDays = buildWeekDays(weekFrom, today, dayMap, activeDaySet, battleByDay);

  /* ---- 今日训练小结卡：全部从今日题单、尝试、AC、连战与错因派生 ---- */
  const todayDay = dayMap.get(today);
  const reviewTasks = todayDay?.review ?? [];
  const newTasks = todayDay?.newProblems ?? [];
  const reviewTotal = reviewTasks.length;
  const newTotal = newTasks.length;
  const reviewCompleted = reviewTasks.filter((task) => task.completed).length;
  const newCompleted = newTasks.filter((task) => task.completed).length;
  const plannedBase = reviewTotal + newTotal;
  const planned = plannedBase + battleToday.questions;
  const completed = reviewCompleted + newCompleted + battleToday.answered;
  const percentToday = percentOf(completed, planned);
  const overdueCount = reviewTasks.filter((task) => task.overdue).length;
  const dueCount = calendar.todaySummary.dueCount;

  // 「较上次」：最近一个此前有排定题单的日期，按同一「完成题数 / 计划题数」口径比较。
  let previousDate: string | null = null;
  let previousPercent: number | null = null;
  let previousCompleted = 0;
  let previousPlanned = 0;
  for (let i = 1; i <= 34; i++) {
    const date = addDaysToDateString(today, -i);
    const day = dayMap.get(date);
    const battle = battleByDay.get(date);
    const dayPlanned = (day ? day.review.length + day.newProblems.length : 0) + (battle?.questions ?? 0);
    if (!day && !battle) continue;
    if (dayPlanned === 0) continue;
    previousDate = date;
    previousPlanned = dayPlanned;
    previousCompleted = (day ? dayCompletedCount(day) : 0) + (battle?.answered ?? 0);
    previousPercent = percentOf(previousCompleted, previousPlanned);
    break;
  }
  const deltaValue = previousPercent === null ? 0 : percentToday - previousPercent;
  const delta: TodaySummaryCard['delta'] =
    previousPercent === null
      ? {
          value: 0,
          direction: 'none',
          label: '首次记录',
          previousDate: null,
          previousPercent: null,
        }
      : {
          value: deltaValue,
          direction: deltaValue > 0 ? 'up' : deltaValue < 0 ? 'down' : 'flat',
          label:
            deltaValue > 0
              ? `↗${deltaValue} 分`
              : deltaValue < 0
                ? `↘${Math.abs(deltaValue)} 分`
                : '持平',
          previousDate,
          previousPercent,
        };

  // 重做结果：当天的尝试记录。
  const profiles = profilesOf(store);
  const attemptsRaw = profiles
    .flatMap((profile) => store.all<Attempt>('attempts', profile))
    .filter((attempt) => localDay(new Date(attempt.createdAt)) === today)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const rows = store.combinedProblems();
  const rowByKey = new Map(rows.map((row) => [row.key, row]));
  const known = profiles.flatMap((profile) => store.all<Problem>('problems', profile));
  const knownByKey = new Map(known.map((problem) => [problem.key, problem]));
  const nameOf = (key: string) =>
    rowByKey.get(key)?.name ?? knownByKey.get(key)?.name ?? key;
  const attemptItems: TodaySummaryAttempt[] = attemptsRaw.map((attempt) => ({
    key: attempt.problemKey,
    name: nameOf(attempt.problemKey),
    result: attempt.result,
    resultLabel: ATTEMPT_LABELS[attempt.result],
    minutes: attempt.minutes,
  }));
  const attemptCounts = {
    total: attemptItems.length,
    independent: attemptItems.filter((a) => a.result === 'independent').length,
    hint: attemptItems.filter((a) => a.result === 'hint').length,
    failed: attemptItems.filter((a) => a.result === 'failed').length,
  };

  // 今日新增 AC（去重题目）。
  const acceptedKeys = new Set<string>();
  for (const profile of profiles)
    for (const s of store.all<CFSubmission>('submissions', profile))
      if (
        s.verdict === 'OK' &&
        !s.author.teamId &&
        localDay(new Date(s.creationTimeSeconds * 1000)) === today
      )
        acceptedKeys.add(problemKey(s));
  const acceptedToday = acceptedKeys.size;

  // 错因分布：今日题单、今日 AC 与今日尝试过的问题，按复盘记录里的 reasons 计数。
  const touchedKeys = new Set<string>([
    ...reviewTasks.map((task) => task.key),
    ...newTasks.map((task) => task.key),
    ...attemptItems.map((item) => item.key),
    ...acceptedKeys,
  ]);
  const reasonCounts = new Map<string, number>();
  for (const key of touchedKeys) {
    const review = rowByKey.get(key)?.review;
    if (!review) continue;
    for (const reason of new Set(review.reasons)) {
      if (!reason.trim()) continue;
      reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
    }
  }
  const reasons = [...reasonCounts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 5);

  const checklist: TodaySummaryChecklistItem[] = [
    ...reviewTasks.map((task) => ({
      key: task.key,
      name: task.name,
      kind: 'review' as const,
      kindLabel: taskKindLabel(task),
      completed: task.completed,
      overdue: !!task.overdue,
      statusLabel: taskStatusLabel(task),
      href: task.href,
    })),
    ...newTasks.map((task) => ({
      key: task.key,
      name: task.name,
      kind: 'new' as const,
      kindLabel: taskKindLabel(task),
      completed: task.completed,
      overdue: false,
      statusLabel: taskStatusLabel(task),
      href: task.href,
    })),
  ];

  const remaining = checklist.filter((item) => !item.completed);
  let nextStep: string;
  if (planned === 0) {
    if ((todayDay?.contests.length ?? 0) > 0) nextStep = '今天没有排定训练题单，可以关注今天的比赛安排，或到今日训练查看题单。';
    else nextStep = '今天没有排定训练题单，可以点「调整计划」让回解排一份，或去错题本挑一题重做。';
  } else if (remaining.length > 0) {
    nextStep = `还剩 ${remaining.length} 题未完成，先从「${remaining[0].name}」开始${
      overdueCount > 0 ? `，并优先处理 ${overdueCount} 道逾期复习` : ''
    }。`;
  } else if ((todayDay?.dueReviews.length ?? 0) > 0) {
    nextStep = `今日题单已完成，另有 ${todayDay!.dueReviews.length} 题到期复习未排入题单，可到今日训练查看。`;
  } else if (acceptedToday > 0 && attemptCounts.failed > 0) {
    nextStep = '今日题单已完成；仍有未做出的重做记录，建议整理错因后再做一次迁移重做。';
  } else if (battleToday.sessions > 0 && plannedBase === 0) {
    nextStep = `今天完成了 ${battleToday.sessions} 场连战（${battleToday.answered}/${battleToday.questions} 题），可以到错题本复盘错因，或去今日训练领取下一份题单。`;
  } else if (battleToday.sessions > 0) {
    nextStep = `今日题单已全部完成，连战完成 ${battleToday.sessions} 场（${battleToday.answered}/${battleToday.questions} 题）；可以整理错因，或去错题本做一次迁移重做。`;
  } else {
    nextStep = '今日题单已全部完成，可以整理错因，或去错题本做一次迁移重做。';
  }

  const preview =
    planned === 0
      ? `今天没有排定题单。${attemptCounts.total ? `今天已有 ${attemptCounts.total} 次重做记录。` : ''}`
      : `今天计划 ${planned} 题，已完成 ${completed} 题，完成率 ${percentToday}%；复习 ${reviewCompleted}/${reviewTotal}、新知 ${newCompleted}/${newTotal}。` +
        (battleToday.sessions
          ? `连战 ${battleToday.sessions} 场，完成 ${battleToday.answered}/${battleToday.questions} 题，得分 ${battleToday.score}。`
          : '') +
        (attemptCounts.total
          ? `重做 ${attemptCounts.total} 次（独立做对 ${attemptCounts.independent}、借助提示 ${attemptCounts.hint}、仍未做出 ${attemptCounts.failed}）。`
          : '今天还没有重做记录。') +
        (reasons.length ? `主要错因：${reasons[0].name}。` : '');

  const weekday = WEEKDAY_LONG[(localNoon(today).getDay() + 6) % 7];
  const card: TodaySummaryCard = {
    title: `${weekday} · 今日训练小结`,
    subtitle:
      `第 ${streakDays} 次训练 | 今日 ${completed}/${planned} 题 · 复习 ${reviewTotal} · 新知 ${newTotal}` +
      (battleToday.sessions
        ? ` · 连战 ${battleToday.sessions} 场（${battleToday.answered}/${battleToday.questions} 题）`
        : ''),
    percent: percentToday,
    completed,
    planned,
    reviewTotal,
    reviewCompleted,
    newTotal,
    newCompleted,
    dueCount,
    overdueCount,
    trainingCount: streakDays,
    delta,
    preview,
    checklist,
    attempts: { ...attemptCounts, items: attemptItems },
    acceptedToday,
    reasons,
    nextStep,
    battle: battleToday,
  };

  /* ---- 智能体复盘正文：与卡片一一对应的真实数据，不依赖 AI ---- */
  const firstParagraph: HomeBriefingSegment[] = [
    { text: planned > 0 ? '今天计划 ' : '今天暂时没有排定题单' },
  ];
  if (planned > 0) {
    firstParagraph.push(
      { text: `${planned} 题`, emphasis: true },
      { text: '，已完成 ' },
      { text: `${completed} 题`, emphasis: true },
      { text: '，完成率 ' },
      { text: `${percentToday}%`, emphasis: true },
    );
    if (battleToday.sessions > 0)
      firstParagraph.push({
        text: `（含连战 ${battleToday.sessions} 场、${battleToday.answered}/${battleToday.questions} 题）`,
      });
    firstParagraph.push({ text: '。' });
  } else {
    firstParagraph.push({ text: '。' });
  }
  if (program) {
    firstParagraph.push(
      { text: '长期计划主攻 ' },
      { text: program.focus.join('、'), emphasis: true },
      { text: `，第 ${dayIndex}/${program.duration} 天` },
      { text: program.currentTheme ? `（${program.currentTheme}）` : '' },
      { text: '。' },
    );
  } else if (weeklyGoal) {
    firstParagraph.push(
      { text: '本周目标 ' },
      {
        text: `${weeklyGoal.mode === 'focus' ? '专注' : '均衡'} · ${weeklyGoal.categories.join('、')}`,
        emphasis: true,
      },
      { text: `，已安排 ${calendar.weekly.assigned} 题、完成 ${calendar.weekly.completed} 题。` },
    );
  } else {
    firstParagraph.push({ text: '尚未设定本周目标，可点下方「调整计划」让回解排一份。' });
  }

  const secondParagraph: HomeBriefingSegment[] = [];
  if (planned > 0) {
    secondParagraph.push(
      { text: '今日题单：复习 ' },
      { text: `${reviewTotal} 题`, emphasis: true },
      { text: `（到期 ${dueCount} 题${overdueCount > 0 ? `、逾期 ${overdueCount} 题` : ''}）、新知 ` },
      { text: `${newTotal} 题`, emphasis: true },
      { text: '。' },
    );
  }
  if (attemptCounts.total > 0) {
    secondParagraph.push(
      { text: '重做 ' },
      { text: `${attemptCounts.total} 次`, emphasis: true },
      {
        text: `：独立做对 ${attemptCounts.independent}、借助提示 ${attemptCounts.hint}、仍未做出 ${attemptCounts.failed}。`,
      },
    );
  } else {
    secondParagraph.push({ text: '今天还没有重做记录。' });
  }
  if (battleToday.sessions > 0) {
    secondParagraph.push(
      { text: '连战 ' },
      { text: `${battleToday.sessions} 场`, emphasis: true },
      {
        text: `：完成 ${battleToday.answered}/${battleToday.questions} 题，独立做对 ${battleToday.independent}、借助提示 ${battleToday.hint}、没做出来 ${battleToday.failed}，得分 ${battleToday.score}。`,
      },
    );
  }
  if (acceptedToday > 0) {
    secondParagraph.push({ text: '新增 AC ' }, { text: `${acceptedToday} 题`, emphasis: true }, { text: '。' });
  }

  const thirdParagraph: HomeBriefingSegment[] = [];
  if (reasons.length) {
    thirdParagraph.push(
      { text: '错因分布：' },
      { text: reasons[0].name, emphasis: true },
      {
        text: ` 出现 ${reasons[0].count} 次${
          reasons.length > 1
            ? `，其后是 ${reasons.slice(1, 3).map((r) => `${r.name}（${r.count}）`).join('、')}`
            : ''
        }。`,
      },
    );
  } else {
    thirdParagraph.push({ text: '错题本里今天还没有可归因的错因记录。' });
  }
  thirdParagraph.push({ text: '下一步：' }, { text: nextStep, emphasis: true });

  const briefing: HomeBriefing = {
    paragraphs: [
      { segments: firstParagraph },
      { segments: secondParagraph },
      { segments: thirdParagraph },
    ],
    guidance: '回解结合今日数据和训练安排，整理了具体表现和下一步建议。点击下方查看 👇',
  };

  return {
    today,
    hasOwner: true,
    headline,
    week: { from: weekFrom, to: weekTo, days: weekDays },
    briefing,
    card,
    todaySummary: calendar.todaySummary,
    weekly: calendar.weekly,
    program: calendar.program,
    generatedAt,
  };
}
