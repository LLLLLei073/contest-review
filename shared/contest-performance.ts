import { z } from 'zod';
import { failures, type CFContest, type CFRating, type CFSubmission } from './domain.js';
import { contestSessions } from './contest-analysis.js';

// 注意：这里不能从 core-store 引入 localDay——core-store 反向依赖 planning-domain,
// planning-domain 又依赖本模块，内联同样口径的本地日期避免运行时循环依赖。
const localDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * 赛时表现画像：从最近的 rating 比赛与赛时提交推导确定性观察，
 * 供计划模块把「比赛里真实发生了什么」纳入选题与难度校准。
 * 全部字段只依赖比赛行、提交行与「当天」——同一天内重复计算结果一致，
 * 因此可以安全进入规划输入指纹；秒级时间与临时状态一律不落字段。
 */
export const CONTEST_PERFORMANCE_VERSION = 'contest-performance-1';
const WINDOW_DAYS = 90;
const MAX_SAMPLED = 8;
const UPSOLVE_LIMIT = 3;
/** 近三场合计涨跌超过该阈值才视为趋势（单场波动不触发风格建议）。 */
const TREND_THRESHOLD = 75;
/** 赛时 AC 最高难度中位数与当前分差超过该值时，练习难度带整体 ±100。 */
const ANCHOR_GAP = 200;

const daySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const contestFrontierSchema = z.object({
  key: z.string().min(1).max(200),
  contestId: z.number().int().positive(),
  contestName: z.string().max(200),
  contestAt: daySchema,
  index: z.string().min(1).max(8),
  name: z.string().max(200),
  rating: z.number().int().positive().nullable(),
  tags: z.array(z.string().max(60)).max(20),
  attempts: z.number().int().positive(),
  failures: z.number().int().nonnegative(),
});
export const contestPerformanceSchema = z.object({
  version: z.literal(CONTEST_PERFORMANCE_VERSION),
  /** 计算锚定的本地日期（天级稳定，进入规划指纹）。 */
  asOf: daySchema,
  windowDays: z.literal(WINDOW_DAYS),
  sampledContests: z.number().int().nonnegative().max(MAX_SAMPLED),
  ratingTrend: z.object({
    start: z.number().int().nullable(),
    end: z.number().int().nullable(),
    delta: z.number().int().nullable(),
    direction: z.enum(['up', 'down', 'flat', 'unknown']),
    history: z
      .array(
        z.object({
          contestId: z.number().int().positive(),
          day: daySchema,
          oldRating: z.number().int(),
          newRating: z.number().int(),
          rank: z.number().int().positive(),
        }),
      )
      .max(MAX_SAMPLED),
  }),
  contests: z
    .array(
      z.object({
        contestId: z.number().int().positive(),
        name: z.string().max(200),
        day: daySchema,
        durationMinutes: z.number().int().positive().nullable(),
        oldRating: z.number().int(),
        newRating: z.number().int(),
        rank: z.number().int().positive(),
        solvedCount: z.number().int().nonnegative(),
        attemptedCount: z.number().int().nonnegative(),
        solvedMaxRating: z.number().int().nullable(),
        firstACMinutes: z.number().int().nonnegative().nullable(),
        failures: z.number().int().nonnegative(),
        timeUsedPercent: z.number().min(0).max(100).nullable(),
        frontier: z.array(contestFrontierSchema.omit({ key: true, contestId: true, contestName: true, contestAt: true })).max(12),
      }),
    )
    .max(MAX_SAMPLED),
  speed: z.object({
    bands: z
      .array(
        z.object({
          label: z.string().max(20),
          acCount: z.number().int().nonnegative(),
          medianMinutes: z.number().int().nonnegative().nullable(),
          medianPercent: z.number().min(0).max(100).nullable(),
        }),
      )
      .max(6),
  }),
  accuracy: z.object({
    totalSolved: z.number().int().nonnegative(),
    totalFailures: z.number().int().nonnegative(),
    failuresPerAc: z.number().min(0).nullable(),
    worst: z
      .array(z.object({ contestId: z.number().int().positive(), index: z.string().max(8), failures: z.number().int().positive() }))
      .max(3),
  }),
  frontier: z.array(contestFrontierSchema).max(24),
  anchor: z.object({
    /** 近期每场赛时 AC 最高难度的中位数；没有样本时为 null。 */
    inContestMax: z.number().int().nullable(),
    official: z.number().int().nullable(),
    basis: z.string().max(300),
  }),
  adjustments: z.object({
    bandShift: z.number().int().min(-100).max(100),
    upsolveKeys: z.array(z.string().min(1).max(200)).max(UPSOLVE_LIMIT),
    styleHint: z.enum(['balanced', 'sprint', 'steady']),
  }),
  signals: z.array(
    z.object({
      id: z.string().max(60),
      level: z.enum(['info', 'watch', 'focus']),
      title: z.string().max(120),
      evidence: z.string().max(400),
      suggestion: z.string().max(300),
    }),
  ),
});
export type ContestPerformance = z.infer<typeof contestPerformanceSchema>;
export type ContestFrontier = z.infer<typeof contestFrontierSchema>;

const median = (values: number[]) => {
  const a = [...values].sort((a, b) => a - b);
  return (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2;
};
const labelOf = (depth: number) => (depth >= 3 ? '第 4 题及以后' : `第 ${depth + 1} 题`);

interface AggregatedIndex {
  index: string;
  name: string;
  rating: number | null;
  tags: string[];
  attempts: number;
  failures: number;
  first: number | null;
  ac: number | null;
  depth: number;
}

/** 单场 CONTESTANT（非组队）赛时的逐题聚合；只统计落在比赛窗口内的提交。 */
function inContestTimeline(contest: CFContest & { rating?: CFRating }, submissions: CFSubmission[]) {
  const session = contestSessions(contest, submissions).find((s) => s.type === 'CONTESTANT' && !s.team);
  if (!session || session.start === null || !session.duration) return null;
  const grouped = new Map<string, CFSubmission[]>();
  for (const s of session.submissions) {
    const index = s.problem.index;
    grouped.set(index, [...(grouped.get(index) ?? []), s]);
  }
  const entries: AggregatedIndex[] = [...grouped.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
    .map(([index, events], depth) => {
      const ordered = [...events].sort((a, b) => a.creationTimeSeconds - b.creationTimeSeconds || a.id - b.id);
      const acIndex = ordered.findIndex((s) => s.verdict === 'OK');
      return {
        index,
        name: ordered[0].problem.name,
        rating: ordered.find((s) => typeof s.problem.rating === 'number' && s.problem.rating > 0)?.problem.rating ?? null,
        tags: ordered[0].problem.tags ?? [],
        attempts: ordered.length,
        failures: ordered.slice(0, acIndex < 0 ? ordered.length : acIndex).filter((s) => s.verdict && failures.has(s.verdict)).length,
        first: ordered[0].creationTimeSeconds - session.start!,
        ac: acIndex < 0 ? null : ordered[acIndex].creationTimeSeconds - session.start!,
        depth,
      };
    });
  return { duration: session.duration, entries };
}

export function contestPerformance(
  contests: (CFContest & { rating?: CFRating })[],
  submissions: CFSubmission[],
  now: Date,
): ContestPerformance {
  const asOf = localDay(now);
  const cutoff = Date.parse(asOf + 'T12:00:00+08:00');
  const windowStart = cutoff - WINDOW_DAYS * 86400000;
  const empty: ContestPerformance = {
    version: CONTEST_PERFORMANCE_VERSION,
    asOf,
    windowDays: WINDOW_DAYS,
    sampledContests: 0,
    ratingTrend: { start: null, end: null, delta: null, direction: 'unknown' as const, history: [] },
    contests: [],
    speed: { bands: [] },
    accuracy: { totalSolved: 0, totalFailures: 0, failuresPerAc: null, worst: [] },
    frontier: [],
    anchor: { inContestMax: null, official: null, basis: '' },
    adjustments: { bandShift: 0, upsolveKeys: [] as string[], styleHint: 'balanced' as const },
    signals: [],
  };
  const rated = contests
    .filter(
      (c) =>
        c.rating &&
        typeof c.rating.ratingUpdateTimeSeconds === 'number' &&
        c.rating.ratingUpdateTimeSeconds * 1000 <= cutoff &&
        c.rating.ratingUpdateTimeSeconds * 1000 > windowStart,
    )
    .sort((a, b) => b.rating!.ratingUpdateTimeSeconds! - a.rating!.ratingUpdateTimeSeconds!)
    .slice(0, MAX_SAMPLED);
  if (!rated.length) return empty;

  const details = rated
    .map((contest) => ({ contest, timeline: inContestTimeline(contest, submissions) }))
    .filter((d): d is { contest: CFContest & { rating: CFRating }; timeline: NonNullable<ReturnType<typeof inContestTimeline>> } =>
      Boolean(d.timeline),
    );

  const contestRows = details.map(({ contest, timeline }) => {
    const solved = timeline.entries.filter((e) => e.ac !== null);
    const frontier = timeline.entries
      .filter((e) => e.ac === null)
      .map((e) => ({
        index: e.index,
        name: e.name,
        rating: e.rating,
        tags: e.tags.slice(0, 8),
        attempts: e.attempts,
        failures: e.failures,
      }));
    const lastEvent = Math.max(0, ...timeline.entries.flatMap((e) => [e.first ?? 0, e.ac ?? 0]));
    return {
      contestId: contest.id,
      name: contest.name,
      day: localDay(new Date(contest.rating!.ratingUpdateTimeSeconds! * 1000)),
      durationMinutes: Math.round(timeline.duration / 60),
      oldRating: contest.rating!.oldRating,
      newRating: contest.rating!.newRating,
      rank: contest.rating!.rank,
      solvedCount: solved.length,
      attemptedCount: timeline.entries.length,
      solvedMaxRating: solved.reduce<number | null>((max, e) => (e.rating && (max === null || e.rating > max) ? e.rating : max), null),
      firstACMinutes: solved.length ? Math.round(Math.min(...solved.map((e) => e.ac!)) / 60) : null,
      failures: timeline.entries.reduce((sum, e) => sum + e.failures, 0),
      timeUsedPercent: lastEvent > 0 ? Math.min(100, Math.round((lastEvent / timeline.duration) * 100)) : null,
      frontier,
    };
  });

  const history = [...rated]
    .sort((a, b) => a.rating!.ratingUpdateTimeSeconds! - b.rating!.ratingUpdateTimeSeconds!)
    .map((c) => ({
      contestId: c.id,
      day: localDay(new Date(c.rating!.ratingUpdateTimeSeconds! * 1000)),
      oldRating: c.rating!.oldRating,
      newRating: c.rating!.newRating,
      rank: c.rating!.rank,
    }));
  const start = history[0]?.oldRating ?? null;
  const end = history[history.length - 1]?.newRating ?? null;
  // 窗口内涨跌按各场合计，不依赖比赛链式连续（漏同步的场次不影响口径）。
  const delta = history.length
    ? history.reduce((sum, h) => sum + (h.newRating - h.oldRating), 0)
    : null;
  const direction =
    delta === null ? ('unknown' as const) : delta > 25 ? ('up' as const) : delta < -25 ? ('down' as const) : ('flat' as const);

  // 速度：按「本场第几道尝试的题」分桶，AC 用时中位数与占时长百分比。
  const buckets = new Map<number, { minutes: number[]; percents: number[] }>();
  for (const { timeline } of details)
    for (const e of timeline.entries)
      if (e.ac !== null) {
        const bucket = buckets.get(e.depth) ?? { minutes: [], percents: [] };
        bucket.minutes.push(Math.round(e.ac / 60));
        bucket.percents.push(Math.round((e.ac / timeline.duration) * 100));
        buckets.set(e.depth, bucket);
      }
  const bands = [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .slice(0, 6)
    .map(([depth, bucket]) => ({
      label: labelOf(depth),
      acCount: bucket.minutes.length,
      medianMinutes: bucket.minutes.length ? Math.round(median(bucket.minutes)) : null,
      medianPercent: bucket.percents.length ? Math.round(median(bucket.percents)) : null,
    }));

  const totalSolved = contestRows.reduce((sum, c) => sum + c.solvedCount, 0);
  const totalFailures = contestRows.reduce((sum, c) => sum + c.failures, 0);
  const worst = details
    .flatMap(({ contest, timeline }) =>
      timeline.entries
        .filter((e) => e.failures > 0)
        .map((e) => ({ contestId: contest.id, index: e.index, failures: e.failures })),
    )
    .sort((a, b) => b.failures - a.failures)
    .slice(0, 3);

  const frontier = details
    .flatMap(({ contest, timeline }) =>
      timeline.entries
        .filter((e) => e.ac === null)
        .map((e) => ({
          key: contest.id + ':' + e.index,
          contestId: contest.id,
          contestName: contest.name,
          contestAt: localDay(new Date(contest.rating!.ratingUpdateTimeSeconds! * 1000)),
          index: e.index,
          name: e.name,
          rating: e.rating,
          tags: e.tags.slice(0, 8),
          attempts: e.attempts,
          failures: e.failures,
        })),
    )
    .sort((a, b) => b.contestAt.localeCompare(a.contestAt) || b.attempts - a.attempts);

  const anchorSamples = contestRows.map((c) => c.solvedMaxRating).filter((r): r is number => r !== null && r > 0);
  const inContestMax = anchorSamples.length ? Math.round(median(anchorSamples)) : null;
  const official = end;
  const gap = inContestMax !== null && official !== null ? inContestMax - official : null;
  const bandShift = gap === null ? 0 : gap >= ANCHOR_GAP ? 100 : gap <= -ANCHOR_GAP ? -100 : 0;

  // 补题窗口锚定「赛时已触及的最高难度」：前沿题是本人真实尝试过的题，
  // 上限给到锚点 +400,把真实前沿收进来,同时挡住远超当前水平的题目。
  const upsolveCeiling = (Math.max(inContestMax ?? 0, official ?? 0) || 1200) + 400;
  const upsolveKeys = frontier.filter((f) => f.rating !== null && f.rating <= upsolveCeiling).slice(0, UPSOLVE_LIMIT).map((f) => f.key);

  const last3 = history.slice(-3).reduce((sum, h) => sum + (h.newRating - h.oldRating), 0);
  const styleHint = last3 <= -TREND_THRESHOLD ? ('steady' as const) : last3 >= TREND_THRESHOLD ? ('sprint' as const) : ('balanced' as const);

  const signals: ContestPerformance['signals'] = [];
  if (frontier.length)
    signals.push({
      id: 'frontier-open',
      level: 'focus',
      title: `近 ${details.length} 场有 ${frontier.length} 道赛时尝试未 AC`,
      evidence: frontier
        .slice(0, 2)
        .map((f) => `${f.contestId} ${f.index}「${f.name}」${f.attempts} 次尝试`)
        .join('；'),
      suggestion: '这些是最贴合当前水平的缺口，预览未来计划时会优先安排为补题。',
    });
  if (bandShift !== 0)
    signals.push({
      id: 'band-shift',
      level: 'watch',
      title: bandShift > 0 ? '赛时发挥稳定高于当前 Rating' : '赛时发挥持续低于当前 Rating',
      evidence: `赛时 AC 最高难度中位数 ${inContestMax}，当前 CF 分 ${official}，相差 ${gap! > 0 ? '+' : ''}${gap}。`,
      suggestion:
        bandShift > 0
          ? '练习难度带整体上探 100，日常题更贴近赛时前沿。'
          : '练习难度带回落 100，先巩固已能解出的区间。',
    });
  if (totalSolved >= 3 && totalFailures / totalSolved >= 1)
    signals.push({
      id: 'penalty',
      level: 'watch',
      title: '赛时失败提交偏多',
      evidence: worst.length
        ? `${worst.map((w) => `${w.contestId} ${w.index}（${w.failures} 次失败）`).join('；')}；全场合计失败 ${totalFailures} 次 / AC ${totalSolved} 题。`
        : `全场合计失败 ${totalFailures} 次 / AC ${totalSolved} 题。`,
      suggestion: '赛时把「写完先过一遍边界与样例」当作固定步骤，减少无效罚时。',
    });
  const mid = bands.find((b) => b.label === '第 3 题');
  if (mid && mid.acCount >= 2 && (mid.medianPercent ?? 0) > 60)
    signals.push({
      id: 'slow-mid',
      level: 'info',
      title: '中段题耗时偏长',
      evidence: `第 3 题 AC 中位用时约 ${mid.medianMinutes} 分钟（占时长 ${mid.medianPercent}%，${mid.acCount} 场样本）。`,
      suggestion: '用限时模拟赛练习 B/C 主线速度，给后面的题留出时间。',
    });
  if (last3 <= -TREND_THRESHOLD)
    signals.push({
      id: 'trend-down',
      level: 'watch',
      title: '近三场状态下行',
      evidence: `近三场合计 ${last3} 分。`,
      suggestion: '生成下一个长期计划时建议选择「稳态节奏」，先巩固再上探。',
    });
  else if (last3 >= TREND_THRESHOLD)
    signals.push({
      id: 'trend-up',
      level: 'info',
      title: '近三场状态上行',
      evidence: `近三场合计 +${last3} 分。`,
      suggestion: '可以安排更高的挑战日，保持冲一把的节奏。',
    });

  return {
    version: CONTEST_PERFORMANCE_VERSION,
    asOf,
    windowDays: WINDOW_DAYS,
    sampledContests: rated.length,
    ratingTrend: { start, end, delta, direction, history },
    contests: contestRows,
    speed: { bands },
    accuracy: {
      totalSolved,
      totalFailures,
      failuresPerAc: totalSolved ? Math.round((totalFailures / totalSolved) * 100) / 100 : null,
      worst,
    },
    frontier,
    anchor: {
      inContestMax,
      official,
      basis: inContestMax === null ? '' : `近 ${anchorSamples.length} 场赛时 AC 最高难度中位数 ${inContestMax}`,
    },
    adjustments: { bandShift, upsolveKeys, styleHint },
    signals,
  };
}

/**
 * 用赛时表现校准难度带：preferred 与 maximum 随锚点整体 ±100，minimum 仍锚定官方分。
 * bandShift 为 0 或无画像时原样返回，不打乱既有口径。
 */
export function calibrateBand(band: import('./training.js').DifficultyBand, performance: ContestPerformance | null) {
  const shift = performance?.adjustments.bandShift ?? 0;
  if (!shift) return band;
  const clamp = (n: number) => Math.max(800, Math.min(3500, n));
  const anchor = performance?.anchor;
  return {
    ...band,
    maximum: clamp(band.maximum + shift),
    preferred: clamp(band.preferred + shift),
    basis: `${band.basis}；赛时校准 ${shift > 0 ? '+' : ''}${shift}（${anchor?.basis ?? ''}，当前 CF 分 ${anchor?.official ?? '未知'}）`,
  };
}
