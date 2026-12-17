import { localDay, problemKey, type CoreStore } from './core-store.js';
import { atcoderProfile } from './atcoder.js';
import type { Attempt, CFSubmission, Problem, ProblemRow } from './domain.js';
import { learningNamespace, type LearningRecord } from './learning-domain.js';
import { planningNamespace } from './planning-domain.js';
import {
  programAssignment,
  type ProgramAssignment,
  type TrainingProgram,
} from './program-domain.js';
import {
  chooseWeeklyProblems,
  weekStart,
  type WeeklyGoal,
} from './weekly.js';
import {
  categories,
  dailyPlanSchema,
  recommendationDifficulty,
  weakTags,
  type Catalog,
  type DailyPlan,
} from './training.js';

/** 当前账号组合的每日计划外部命名空间（与 CoreStore.combinedNamespace 同口径）。 */
export function combinedDailyNamespace(store: CoreStore): string {
  return `daily:${store.active() || '-'}:${(store.activeAtcoder() || '').toLowerCase() || '-'}`;
}

/** 当前账号组合的学习记录命名空间。 */
export function learningScopeOf(store: CoreStore): string {
  return learningNamespace(store.active() || '-', store.activeAtcoder());
}

/** 当前账号组合的提醒/计划偏好命名空间。 */
export function planningScopeOf(store: CoreStore): string {
  return planningNamespace(store.active() || '-', store.activeAtcoder());
}

/** 与任务/复习完成度无关的轻量基线上下文。 */
export function activeProfilesOf(store: CoreStore): string[] {
  return [
    store.active(),
    store.activeAtcoder() ? atcoderProfile(store.activeAtcoder()) : '',
  ].filter(Boolean);
}

/** 当前账号组合下各题首次 AC 的本地日期（取最早）。 */
export function acceptedDaysOf(store: CoreStore): Map<string, string> {
  const map = new Map<string, string>();
  for (const profile of activeProfilesOf(store))
    for (const s of store.all<CFSubmission>('submissions', profile)) {
      if (s.verdict !== 'OK' || s.author.teamId) continue;
      const day = localDay(new Date(s.creationTimeSeconds * 1000));
      const key = problemKey(s);
      const prev = map.get(key);
      if (prev === undefined || day < prev) map.set(key, day);
    }
  return map;
}

/** 当日已预约、待验证的迁移题（纯读）。 */
export function reservedTransfersOf(
  store: CoreStore,
  date: string,
): { key: string; reason: string }[] {
  return store
    .externalAll<LearningRecord>(learningScopeOf(store))
    .filter((r) => r.kind === 'transfer' && r.result === 'pending' && r.date === date)
    .map((r) => ({
      key: r.kind === 'transfer' ? r.targetKey : '',
      reason: '已预约迁移题：与错题同知识点、相近难度的变式',
    }))
    .filter((r) => r.key);
}

function priorNewKeysCf(store: CoreStore, cf: string, date: string): Set<string> {
  return new Set(
    store
      .all<DailyPlan>('daily_plans', cf)
      .filter((plan) => plan.date < date)
      .flatMap((plan) => plan.newKeys),
  );
}

function weeklyCoverageFor(store: CoreStore, cf: string, date: string): Record<string, number> {
  const counts: Record<string, number> = {};
  const catalog = store.get<Catalog>('catalog_cache', cf, 'current');
  const byKey = new Map(catalog?.problems.map((p) => [p.key, p]) ?? []);
  const week = weekStart(new Date(`${date}T12:00:00`));
  for (const plan of store.all<DailyPlan>('daily_plans', cf)) {
    if (plan.date < week || plan.date >= date) continue;
    for (const key of plan.newKeys) {
      const problem = byKey.get(key);
      if (!problem) continue;
      for (const category of categories(problem.tags))
        counts[category] = (counts[category] ?? 0) + 1;
    }
  }
  return counts;
}

/** 新知栏每日题量：来自规划偏好（6–10，默认 8）。 */
export function dailyNewCountOf(store: CoreStore): number {
  const pref = store.externalGet<{ options?: { newCount?: number } }>(
    planningScopeOf(store),
    'preferences',
  );
  const value = pref?.options?.newCount;
  return typeof value === 'number' && value >= 6 && value <= 10 ? Math.round(value) : 8;
}

/** 最近一场正式评级赛的 Rating（用于推荐难度带上探）。 */
export function latestOfficialRatingOf(store: CoreStore, cf: string): number | undefined {
  return store
    .contests(cf)
    .map((contest) => contest.rating)
    .filter(
      (rating): rating is NonNullable<typeof rating> =>
        !!rating && Number.isFinite(rating.newRating) && rating.newRating > 0,
    )
    .sort(
      (a, b) =>
        (b.ratingUpdateTimeSeconds ?? 0) - (a.ratingUpdateTimeSeconds ?? 0) ||
        b.contestId - a.contestId,
    )[0]?.newRating;
}

/** 读取指定日期已保存的每日计划（纯读，不含自动生成）。 */
export function savedDailyPlan(store: CoreStore, date: string): DailyPlan | undefined {
  if (!store.active() && !store.activeAtcoder()) return undefined;
  const raw = store.activeAtcoder()
    ? store.externalGet<DailyPlan>(combinedDailyNamespace(store), date)
    : store.active()
      ? store.get<DailyPlan>('daily_plans', store.active(), date)
      : undefined;
  return raw ? dailyPlanSchema.parse(raw) : undefined;
}

export interface TrainingBaseline {
  plan: DailyPlan;
  /** 计划来源：已保存 / 长期计划 / 周目标 / 尚未生成。 */
  source: 'saved' | 'program' | 'weekly' | 'empty';
  weeklyGoal: WeeklyGoal | null;
  program: TrainingProgram | null;
  programAssignment: ProgramAssignment | null;
  catalog: Catalog | undefined;
}

/**
 * 指定日期的训练基线——与 CoreStore.combinedTrainingDay / trainingDay 同一口径，
 * 但全程只读，不写每日题单、不改复习记录、不落任何推荐缓存。
 *
 * 智能体生成调整方案前用它做对照：预览阶段不落库，确认时才写入。
 */
export function baselineTrainingPlan(
  store: CoreStore,
  date: string,
  now = new Date(),
): TrainingBaseline {
  const cf = store.active();
  const ac = store.activeAtcoder();
  const acProfile = ac ? atcoderProfile(ac) : '';
  const weeklyGoal = store.active() || ac ? store.weeklyGoal(now) : null;
  const program = store.active() || ac ? store.activeProgram() : null;
  const catalog = cf ? store.get<Catalog>('catalog_cache', cf, 'current') : undefined;
  const empty = (): TrainingBaseline => ({
    plan: dailyPlanSchema.parse({
      date,
      review: [],
      newKeys: [],
      newReasons: {},
      newShortage: null,
      catalogReady: false,
      createdAt: now.toISOString(),
    }),
    source: 'empty',
    weeklyGoal,
    program,
    programAssignment: null,
    catalog,
  });
  if (!cf && !ac) return empty();

  const plans = ac
    ? { combined: store.externalGet<DailyPlan>(combinedDailyNamespace(store), date) }
    : { saved: store.active() ? store.get<DailyPlan>('daily_plans', cf!, date) : undefined };
  const combinedPlan = 'combined' in plans ? plans.combined : undefined;
  const cfPlan = cf ? store.get<DailyPlan>('daily_plans', cf, date) : undefined;
  const inherited = ac && cf
    ? store.externalGet<DailyPlan>(`daily:-:${ac.toLowerCase()}`, date)
    : undefined;
  const stored = ac ? combinedPlan : 'saved' in plans ? plans.saved : undefined;
  const needsCompute =
    !stored ||
    (!!catalog &&
      !stored.newKeys.length &&
      ((!stored.catalogReady && !!weeklyGoal) || !!program));
  if (stored && !needsCompute) {
    const parsed = dailyPlanSchema.parse(stored);
    return {
      plan: parsed,
      source: 'saved',
      weeklyGoal,
      program,
      programAssignment: program ? programAssignment(program, date, acceptedDaysOf(store), reservedTransfersOf(store, date)) : null,
      catalog,
    };
  }

  const rows = ac
    ? store.combinedProblems().filter((p) => !p.review.ignored)
    : cf
      ? store.problems(cf).filter((p) => !p.review.ignored)
      : [];
  const carry = rows
    .filter(
      (p) =>
        p.review.awaitingEvaluation ||
        (p.review.firstReflectionRequired && p.review.firstRedoAt && !p.review.firstReflectionAt),
    )
    .sort(
      (a, b) =>
        (a.review.firstRedoAt ?? '').localeCompare(b.review.firstRedoAt ?? '') ||
        a.key.localeCompare(b.key),
    );
  const due = rows
    .filter(
      (p) =>
        !p.review.awaitingEvaluation &&
        p.review.status === 'reviewing' &&
        p.review.nextReview &&
        localDay(new Date(p.review.nextReview)) <= date,
    )
    .sort(
      (a, b) =>
        a.review.nextReview!.localeCompare(b.review.nextReview!) || a.key.localeCompare(b.key),
    );
  const pending = rows
    .filter((p) => p.review.status === 'pending' && !p.review.awaitingEvaluation && !p.review.firstRedoAt)
    .sort((a, b) => b.failures - a.failures || a.key.localeCompare(b.key));
  const computedReview = [
    ...carry.map((p) => ({
      key: p.key,
      kind: (p.review.firstRedoAt && !p.review.firstReflectionAt ? 'reflection' : 'evaluation') as
        | 'reflection'
        | 'evaluation',
    })),
    ...due
      .filter((p) => !carry.some((c) => c.key === p.key))
      .map((p) => ({ key: p.key, kind: 'due' as const })),
    ...pending.map((p) => ({ key: p.key, kind: 'pending' as const })),
  ].slice(0, 5);
  const review = ac
    ? (cfPlan?.review ?? inherited?.review ?? computedReview)
    : (stored?.review ?? computedReview);

  const accepted = acceptedDaysOf(store);
  const programPlan = program
    ? programAssignment(program, date, accepted, reservedTransfersOf(store, date))
    : null;

  const cfKnown: Problem[] = cf ? store.all<Problem>('problems', cf) : [];
  const cfSubs: CFSubmission[] = cf ? store.all<CFSubmission>('submissions', cf) : [];
  const cfAttempts: Attempt[] = cf ? store.all<Attempt>('attempts', cf) : [];
  const acAttempts: Attempt[] = acProfile ? store.all<Attempt>('attempts', acProfile) : [];
  const attempts = ac ? [...cfAttempts, ...acAttempts] : cfAttempts;
  let picked: { keys: string[]; reasons: Record<string, string>; shortage: string | null } = {
    keys: [],
    reasons: {},
    shortage: null,
  };
  if (cf && weeklyGoal && catalog) {
    const weak = weakTags(
      rows,
      cfSubs,
      attempts,
      new Map((rows as ProblemRow[]).map((r) => [r.key, r.review])),
      problemKey,
      now,
    );
    picked = chooseWeeklyProblems(
      catalog.problems,
      new Set([
        ...cfKnown.map((p) => p.key),
        ...review.map((p) => p.key),
        ...priorNewKeysCf(store, cf, date),
      ]),
      store.combinedStatistics('all', now).mastery,
      recommendationDifficulty(cfKnown, cfSubs, problemKey, latestOfficialRatingOf(store, cf)),
      date,
      weeklyGoal,
      weeklyCoverageFor(store, cf, date),
      dailyNewCountOf(store),
      weak,
    );
  }

  let source: 'saved' | 'program' | 'weekly' | 'empty';
  let newKeys: string[];
  let newReasons: Record<string, string>;
  let newShortage: string | null;
  if (ac) {
    if (stored && (stored.catalogReady || stored.newKeys.length)) {
      newKeys = stored.newKeys;
      newReasons = stored.newReasons ?? {};
      newShortage = stored.newShortage ?? null;
      source = 'saved';
    } else if (inherited?.newKeys?.length) {
      newKeys = inherited.newKeys;
      newReasons = inherited.newReasons ?? {};
      newShortage = inherited.newShortage ?? null;
      source = 'saved';
    } else if (programPlan?.keys.length) {
      newKeys = programPlan.keys;
      newReasons = programPlan.reasons;
      newShortage = programPlan.shortage;
      source = 'program';
    } else {
      newKeys = picked.keys;
      newReasons = picked.reasons;
      newShortage = picked.shortage;
      source = picked.keys.length ? 'weekly' : 'empty';
    }
  } else if (programPlan?.keys.length) {
    newKeys = programPlan.keys;
    newReasons = programPlan.reasons;
    newShortage = programPlan.shortage;
    source = 'program';
  } else {
    newKeys = picked.keys;
    newReasons = picked.reasons;
    newShortage = picked.shortage;
    source = picked.keys.length ? 'weekly' : 'empty';
  }

  const plan = dailyPlanSchema.parse({
    date,
    review,
    newKeys,
    newReasons,
    newShortage,
    catalogReady: !!catalog && (!!weeklyGoal || !!program),
    createdAt: stored?.createdAt ?? now.toISOString(),
  });
  return { plan, source, weeklyGoal, program, programAssignment: programPlan, catalog };
}
