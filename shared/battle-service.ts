import { z } from 'zod';
import type { CoreStore } from './core-store.js';
import { localDay } from './core-store.js';
import {
  emptyReview,
  nextReviewState,
  problemSchema,
  reviewSchema,
  type Attempt,
  type CFSubmission,
  type Problem,
  type Review,
} from './domain.js';
import { knowledgeCards } from './knowledge.js';
import { categories, categoryNames, type CategoryName } from './training.js';
import { normalizeCategoryName } from './weekly.js';
import { themeMapping } from './battle-theme.js';
import { baselineTrainingPlan } from './training-baseline.js';
import { aiReviewNamespace, type AiReviewRecord } from './ai-review.js';
import { atcoderProfile } from './atcoder.js';
import { luoguProfile } from './luogu.js';
import { reasonSnapshotSchema } from './training-extras.js';
import {
  BATTLE_CHALLENGE_VERSION,
  battleChallengeSessionSchema,
  battleRewards,
  battleStats,
  battleTheme,
  battleOriginLabels,
  battleResultLabels,
  isChallengeSession,
  validateChallengeBattle,
  type BattleChallengeItem,
  type BattleChallengeSession,
  type BattleOrigin,
  type BattleResult,
  type BattleSession,
  type BattleStats,
  type BattleStored,
} from './battle-domain.js';

export const battleNamespace = (handle: string) => 'battle:' + handle;

/** 当前账号组合下可用的连战命名空间归属：优先 Codeforces，其次 AtCoder / 洛谷。 */
export function battleOwners(store: CoreStore): string[] {
  return [
    store.active(),
    store.activeAtcoder() ? atcoderProfile(store.activeAtcoder()) : '',
    store.activeLuogu() ? luoguProfile(store.activeLuogu()) : '',
  ].filter(Boolean) as string[];
}
export function battleOwner(store: CoreStore): string {
  return battleOwners(store)[0] ?? '';
}

function assistedItems(store: CoreStore, session: BattleSession) {
  const hints = store
    .externalAll<{ kind?: string; problemKey?: string; createdAt?: string }>('learning-source:' + session.handle)
    .filter((r) => r.kind === 'hint');
  const attempts = store.all<Attempt>('attempts', session.handle);
  return new Set(
    session.items
      .filter(
        (item) =>
          hints.some(
            (r) =>
              r.kind === 'hint' &&
              r.problemKey === item.problem.key &&
              Date.parse(r.createdAt ?? '') >= Date.parse(item.issuedAt) &&
              Date.parse(r.createdAt ?? '') <= Date.parse(item.evaluatedAt ?? item.closedAt ?? session.updatedAt),
          ) ||
          attempts.some(
            (a) =>
              a.problemKey === item.problem.key &&
              a.result === 'hint' &&
              Date.parse(a.createdAt) >= Date.parse(item.issuedAt) &&
              localDay(new Date(a.createdAt)) === localDay(new Date(item.acceptedAt ?? item.issuedAt)),
          ),
      )
      .map((i) => i.id),
  );
}
/** battle-1 的奖励回放；battle-2 单人连战不伪造历史 AC 奖励，直接回流复习记录。 */
export function sessionRewards(store: CoreStore, session: BattleStored) {
  if (isChallengeSession(session)) return { rewards: [], streak: 0, pending: 0 };
  return battleRewards(
    session,
    store.all<CFSubmission>('submissions', session.handle),
    assistedItems(store, session),
  );
}
export function allBattleRewards(store: CoreStore, handle: string) {
  if (!handle || handle.startsWith('ac~') || handle.startsWith('lg~')) return [];
  return store
    .externalAll<BattleStored>(battleNamespace(handle))
    .filter((session): session is BattleSession => !isChallengeSession(session))
    .flatMap((s) => sessionRewards(store, s).rewards)
    .filter((r) => !store.review(handle, r.problemKey).ignored);
}

const SOURCE_LABELS = {
  cf: 'Codeforces',
  atcoder: 'AtCoder',
  luogu: '洛谷',
  manual: '手动录入',
} as const;
export type BattleSource = keyof typeof SOURCE_LABELS;
function sourceOf(problem: Problem): BattleSource {
  if (problem.manual) return 'manual';
  if (problem.source) return problem.source;
  if (problem.key.startsWith('atcoder:')) return 'atcoder';
  if (problem.key.startsWith('luogu:')) return 'luogu';
  return 'cf';
}
const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max) + '…' : text);

const booleanish = (fallback: boolean) =>
  z.preprocess((value) => {
    if (value === undefined || value === null || value === '') return fallback;
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
    return Boolean(value);
  }, z.boolean());
const nullableText = (max: number) =>
  z.preprocess((value) => {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string') return value;
    const text = value.trim().slice(0, max);
    return text || null;
  }, z.string().min(1).max(max).nullable());

export const battleConfigSchema = z.object({
  count: z.coerce.number().int().min(1).max(10).default(5),
  domain: nullableText(40).default(null),
  tag: nullableText(60).default(null),
  includeNew: booleanish(true).default(true),
  timerEnabled: booleanish(true).default(true),
  theme: nullableText(60).default(null),
});
export type BattleConfigInput = z.infer<typeof battleConfigSchema>;

export interface ResolvedBattleConfig {
  count: number;
  domain: CategoryName | null;
  tag: string | null;
  tagMatches: string[] | null;
  includeNew: boolean;
  timerEnabled: boolean;
  theme: string;
}
export interface BattlePreviewProblem {
  key: string;
  name: string;
  rating: number | null;
  tags: string[];
  url: string;
  source: BattleSource;
  sourceLabel: string;
  origin: BattleOrigin;
  originLabel: string;
  reviewStatus: 'pending' | 'reviewing' | 'mastered' | null;
  reasons: string[];
  detailHref: string;
  assistantHref: string;
}
export interface BattlePreview {
  hasOwner: boolean;
  owner: string | null;
  ownerLabel: string;
  platform: 'cf' | 'atcoder' | 'luogu' | 'mixed' | null;
  config: {
    count: number;
    domain: string | null;
    tag: string | null;
    includeNew: boolean;
    timerEnabled: boolean;
    theme: string;
  };
  available: number;
  selected: BattlePreviewProblem[];
  groups: { due: number; pending: number; review: number; new: number };
  shortage: string | null;
  emptyReason: 'no_owner' | 'no_problem' | 'filtered' | null;
  message: string | null;
  hints: { accounts: string; sync: string; today: string; problems: string };
}
export interface BattleItemFeedback {
  summary: string;
  nextReview: string | null;
  nextReviewDay: string | null;
  stage: number | null;
  status: 'pending' | 'reviewing' | 'mastered' | null;
  reasons: string[];
}
export interface BattleItemView {
  id: string;
  index: number;
  problem: {
    key: string;
    name: string;
    rating: number | null;
    tags: string[];
    url: string;
    contestId: number | null;
    index: string;
    source: BattleSource;
  };
  source: BattleSource;
  sourceLabel: string;
  origin: BattleOrigin;
  originLabel: string;
  result: BattleResult | null;
  resultLabel: string | null;
  reason: string | null;
  elapsedSeconds: number | null;
  answeredAt: string | null;
  isCurrent: boolean;
  detailHref: string;
  assistantHref: string;
  review: {
    status: 'pending' | 'reviewing' | 'mastered';
    stage: number;
    nextReview: string | null;
    nextReviewDay: string | null;
    reasons: string[];
    categories: string[];
    wrongIdea: string;
    rootCause: string;
    solution: string;
    complexity: string;
  } | null;
  ai: {
    errorAnalysis: string;
    approachEvaluation: string;
    knowledgePoints: string[];
    suggestedReasons: string[];
    createdAt: string;
  } | null;
  feedback: BattleItemFeedback | null;
}
export interface BattleRecord {
  id: string;
  theme: string;
  status: 'active' | 'ended';
  origin: 'manual' | 'agent';
  revision: number;
  createdAt: string;
  updatedAt: string;
  endedAt: string | null;
  durationMinutes: number;
  durationSeconds: number;
  requestedCount: number;
  problemCount: number;
  answeredCount: number;
  independent: number;
  hint: number;
  failed: number;
  unanswered: number;
  score: number;
  maxStreak: number;
  accuracy: number;
  domain: string | null;
  tag: string | null;
  timerEnabled: boolean;
  includeNew: boolean;
}
export interface BattleSessionView extends BattleRecord {
  handle: string;
  handleLabel: string;
  items: BattleItemView[];
  stats: BattleStats;
  knowledgePoints: string[];
}
export interface BattleState {
  hasOwner: boolean;
  owner: string | null;
  ownerLabel: string;
  platform: 'cf' | 'atcoder' | 'luogu' | 'mixed' | null;
  session: BattleSessionView | null;
  activeId: string | null;
  history: BattleRecord[];
  preview: BattlePreview;
  filterOptions: { domains: string[]; tags: string[]; counts: number[] };
  hints: { accounts: string; sync: string; today: string; problems: string };
  /** 仅作答/操作响应附带：本次刚作答的题目，供界面展示即时反馈。 */
  answeredItemId?: string;
}

const HINTS = {
  accounts: '/settings?view=accounts',
  sync: '/settings?view=sync',
  today: '/today',
  problems: '/problems',
};
const createSchema = battleConfigSchema.extend({
  operationId: z.string().uuid(),
  origin: z.enum(['manual', 'agent']).default('manual'),
});
const commandSchema = z.object({
  handle: z.string().min(1).optional(),
  operationId: z.string().uuid(),
  revision: z.number().int().nonnegative(),
  action: z.enum(['answer', 'end', 'timer']),
  itemId: z.string().uuid().optional(),
  result: z.enum(['independent', 'hint', 'failed']).optional(),
  reason: z.string().trim().max(80).nullable().optional(),
  timerEnabled: z.boolean().optional(),
});

interface BattleCandidate {
  problem: Problem;
  origin: BattleOrigin;
  review: Review | null;
  failures: number;
}

export class BattleService {
  constructor(
    private store: CoreStore,
    private now: () => Date = () => new Date(),
  ) {}

  private sessionsOf(owner: string): BattleChallengeSession[] {
    return this.store
      .externalAll<BattleStored>(battleNamespace(owner))
      .filter(isChallengeSession)
      .map((session) => battleChallengeSessionSchema.parse(session))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  }
  private labelOf(owner: string) {
    if (!owner) return '';
    if (owner.startsWith('ac~')) return `${owner.slice(3)} · AtCoder`;
    if (owner.startsWith('lg~')) return `${owner.slice(3)} · 洛谷`;
    return `${owner} · Codeforces`;
  }
  private platformOf(): BattlePreview['platform'] {
    const count = [this.store.active(), this.store.activeAtcoder(), this.store.activeLuogu()].filter(Boolean).length;
    if (count > 1) return 'mixed';
    if (this.store.active()) return 'cf';
    if (this.store.activeAtcoder()) return 'atcoder';
    if (this.store.activeLuogu()) return 'luogu';
    return null;
  }
  private profileOfKey(key: string, fallback: string) {
    if (key.startsWith('atcoder:'))
      return this.store.activeAtcoder() ? atcoderProfile(this.store.activeAtcoder()) : fallback;
    if (key.startsWith('luogu:'))
      return this.store.activeLuogu() ? luoguProfile(this.store.activeLuogu()) : fallback;
    return this.store.active() || fallback;
  }
  private readReview(profile: string, key: string): Review | null {
    const raw = this.store.get<Review>('reviews', profile, key);
    return raw ? reviewSchema.parse(raw) : null;
  }
  private latestAiReview(profile: string, key: string): AiReviewRecord | null {
    return (
      this.store
        .externalAllPrefix<AiReviewRecord>(aiReviewNamespace(profile), key + ':')
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .at(-1) ?? null
    );
  }

  resolveConfig(input: unknown): ResolvedBattleConfig {
    const parsed = battleConfigSchema.parse(input ?? {});
    let domain: CategoryName | null = null;
    if (parsed.domain) {
      domain = normalizeCategoryName(parsed.domain);
      if (!domain)
        throw new Error(`未识别的训练领域「${parsed.domain}」；可选：${categoryNames.join('、')}`);
    }
    let tagMatches: string[] | null = null;
    if (parsed.tag) {
      const mapped = themeMapping(parsed.tag)?.tags ?? [];
      tagMatches = [...new Set([parsed.tag.toLowerCase(), ...mapped.map((tag) => tag.toLowerCase())])];
    }
    const theme =
      parsed.theme ?? (domain && parsed.tag ? `${domain} · ${parsed.tag}` : (domain ?? parsed.tag ?? '综合连战'));
    return {
      count: parsed.count,
      domain,
      tag: parsed.tag,
      tagMatches,
      includeNew: parsed.includeNew,
      timerEnabled: parsed.timerEnabled,
      theme: theme.slice(0, 60),
    };
  }
  private configView(config: ResolvedBattleConfig): BattlePreview['config'] {
    return {
      count: config.count,
      domain: config.domain,
      tag: config.tag,
      includeNew: config.includeNew,
      timerEnabled: config.timerEnabled,
      theme: config.theme,
    };
  }
  private previewProblem(candidate: BattleCandidate): BattlePreviewProblem {
    const source = sourceOf(candidate.problem);
    return {
      key: candidate.problem.key,
      name: candidate.problem.name,
      rating: candidate.problem.rating,
      tags: candidate.problem.tags,
      url: candidate.problem.url,
      source,
      sourceLabel: SOURCE_LABELS[source],
      origin: candidate.origin,
      originLabel: battleOriginLabels[candidate.origin],
      reviewStatus: candidate.review?.status ?? null,
      reasons: candidate.review?.reasons ?? [],
      detailHref: `/problems/${encodeURIComponent(candidate.problem.key)}`,
      assistantHref: `/problems/${encodeURIComponent(candidate.problem.key)}?view=assistant&tool=hints`,
    };
  }
  private matches(candidate: BattleCandidate, config: ResolvedBattleConfig) {
    if (config.domain) {
      const tagsCategory = categories(candidate.problem.tags);
      const reviewCategory = candidate.review?.categories ?? [];
      if (!tagsCategory.includes(config.domain) && !reviewCategory.includes(config.domain)) return false;
    }
    if (config.tagMatches) {
      const rowTags = new Set(candidate.problem.tags.map((tag) => tag.toLowerCase()));
      const categoryHit =
        candidate.review?.categories.some((category) =>
          config.tagMatches!.includes(category.toLowerCase()),
        ) ?? false;
      if (!config.tagMatches.some((tag) => rowTags.has(tag)) && !categoryHit) return false;
    }
    return true;
  }
  private collect(owner: string, config: ResolvedBattleConfig) {
    const today = localDay(this.now());
    const allRows = owner ? this.store.combinedProblems() : [];
    const rowCandidates: BattleCandidate[] = [];
    const excluded = new Set<string>();
    for (const row of allRows) {
      if (row.review.ignored || row.review.status === 'mastered') {
        excluded.add(row.key);
        continue;
      }
      const origin: BattleOrigin =
        row.review.status === 'reviewing'
          ? row.review.nextReview && localDay(new Date(row.review.nextReview)) <= today
            ? 'due'
            : 'review'
          : 'pending';
      rowCandidates.push({
        problem: problemSchema.parse({
          key: row.key,
          contestId: row.contestId,
          index: row.index,
          name: row.name,
          rating: row.rating,
          tags: row.tags,
          url: row.url,
          manual: row.manual,
          ...(row.source ? { source: row.source } : {}),
        }),
        origin,
        review: row.review,
        failures: row.failures,
      });
    }
    const byKey = (a: BattleCandidate, b: BattleCandidate) => a.problem.key.localeCompare(b.problem.key);
    const due = rowCandidates
      .filter((c) => c.origin === 'due')
      .sort(
        (a, b) =>
          (a.review?.nextReview ?? '').localeCompare(b.review?.nextReview ?? '') ||
          b.failures - a.failures ||
          byKey(a, b),
      );
    const pending = rowCandidates
      .filter((c) => c.origin === 'pending')
      .sort((a, b) => b.failures - a.failures || byKey(a, b));
    const review = rowCandidates
      .filter((c) => c.origin === 'review')
      .sort(
        (a, b) =>
          (a.review?.nextReview ?? '9999').localeCompare(b.review?.nextReview ?? '9999') ||
          byKey(a, b),
      );
    const newList: BattleCandidate[] = [];
    if (owner && config.includeNew) {
      const baseline = baselineTrainingPlan(this.store, today, this.now());
      const seen = new Set(rowCandidates.map((c) => c.problem.key));
      const known = new Map<string, Problem>();
      for (const profile of battleOwners(this.store))
        for (const problem of this.store.all<Problem>('problems', profile))
          if (!known.has(problem.key)) known.set(problem.key, problem);
      const catalog = new Map((baseline.catalog?.problems ?? []).map((p) => [p.key, p]));
      for (const key of baseline.plan.newKeys) {
        if (seen.has(key) || excluded.has(key)) continue;
        const fromCatalog = catalog.get(key);
        const fromKnown = known.get(key);
        let problem: Problem | null = null;
        if (fromCatalog) problem = problemSchema.parse({ ...fromCatalog, source: 'cf', manual: false });
        else if (fromKnown) problem = problemSchema.parse(fromKnown);
        if (!problem) continue;
        seen.add(key);
        newList.push({ problem, origin: 'new', review: null, failures: 0 });
      }
    }
    const all = [...due, ...pending, ...review, ...newList];
    const filtered = all.filter((candidate) => this.matches(candidate, config));
    const selected = filtered.slice(0, config.count);
    const groups = {
      due: filtered.filter((c) => c.origin === 'due').length,
      pending: filtered.filter((c) => c.origin === 'pending').length,
      review: filtered.filter((c) => c.origin === 'review').length,
      new: filtered.filter((c) => c.origin === 'new').length,
    };
    let emptyReason: BattlePreview['emptyReason'] = null;
    let message: string | null = null;
    if (!owner) {
      emptyReason = 'no_owner';
      message = '请先绑定账号（Codeforces / AtCoder / 洛谷），再开始连战。';
    } else if (!all.length) {
      emptyReason = 'no_problem';
      message = '当前没有可用题目：请先同步账号数据，或到今日训练领取今日题单。';
    } else if (!filtered.length) {
      emptyReason = 'filtered';
      message = '当前筛选下没有可用题目，请放宽领域/标签，或开启「补充今日新知」。';
    }
    const shortage =
      selected.length > 0 && selected.length < config.count
        ? `可用题目只有 ${selected.length} 题（请求 ${config.count} 题），已按实际数量开局。`
        : null;
    const preview: BattlePreview = {
      hasOwner: !!owner,
      owner: owner || null,
      ownerLabel: this.labelOf(owner),
      platform: owner ? this.platformOf() : null,
      config: this.configView(config),
      available: filtered.length,
      selected: selected.map((candidate) => this.previewProblem(candidate)),
      groups,
      shortage,
      emptyReason,
      message,
      hints: { ...HINTS },
    };
    return { preview, selected, config };
  }

  preview(input?: unknown): BattlePreview {
    const owner = battleOwner(this.store);
    return this.collect(owner, this.resolveConfig(input ?? {})).preview;
  }

  private filterOptions() {
    const tags = [
      ...new Set(
        this.store
          .combinedProblems()
          .flatMap((row) => row.tags)
          .filter(Boolean),
      ),
    ]
      .sort((a, b) => a.localeCompare(b))
      .slice(0, 48);
    return { domains: [...categoryNames], tags, counts: [3, 5, 10] };
  }

  state(id?: string, query?: unknown): BattleState {
    const owner = battleOwner(this.store);
    const config = this.resolveConfig(query ?? {});
    const { preview } = this.collect(owner, config);
    const sessions = owner ? this.sessionsOf(owner) : [];
    const chosen = id
      ? sessions.find((session) => session.id === id)
      : (sessions.find((session) => session.status === 'active') ?? null);
    if (id && !chosen) throw new Error('连战不存在');
    return {
      hasOwner: !!owner,
      owner: owner || null,
      ownerLabel: this.labelOf(owner),
      platform: owner ? this.platformOf() : null,
      session: chosen ? this.viewOf(chosen) : null,
      activeId: sessions.find((session) => session.status === 'active')?.id ?? null,
      history: sessions.map((session) => this.recordOf(session)),
      preview,
      filterOptions: this.filterOptions(),
      hints: { ...HINTS },
    };
  }
  records(): BattleRecord[] {
    const owner = battleOwner(this.store);
    return owner ? this.sessionsOf(owner).map((session) => this.recordOf(session)) : [];
  }
  private recordOf(session: BattleChallengeSession): BattleRecord {
    const stats = battleStats(session, this.now());
    return {
      id: session.id,
      theme: session.theme,
      status: session.status,
      origin: session.origin,
      revision: session.revision,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      endedAt: session.endedAt,
      durationMinutes: Math.max(0, Math.round(stats.durationSeconds / 60)),
      durationSeconds: stats.durationSeconds,
      requestedCount: session.requestedCount,
      problemCount: stats.total,
      answeredCount: stats.answered,
      independent: stats.independent,
      hint: stats.hint,
      failed: stats.failed,
      unanswered: stats.unanswered,
      score: stats.score,
      maxStreak: stats.maxStreak,
      accuracy: stats.accuracy,
      domain: session.domain,
      tag: session.tag,
      timerEnabled: session.timerEnabled,
      includeNew: session.includeNew,
    };
  }
  private feedbackOf(item: BattleChallengeItem, review: Review | null): BattleItemFeedback {
    const nextReview = review?.nextReview ?? null;
    const nextReviewDay = nextReview ? localDay(new Date(nextReview)) : null;
    const base = {
      nextReview,
      nextReviewDay,
      stage: review?.stage ?? null,
      status: review?.status ?? null,
      reasons: review?.reasons ?? [],
    };
    if (item.result === 'independent') {
      if (!review)
        return {
          ...base,
          summary: '独立做对，已计入连战战绩；本题未加入错题本。',
        };
      return {
        ...base,
        summary: `独立做对，已推进复习计划：阶段 ${review.stage}/5${
          review.status === 'mastered' ? '（已掌握）' : nextReviewDay ? `，下次复习 ${nextReviewDay}` : ''
        }。`,
      };
    }
    if (item.result === 'hint')
      return {
        ...base,
        summary: `借助提示完成，已回流错题本：阶段 ${review?.stage ?? 0}/5，下次复习 ${nextReviewDay ?? '待定'}。`,
      };
    return {
      ...base,
      summary: `没做出来，已回流错题本：复习阶段重置为 0，下次复习 ${nextReviewDay ?? '1 天后'}。`,
    };
  }
  private itemView(session: BattleChallengeSession, item: BattleChallengeItem, index: number): BattleItemView {
    const profile = this.profileOfKey(item.problem.key, session.handle);
    const review = this.readReview(profile, item.problem.key);
    const ai = this.latestAiReview(profile, item.problem.key);
    const source = sourceOf(item.problem);
    const outcome = item.result === 'independent' || item.result === 'hint' || item.result === 'failed';
    return {
      id: item.id,
      index,
      problem: {
        key: item.problem.key,
        name: item.problem.name,
        rating: item.problem.rating,
        tags: item.problem.tags,
        url: item.problem.url,
        contestId: item.problem.contestId,
        index: item.problem.index,
        source,
      },
      source,
      sourceLabel: SOURCE_LABELS[source],
      origin: item.origin,
      originLabel: battleOriginLabels[item.origin],
      result: outcome ? item.result : null,
      resultLabel: outcome ? battleResultLabels[item.result as BattleResult] : null,
      reason: item.reason,
      elapsedSeconds: item.elapsedSeconds,
      answeredAt: item.answeredAt,
      isCurrent:
        session.status === 'active' &&
        item.result === null &&
        session.items.findIndex((candidate) => candidate.result === null) === index,
      detailHref: `/problems/${encodeURIComponent(item.problem.key)}`,
      assistantHref: `/problems/${encodeURIComponent(item.problem.key)}?view=assistant&tool=hints`,
      review: review
        ? {
            status: review.status,
            stage: review.stage,
            nextReview: review.nextReview,
            nextReviewDay: review.nextReview ? localDay(new Date(review.nextReview)) : null,
            reasons: review.reasons,
            categories: review.categories,
            wrongIdea: clip(review.wrongIdea, 600),
            rootCause: clip(review.rootCause, 600),
            solution: clip(review.solution, 800),
            complexity: clip(review.complexity, 200),
          }
        : null,
      ai: ai
        ? {
            errorAnalysis: clip(ai.errorAnalysis, 800),
            approachEvaluation: clip(ai.approachEvaluation, 600),
            knowledgePoints: ai.knowledgePoints,
            suggestedReasons: ai.suggestedReasons,
            createdAt: ai.createdAt,
          }
        : null,
      feedback: outcome ? this.feedbackOf(item, review) : null,
    };
  }
  private knowledgePointsOf(session: BattleChallengeSession) {
    const points: string[] = [];
    const add = (value: string) => {
      const text = value.trim();
      if (text && !points.includes(text) && points.length < 12) points.push(text);
    };
    for (const item of session.items) {
      const profile = this.profileOfKey(item.problem.key, session.handle);
      const review = this.readReview(profile, item.problem.key);
      for (const category of review?.categories ?? []) add(category);
      const ai = this.latestAiReview(profile, item.problem.key);
      for (const point of ai?.knowledgePoints ?? []) add(point);
      for (const card of knowledgeCards)
        if (card.tags.some((tag) => item.problem.tags.includes(tag))) add(card.title);
    }
    return points;
  }
  private viewOf(session: BattleChallengeSession): BattleSessionView {
    const record = this.recordOf(session);
    return {
      ...record,
      handle: session.handle,
      handleLabel: this.labelOf(session.handle),
      items: session.items
        .map((item, index) => this.itemView(session, item, index))
        .sort((a, b) => a.index - b.index),
      stats: battleStats(session, this.now()),
      knowledgePoints: this.knowledgePointsOf(session),
    };
  }

  /** 新开一局前自动结束同账号尚未结束的旧场次（含 legacy battle-1 暂停局），保证恢复校验唯一进行中。 */
  private endEarlierSessions(owner: string, at: Date) {
    const namespace = battleNamespace(owner);
    for (const raw of this.store.externalAll<BattleStored>(namespace)) {
      if (raw.status === 'ended') continue;
      const stamp = new Date(Math.max(at.getTime(), Date.parse(raw.updatedAt))).toISOString();
      if (isChallengeSession(raw)) {
        const session = battleChallengeSessionSchema.parse(raw);
        session.status = 'ended';
        session.endedAt = stamp;
        session.updatedAt = stamp;
        session.revision++;
        session.operations.push(crypto.randomUUID());
        validateChallengeBattle(session);
        this.store.externalPut(namespace, session.id, session);
      } else {
        const legacy = { ...raw } as BattleSession;
        legacy.status = 'ended';
        legacy.exhausted = false;
        legacy.updatedAt = stamp;
        legacy.revision++;
        legacy.operations.push(crypto.randomUUID());
        this.store.externalPut(namespace, legacy.id, legacy);
      }
    }
  }
  create(input: unknown): BattleState {
    const data = createSchema.parse(input);
    const owner = battleOwner(this.store);
    if (!owner) throw new Error('请先绑定账号（Codeforces / AtCoder / 洛谷）后再开始连战');
    const existing = this.sessionsOf(owner).find((session) => session.operations.includes(data.operationId));
    if (existing) return this.state(existing.id);
    const config = this.resolveConfig(data);
    const { preview, selected } = this.collect(owner, config);
    if (!selected.length) throw new Error(preview.message ?? '当前没有可用的连战题目');
    const at = this.now().toISOString();
    const session = battleChallengeSessionSchema.parse({
      id: crypto.randomUUID(),
      handle: owner,
      ruleVersion: BATTLE_CHALLENGE_VERSION,
      revision: 0,
      createdAt: at,
      updatedAt: at,
      status: 'active',
      endedAt: null,
      theme: config.theme,
      domain: config.domain,
      tag: config.tag,
      includeNew: config.includeNew,
      timerEnabled: config.timerEnabled,
      requestedCount: config.count,
      items: selected.map((candidate) => ({
        id: crypto.randomUUID(),
        problem: candidate.problem,
        origin: candidate.origin,
        result: null,
        reason: null,
        elapsedSeconds: null,
        answeredAt: null,
      })),
      operations: [data.operationId],
      origin: data.origin,
    });
    validateChallengeBattle(session);
    return this.store.transaction(() => {
      this.endEarlierSessions(owner, this.now());
      this.store.externalPut(battleNamespace(owner), session.id, session);
      return this.state(session.id);
    });
  }
  /** 智能体确认后创建一局连战：按确认时数据重新选局，全部写入由调用方在同一事务内持久化。 */
  activate(input: unknown): BattleState {
    return this.create({
      ...(input && typeof input === 'object' ? (input as Record<string, unknown>) : {}),
      operationId: crypto.randomUUID(),
      origin: 'agent',
    });
  }

  /** 把一次作答真实回流：更新错题本复习曲线、追加错因快照，并写入重做记录。 */
  private applyFeedback(session: BattleChallengeSession, item: BattleChallengeItem, atIso: string, reason: string | null) {
    if (!item.result) return;
    const profile = this.profileOfKey(item.problem.key, session.handle);
    if (!this.store.get('problems', profile, item.problem.key))
      this.store.put('problems', profile, item.problem.key, problemSchema.parse(item.problem));
    const existingRaw = this.store.get<Review>('reviews', profile, item.problem.key);
    // 今日新知独立做对：只保留题目快照与连战战绩，不进入错题本、不写重做记录。
    if (item.origin === 'new' && !existingRaw && item.result === 'independent') return;
    const old = existingRaw ? reviewSchema.parse(existingRaw) : emptyReview();
    const next = nextReviewState(old, item.result, new Date(atIso));
    const reasons =
      reason && !old.reasons.includes(reason) ? [...old.reasons, reason].slice(-30) : old.reasons;
    const review = reviewSchema.parse({
      ...old,
      ...next,
      reasons,
      firstRedoAt: old.firstRedoAt ?? atIso,
      firstReflectionRequired: old.firstReflectionRequired || old.status === 'pending',
      awaitingEvaluation: null,
      lastEvaluatedDay: localDay(new Date(atIso)),
    });
    this.store.put('reviews', profile, item.problem.key, review);
    if (review.reasons.length && JSON.stringify(old.reasons) !== JSON.stringify(review.reasons)) {
      const snapshot = reasonSnapshotSchema.parse({
        id: crypto.randomUUID(),
        problemKey: item.problem.key,
        savedAt: atIso,
        reasons: review.reasons,
      });
      this.store.externalPut(`reason:${profile}`, snapshot.id, snapshot);
    }
    const attempt: Attempt = {
      id: crypto.randomUUID(),
      problemKey: item.problem.key,
      result: item.result,
      minutes: Math.max(0, Math.round(((item.elapsedSeconds ?? 0) / 60) * 10) / 10),
      note: `连战作答${reason ? ' · ' + reason : ''}`,
      createdAt: atIso,
    };
    this.store.put('attempts', profile, attempt.id, attempt);
  }
  command(id: string, input: unknown): BattleState {
    const data = commandSchema.parse(input);
    const owner = battleOwner(this.store);
    if (!owner) throw new Error('请先绑定账号（Codeforces / AtCoder / 洛谷）');
    if (data.handle && data.handle !== owner) throw new Error('连战账号已变化，请刷新页面');
    const namespace = battleNamespace(owner);
    const raw = this.store.externalGet<BattleStored>(namespace, id);
    if (!raw || !isChallengeSession(raw)) throw new Error('连战不存在');
    const session = battleChallengeSessionSchema.parse(raw);
    if (session.operations.includes(data.operationId)) return this.state(session.id);
    if (session.revision !== data.revision) throw new Error('连战进度已变化，请刷新后重试');
    const at = this.now();
    const atIso = at.toISOString();
    if (data.action === 'end') {
      if (session.status === 'ended') throw new Error('这轮连战已结束');
      session.status = 'ended';
      session.endedAt = atIso;
      session.revision++;
      session.updatedAt = atIso;
      session.operations.push(data.operationId);
      validateChallengeBattle(session);
      this.store.externalPut(namespace, session.id, battleChallengeSessionSchema.parse(session));
      return this.state(session.id);
    }
    if (data.action === 'timer') {
      if (session.status === 'ended') throw new Error('这轮连战已结束');
      if (typeof data.timerEnabled !== 'boolean') throw new Error('请指定计时开关');
      session.timerEnabled = data.timerEnabled;
      session.revision++;
      session.updatedAt = atIso;
      session.operations.push(data.operationId);
      validateChallengeBattle(session);
      this.store.externalPut(namespace, session.id, battleChallengeSessionSchema.parse(session));
      return this.state(session.id);
    }
    if (session.status === 'ended') throw new Error('这轮连战已结束');
    const target = session.items.find((item) => item.result === null);
    if (!target) throw new Error('这轮连战没有待作答题目');
    if (data.itemId && data.itemId !== target.id) throw new Error('当前题目已变化，请刷新后重试');
    if (!data.result) throw new Error('请选择作答结果');
    const reason = data.result === 'independent' ? null : (data.reason?.trim() || null);
    const previousAt = session.items.filter((item) => item.answeredAt).at(-1)?.answeredAt ?? session.createdAt;
    const elapsedSeconds = Math.max(
      0,
      Math.min(86400, Math.round((at.getTime() - Date.parse(previousAt)) / 1000)),
    );
    target.result = data.result;
    target.reason = reason;
    target.elapsedSeconds = elapsedSeconds;
    target.answeredAt = atIso;
    if (!session.items.some((item) => item.result === null)) {
      session.status = 'ended';
      session.endedAt = atIso;
    }
    session.revision++;
    session.updatedAt = atIso;
    session.operations.push(data.operationId);
    validateChallengeBattle(session);
    return this.store.transaction(() => {
      this.applyFeedback(session, target, atIso, reason);
      this.store.externalPut(namespace, session.id, battleChallengeSessionSchema.parse(session));
      return { ...this.state(session.id), answeredItemId: target.id };
    });
  }
  async route(
    path: string,
    method: string,
    input: unknown,
    query: Record<string, string | string[] | undefined> = {},
  ): Promise<unknown> {
    const [id, sub] = path ? path.split('/') : [''];
    if (!id) {
      if (method === 'GET') {
        const sessionId = typeof query.session === 'string' && query.session ? query.session : undefined;
        return this.state(sessionId, query);
      }
      if (method === 'POST') return this.create(input);
      throw new Error('不支持的连战操作');
    }
    if (id === 'preview') {
      if (method === 'GET') return this.preview(query);
      throw new Error('不支持的连战操作');
    }
    if (id === 'records') {
      if (method === 'GET') return this.records();
      throw new Error('不支持的连战操作');
    }
    if (sub) throw new Error('未知连战操作');
    if (method === 'GET') return this.state(decodeURIComponent(id), query);
    if (method === 'POST') return this.command(decodeURIComponent(id), input);
    throw new Error('不支持的连战操作');
  }
}
export type BattleStateResult = BattleState;
export { battleTheme };
