import { localDay, type CoreStore } from './core-store.js';
import type { CFContest } from './domain.js';
import {
  phaseLabels,
  programProgress,
  roleLabels,
  type ProgramPhase,
  type ProgramProblem,
  type TrainingProgram,
} from './program-domain.js';
import { categoryNames, dailyPlanSchema, type Catalog, type DailyPlan } from './training.js';
import { learningNamespace, type LearningRecord } from './learning-domain.js';
import { weekStart } from './weekly.js';
import {
  acceptedDaysOf,
  baselineTrainingPlan,
  combinedDailyNamespace,
  reservedTransfersOf,
} from './training-baseline.js';

export type CalendarEventKind =
  | 'review'
  | 'new'
  | 'due'
  | 'program'
  | 'transfer'
  | 'contest'
  | 'upsolve';

export interface CalendarTask {
  key: string;
  name: string;
  rating: number | null;
  source: 'cf' | 'atcoder' | 'luogu';
  kind: 'due' | 'pending' | 'reflection' | 'evaluation' | 'new';
  phase: 'redo' | 'reflection' | 'evaluation' | 'done';
  completed: boolean;
  reason?: string;
  url?: string;
  href: string;
  overdue?: boolean;
}

export interface CalendarProgramDay {
  index: number;
  total: number;
  phase: ProgramPhase;
  phaseLabel: string;
  theme: string;
  focus: string[];
  problems: {
    key: string;
    name: string;
    rating: number | null;
    role: ProgramProblem['role'];
    roleLabel: string;
    href: string;
  }[];
}

export interface CalendarContest {
  id: string;
  name: string;
  day: string;
  startTimeSeconds: number;
  status: 'upcoming' | 'ongoing' | 'recent';
  href: string;
}

export interface CalendarTransfer {
  key: string;
  name: string;
  sourceProblemKey: string;
  sourceName: string;
  href: string;
}

export interface CalendarDay {
  date: string;
  isToday: boolean;
  review: CalendarTask[];
  newProblems: CalendarTask[];
  dueReviews: CalendarTask[];
  program: CalendarProgramDay | null;
  transfers: CalendarTransfer[];
  contests: CalendarContest[];
  events: { kind: CalendarEventKind; count: number }[];
}

export interface HomeCalendarSummary {
  reviewCount: number;
  newCount: number;
  dueCount: number;
  totalCount: number;
  completedCount: number;
  program: {
    index: number;
    total: number;
    phase: ProgramPhase;
    phaseLabel: string;
    theme: string;
  } | null;
}

export interface HomeCalendarPayload {
  from: string;
  to: string;
  today: string;
  hasOwner: boolean;
  days: CalendarDay[];
  todaySummary: HomeCalendarSummary;
  weekly: {
    goal: { week: string; mode: 'focus' | 'balanced'; categories: string[] } | null;
    assigned: number;
    completed: number;
    coverage: Record<string, number>;
  };
  program: {
    id: string;
    duration: 7 | 14;
    dailyCount: number;
    focus: string[];
    style: string;
    startDate: string;
    endDate: string;
    percent: number;
    doneDays: number;
    currentIndex: number | null;
    currentTheme: string | null;
  } | null;
  upcomingContests: CalendarContest[];
  upsolve: {
    key: string;
    name: string;
    source: string;
    contestName: string;
    rating: number | null;
    href: string;
  }[];
  generatedAt: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 把 YYYY-MM-DD 解析为本地中午，避免夏令时/时区把日期挪一天。 */
export function localNoon(date: string): Date {
  if (!DATE_RE.test(date)) throw new Error(`日期格式应为 YYYY-MM-DD：${date}`);
  const [y, m, d] = date.split('-').map(Number);
  const value = new Date(y, m - 1, d, 12, 0, 0, 0);
  if (value.getFullYear() !== y || value.getMonth() !== m - 1 || value.getDate() !== d)
    throw new Error(`日期不存在：${date}`);
  return value;
}

export function addDaysToDateString(date: string, days: number): string {
  const value = localNoon(date);
  value.setDate(value.getDate() + days);
  return localDay(value);
}

/** 与日期选择器相同的 6 周网格（周一起始），包含当月与相邻月份的补位日期。 */
export function monthGridRange(year: number, monthIndex: number): { from: string; to: string } {
  const first = new Date(year, monthIndex, 1, 12, 0, 0, 0);
  const offset = (first.getDay() + 6) % 7;
  const start = new Date(year, monthIndex, 1 - offset, 12, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 41);
  return { from: localDay(start), to: localDay(end) };
}

function datesBetween(from: string, to: string): string[] {
  const start = localNoon(from);
  const end = localNoon(to);
  if (start.getTime() > end.getTime()) throw new Error('日历起始日期不能晚于结束日期');
  const list: string[] = [];
  for (const cursor = new Date(start); cursor.getTime() <= end.getTime(); cursor.setDate(cursor.getDate() + 1))
    list.push(localDay(cursor));
  if (list.length > 62) throw new Error('日历查询范围不能超过 62 天');
  return list;
}

export interface CalendarQuery {
  from?: string;
  to?: string;
}

function resolveRange(query: CalendarQuery, now: Date): { from: string; to: string } {
  const from = typeof query.from === 'string' ? query.from.trim() : '';
  const to = typeof query.to === 'string' ? query.to.trim() : '';
  if (!from && !to) return monthGridRange(now.getFullYear(), now.getMonth());
  if (!from || !to) throw new Error('日历查询需要同时提供 from 与 to（YYYY-MM-DD）');
  localNoon(from);
  localNoon(to);
  return { from, to };
}

const KIND_ORDER: CalendarEventKind[] = ['review', 'new', 'due', 'program', 'transfer', 'contest'];

interface ProblemInfo {
  key: string;
  name: string;
  rating: number | null;
  source: 'cf' | 'atcoder' | 'luogu';
  url: string;
}

/**
 * 首页日历与活动面板的真实数据：
 * 今日题单（只读基线）、已保存的未来题单、长期计划、到期复习、迁移任务、比赛与补题、周目标进度。
 * 全程只读，不落库、不改写任何计划。
 */
export function buildHomeCalendar(
  store: CoreStore,
  query: CalendarQuery = {},
  now = new Date(),
): HomeCalendarPayload {
  const { from, to } = resolveRange(query, now);
  const dates = datesBetween(from, to);
  const today = localDay(now);
  const cf = store.active();
  const ac = store.activeAtcoder();
  const hasOwner = !!(cf || ac);
  const generatedAt = now.toISOString();

  const emptySummary: HomeCalendarSummary = {
    reviewCount: 0,
    newCount: 0,
    dueCount: 0,
    totalCount: 0,
    completedCount: 0,
    program: null,
  };
  if (!hasOwner) {
    return {
      from,
      to,
      today,
      hasOwner: false,
      days: dates.map((date) => ({
        date,
        isToday: date === today,
        review: [],
        newProblems: [],
        dueReviews: [],
        program: null,
        transfers: [],
        contests: [],
        events: [],
      })),
      todaySummary: emptySummary,
      weekly: { goal: null, assigned: 0, completed: 0, coverage: {} },
      program: null,
      upcomingContests: [],
      upsolve: [],
      generatedAt,
    };
  }

  const rows = store.combinedProblems();
  const rowsByKey = new Map(rows.map((r) => [r.key, r]));
  const catalog: Catalog | undefined = cf
    ? store.get<Catalog>('catalog_cache', cf, 'current')
    : undefined;
  const infoByKey = new Map<string, ProblemInfo>();
  for (const row of rows)
    infoByKey.set(row.key, {
      key: row.key,
      name: row.name,
      rating: row.rating,
      source: row.source ?? (row.key.startsWith('atcoder:') ? 'atcoder' : 'cf'),
      url: row.url,
    });
  for (const p of catalog?.problems ?? [])
    if (!infoByKey.has(p.key))
      infoByKey.set(p.key, {
        key: p.key,
        name: p.name,
        rating: p.rating,
        source: 'cf',
        url: p.url,
      });
  const infoOf = (key: string): ProblemInfo =>
    infoByKey.get(key) ?? {
      key,
      name: key,
      rating: null,
      source: key.startsWith('atcoder:') ? 'atcoder' : 'cf',
      url: '',
    };
  const problemHref = (key: string, known: boolean) =>
    known ? `/problems/${encodeURIComponent(key)}` : '/today';

  // 已保存的未来/历史每日题单
  const savedPlans = new Map<string, DailyPlan>();
  if (ac) {
    for (const raw of store.externalAll<DailyPlan>(combinedDailyNamespace(store))) {
      try {
        const plan = dailyPlanSchema.parse(raw);
        if (plan.date >= from && plan.date <= to) savedPlans.set(plan.date, plan);
      } catch {
        /* 损坏的单日记录不阻塞日历 */
      }
    }
  } else if (cf) {
    for (const raw of store.all<DailyPlan>('daily_plans', cf)) {
      try {
        const plan = dailyPlanSchema.parse(raw);
        if (plan.date >= from && plan.date <= to) savedPlans.set(plan.date, plan);
      } catch {
        /* 损坏的单日记录不阻塞日历 */
      }
    }
  }

  // 今天：用与今日训练一致的只读基线（不写库）
  const todayPlan = baselineTrainingPlan(store, today, now).plan;

  // 每日完成痕迹（用于勾选今日/历史题单的完成态）
  const acceptedByDay = new Map<string, Set<string>>();
  const attemptedByDay = new Map<string, Set<string>>();
  const pushToDay = (map: Map<string, Set<string>>, day: string, key: string) => {
    const set = map.get(day) ?? new Set<string>();
    set.add(key);
    map.set(day, set);
  };
  for (const profile of [cf, ac ? 'ac~' + ac.toLowerCase() : ''].filter(Boolean)) {
    for (const s of store.all<{ verdict?: string; creationTimeSeconds: number; author: { teamId?: number }; problem: { contestId?: number; index: string; problemsetName?: string } }>('submissions', profile)) {
      if (s.verdict !== 'OK' || s.author.teamId) continue;
      const key = s.problem.contestId
        ? `${s.problem.contestId}:${s.problem.index}`
        : `${s.problem.problemsetName || 'other'}:${s.problem.index}`;
      pushToDay(acceptedByDay, localDay(new Date(s.creationTimeSeconds * 1000)), key);
    }
    for (const a of store.all<{ problemKey: string; createdAt: string }>('attempts', profile))
      pushToDay(attemptedByDay, localDay(new Date(a.createdAt)), a.problemKey);
  }

  // 到期复习：到期日早于今天的统一汇入今天（逾期），今天之后按到期日展示
  const dueByDate = new Map<string, CalendarTask[]>();
  const dueTodayAll: CalendarTask[] = [];
  const dueMap = new Map<string, { dueDay: string; task: CalendarTask }[]>();
  for (const row of rows) {
    const r = row.review;
    if (r.ignored || r.awaitingEvaluation || r.status !== 'reviewing' || !r.nextReview) continue;
    const dueDay = localDay(new Date(r.nextReview));
    const bucket = dueDay < today ? today : dueDay;
    if (bucket < today) continue;
    const info = infoOf(row.key);
    const task: CalendarTask = {
      key: row.key,
      name: row.name,
      rating: row.rating,
      source: info.source,
      kind: 'due',
      phase: 'redo',
      completed: false,
      url: row.url,
      href: problemHref(row.key, true),
      ...(dueDay < today ? { overdue: true } : {}),
    };
    if (bucket === today) dueTodayAll.push(task);
    if (bucket < from || bucket > to) continue;
    const list = dueMap.get(bucket) ?? [];
    list.push({ dueDay, task });
    dueMap.set(bucket, list);
  }
  for (const [day, items] of dueMap)
    dueByDate.set(
      day,
      items.sort((a, b) => a.dueDay.localeCompare(b.dueDay) || a.task.key.localeCompare(b.task.key)).map((x) => x.task),
    );

  // 迁移任务
  const transfersByDate = new Map<string, CalendarTransfer[]>();
  for (const r of store.externalAll<LearningRecord>(learningNamespace(cf || '-', ac || ''))) {
    if (r.kind !== 'transfer' || r.result !== 'pending') continue;
    if (r.date < from || r.date > to) continue;
    const target = infoOf(r.targetKey);
    const list = transfersByDate.get(r.date) ?? [];
    list.push({
      key: r.targetKey,
      name: target.name,
      sourceProblemKey: r.problemKey,
      sourceName: infoOf(r.problemKey).name,
      href: '/today?view=transfers',
    });
    transfersByDate.set(r.date, list);
  }

  // 长期训练计划
  const program: TrainingProgram | null = store.activeProgram();
  const accepted = program ? acceptedDaysOf(store) : new Map<string, string>();
  const progress = program ? programProgress(program, today, accepted) : null;
  const programByDate = new Map<string, CalendarProgramDay>();
  if (program) {
    program.days.forEach((day, index) => {
      if (day.date < from || day.date > to) return;
      programByDate.set(day.date, {
        index: index + 1,
        total: program.days.length,
        phase: day.phase,
        phaseLabel: phaseLabels[day.phase],
        theme: day.theme,
        focus: day.focus,
        problems: day.problems.map((p) => {
          const info = infoOf(p.key);
          return {
            key: p.key,
            name: info.name,
            rating: info.rating,
            role: p.role,
            roleLabel: roleLabels[p.role],
            href: '/today?view=plan',
          };
        }),
      });
    });
  }

  // 比赛：CF 缓存目录 + 已保存比赛，按本地日期进入日历；未来/进行中的进入活动清单
  const nowSec = Math.floor(now.getTime() / 1000);
  const contestMap = new Map<string, CFContest>();
  if (cf) {
    for (const c of store.externalGet<CFContest[]>(`cf-contests:${cf}`, 'current') ?? [])
      contestMap.set(String(c.id), c);
    for (const c of store.contests(cf))
      if (c.startTimeSeconds && !contestMap.has(String(c.id)))
        contestMap.set(String(c.id), { id: c.id, name: c.name, startTimeSeconds: c.startTimeSeconds });
  }
  const contestsByDate = new Map<string, CalendarContest[]>();
  const upcomingContests: CalendarContest[] = [];
  for (const c of contestMap.values()) {
    if (!c.startTimeSeconds) continue;
    const endSec = c.startTimeSeconds + (c.durationSeconds ?? 7200);
    const status: CalendarContest['status'] =
      endSec < nowSec ? 'recent' : c.startTimeSeconds <= nowSec ? 'ongoing' : 'upcoming';
    const entry: CalendarContest = {
      id: String(c.id),
      name: c.name,
      day: localDay(new Date(c.startTimeSeconds * 1000)),
      startTimeSeconds: c.startTimeSeconds,
      status,
      href: '/contests',
    };
    if (entry.day >= from && entry.day <= to) {
      const list = contestsByDate.get(entry.day) ?? [];
      list.push(entry);
      contestsByDate.set(entry.day, list);
    }
    if (status !== 'recent') upcomingContests.push(entry);
  }
  upcomingContests.sort(
    (a, b) => a.startTimeSeconds - b.startTimeSeconds || a.id.localeCompare(b.id),
  );
  for (const list of contestsByDate.values())
    list.sort((a, b) => a.startTimeSeconds - b.startTimeSeconds);

  const buildDay = (date: string): CalendarDay => {
    const plan = date === today ? todayPlan : savedPlans.get(date);
    const acceptedSet = acceptedByDay.get(date) ?? new Set<string>();
    const attemptedSet = attemptedByDay.get(date) ?? new Set<string>();
    const review: CalendarTask[] = [];
    if (plan) {
      for (const item of plan.review) {
        const row = rowsByKey.get(item.key);
        const r = row?.review;
        const info = infoOf(item.key);
        const needsReflection =
          !!r?.firstReflectionRequired && !!r.firstRedoAt && !r.firstReflectionAt;
        const needsEvaluation = !!r?.awaitingEvaluation;
        const done =
          !needsReflection &&
          !needsEvaluation &&
          (!!item.completedAt || acceptedSet.has(item.key) || attemptedSet.has(item.key));
        // 已排进今天题单的到期复习若到期日早于今天，同样标出「逾期」，与到期复习清单同一口径。
        const overdue =
          item.kind === 'due' &&
          !!r?.nextReview &&
          localDay(new Date(r.nextReview)) < today;
        review.push({
          key: item.key,
          name: info.name,
          rating: info.rating,
          source: info.source,
          kind: item.kind,
          phase: needsReflection ? 'reflection' : needsEvaluation ? 'evaluation' : done ? 'done' : 'redo',
          completed: done,
          url: info.url,
          href: problemHref(item.key, !!row),
          ...(overdue ? { overdue: true } : {}),
        });
      }
    }
    const reviewKeys = new Set(review.map((t) => t.key));
    const dueReviews = (dueByDate.get(date) ?? []).filter((t) => !reviewKeys.has(t.key));
    const newProblems: CalendarTask[] = [];
    if (plan) {
      for (const key of plan.newKeys) {
        const info = infoOf(key);
        newProblems.push({
          key,
          name: info.name,
          rating: info.rating,
          source: info.source,
          kind: 'new',
          phase: acceptedSet.has(key) ? 'done' : 'redo',
          completed: acceptedSet.has(key),
          reason: plan.newReasons?.[key],
          url: info.url,
          href: problemHref(key, false),
        });
      }
    }
    const programDay = programByDate.get(date) ?? null;
    const transfers = transfersByDate.get(date) ?? [];
    const contests = contestsByDate.get(date) ?? [];
    const events: { kind: CalendarEventKind; count: number }[] = [];
    if (review.length) events.push({ kind: 'review', count: review.length });
    if (newProblems.length) events.push({ kind: 'new', count: newProblems.length });
    if (dueReviews.length) events.push({ kind: 'due', count: dueReviews.length });
    if (programDay) events.push({ kind: 'program', count: Math.max(1, programDay.problems.length) });
    if (transfers.length) events.push({ kind: 'transfer', count: transfers.length });
    if (contests.length) events.push({ kind: 'contest', count: contests.length });
    events.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
    return {
      date,
      isToday: date === today,
      review,
      newProblems,
      dueReviews,
      program: programDay,
      transfers,
      contests,
      events,
    };
  };

  const todayDay = buildDay(today);
  const days = dates.map(buildDay);
  const weekly = store.weeklyProgress(now);
  const weeklyGoal = weekly.goal ?? store.weeklyGoal(now);

  const todaySummary: HomeCalendarSummary = {
    reviewCount: todayDay.review.length,
    newCount: todayDay.newProblems.length,
    dueCount: dueTodayAll.length,
    totalCount: todayDay.review.length + todayDay.newProblems.length,
    completedCount:
      todayDay.review.filter((t) => t.completed).length +
      todayDay.newProblems.filter((t) => t.completed).length,
    program: todayDay.program
      ? {
          index: todayDay.program.index,
          total: todayDay.program.total,
          phase: todayDay.program.phase,
          phaseLabel: todayDay.program.phaseLabel,
          theme: todayDay.program.theme,
        }
      : null,
  };

  const programSummary: HomeCalendarPayload['program'] = program && progress
    ? {
        id: program.id,
        duration: program.duration,
        dailyCount: program.dailyCount,
        focus: [...program.focus],
        style: program.style ?? 'balanced',
        startDate: program.days[0]?.date ?? today,
        endDate: program.days.at(-1)?.date ?? today,
        percent: progress.percent,
        doneDays: progress.doneDays,
        currentIndex: progress.currentIndex,
        currentTheme:
          progress.currentIndex != null ? program.days[progress.currentIndex]?.theme ?? null : null,
      }
    : null;

  return {
    from,
    to,
    today,
    hasOwner: true,
    days,
    todaySummary,
    weekly: {
      goal: weeklyGoal
        ? { week: weeklyGoal.week, mode: weeklyGoal.mode, categories: [...weeklyGoal.categories] }
        : null,
      assigned: weekly.assigned,
      completed: weekly.completed,
      coverage: weekly.coverage,
    },
    program: programSummary,
    upcomingContests: upcomingContests.slice(0, 6),
    upsolve: store
      .upsolveItems()
      .filter((item) => !item.completed)
      .slice(0, 8)
      .map((item) => ({
        key: item.key,
        name: item.name,
        source: item.source,
        contestName: item.contestName,
        rating: item.rating,
        href: '/contests?view=upsolve',
      })),
    generatedAt,
  };
}

/** 供 UI 与测试使用：本周的起始日（周一，YYYY-MM-DD）。 */
export function weekStartOf(date: string): string {
  return weekStart(localNoon(date));
}

/** 供剧情/测试使用：把周目标领域文案拼成一行。 */
export function goalCategoriesLabel(categories: string[]): string {
  const valid = categories.filter((c) => (categoryNames as readonly string[]).includes(c));
  return valid.length ? valid.join(' · ') : categories.join(' · ');
}

export { reservedTransfersOf };
