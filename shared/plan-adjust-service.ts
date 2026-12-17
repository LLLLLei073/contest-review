import { z } from 'zod';
import { localDay, problemKey, type CoreStore } from './core-store.js';
import type { Attempt, CFSubmission, Problem } from './domain.js';
import {
  dailyPlanSchema,
  recommendationDifficulty,
  selectProblems,
  weakTags,
  type Catalog,
  type DailyPlan,
  type CategoryName,
} from './training.js';
import {
  addDaysToDateString,
  localNoon,
} from './home-calendar.js';
import {
  baselineTrainingPlan,
  combinedDailyNamespace,
  latestOfficialRatingOf,
} from './training-baseline.js';

const inputSchema = z.object({
  date: z.string().max(40).optional(),
  removeKeys: z.array(z.string().min(1).max(200)).max(20).optional(),
  addReviewKeys: z.array(z.string().min(1).max(200)).max(10).optional(),
  addNewKeys: z.array(z.string().min(1).max(200)).max(10).optional(),
  includeDue: z.boolean().optional(),
  moreNew: z.coerce.number().int().min(1).max(4).optional(),
  fewerNew: z.coerce.number().int().min(1).max(10).optional(),
  newCount: z.coerce.number().int().min(0).max(10).optional(),
  note: z.string().max(200).optional(),
});

const applySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  afterPlan: dailyPlanSchema,
  reviewUpdates: z
    .array(z.object({ key: z.string().min(1).max(200), nextReview: z.string().datetime() }))
    .default([]),
  summary: z.string().max(2000).optional(),
});

export interface PlanDisplay {
  date: string;
  review: { key: string; kind: string; name: string }[];
  newProblems: { key: string; name: string }[];
  newCount: number;
  newShortage?: string | null;
}

export interface PlanAdjustPreview {
  date: string;
  before: PlanDisplay;
  after: PlanDisplay;
  summary: string;
  input: {
    date: string;
    afterPlan: DailyPlan;
    reviewUpdates: { key: string; nextReview: string }[];
    summary: string;
  };
}

const unique = (list: string[] | undefined) => [...new Set((list ?? []).map((s) => s.trim()).filter(Boolean))];

function resolveTargetDate(raw: string | undefined, now: Date): string {
  const today = localDay(now);
  const text = (raw ?? '').trim();
  const lower = text.toLowerCase();
  let date: string;
  if (!text || lower === 'today' || text === '今天') date = today;
  else if (lower === 'tomorrow' || text === '明天') date = addDaysToDateString(today, 1);
  else {
    const parsed = localNoon(text);
    date = localDay(parsed);
  }
  const last = addDaysToDateString(today, 31);
  if (date < today || date > last)
    throw new Error(`只能调整今天或未来 31 天内的题单（${today} 至 ${last}），不能调整 ${date}`);
  return date;
}

/**
 * 智能体单日题单调整服务。
 *
 * preview 只读：基于与今日训练相同的基线计算改动，绝不落库；
 * apply 在用户确认后一次性写入每日题单（以及为加入复习而调整的 nextReview）。
 */
export class PlanAdjustService {
  constructor(
    readonly store: CoreStore,
    private now: () => Date = () => new Date(),
  ) {}

  private describe(plan: DailyPlan, nameOf: (key: string) => string): PlanDisplay {
    return {
      date: plan.date,
      review: plan.review.map((item) => ({ key: item.key, kind: item.kind, name: nameOf(item.key) })),
      newProblems: plan.newKeys.map((key) => ({ key, name: nameOf(key) })),
      newCount: plan.newKeys.length,
      ...(plan.newShortage ? { newShortage: plan.newShortage } : {}),
    };
  }

  preview(input: unknown): PlanAdjustPreview {
    const parsed = inputSchema.safeParse(input ?? {});
    if (!parsed.success)
      throw new Error(
        '调整参数不正确：' +
          parsed.error.issues.map((i) => `${i.path.join('.') || 'input'} ${i.message}`).join('；'),
      );
    const data = parsed.data;
    const now = this.now();
    if (!this.store.active() && !this.store.activeAtcoder()) throw new Error('请先绑定训练账号');
    const date = resolveTargetDate(data.date, now);
    if (data.moreNew != null && data.fewerNew != null)
      throw new Error('不能同时指定 moreNew（增加）和 fewerNew（减少）');
    if (data.newCount != null && (data.moreNew != null || data.fewerNew != null))
      throw new Error('newCount 不能和 moreNew / fewerNew 同时使用');
    const hasOp =
      unique(data.removeKeys).length > 0 ||
      unique(data.addReviewKeys).length > 0 ||
      unique(data.addNewKeys).length > 0 ||
      data.includeDue === true ||
      data.moreNew != null ||
      data.fewerNew != null ||
      data.newCount != null;
    if (!hasOp)
      throw new Error('没有指定要调整的内容（可增删题目、把到期复习排入、或调整新知数量）');

    const cf = this.store.active();
    const rows = this.store.combinedProblems();
    const rowsByKey = new Map(rows.map((r) => [r.key, r]));
    const catalog: Catalog | undefined = cf
      ? this.store.get<Catalog>('catalog_cache', cf, 'current')
      : undefined;
    const catalogByKey = new Map(catalog?.problems.map((p) => [p.key, p]) ?? []);
    const nameOf = (key: string) => rowsByKey.get(key)?.name ?? catalogByKey.get(key)?.name ?? key;

    const base = baselineTrainingPlan(this.store, date, now);
    const beforePlan = base.plan;
    let review = beforePlan.review.map((item) => ({ ...item }));
    let newKeys = [...beforePlan.newKeys];
    let newReasons: Record<string, string> = { ...(beforePlan.newReasons ?? {}) };
    let newShortage: string | null = beforePlan.newShortage ?? null;
    const reviewUpdates: { key: string; nextReview: string }[] = [];
    const changes: string[] = [];
    const note = data.note?.trim();

    // 1) 移除题目（复习栏与新知栏都查）
    const removed: string[] = [];
    for (const key of unique(data.removeKeys)) {
      const ri = review.findIndex((r) => r.key === key);
      const ni = newKeys.indexOf(key);
      if (ri < 0 && ni < 0) throw new Error(`题目 ${key}（${nameOf(key)}）不在 ${date} 的题单中`);
      if (ri >= 0) review.splice(ri, 1);
      if (ni >= 0) {
        newKeys.splice(ni, 1);
        delete newReasons[key];
      }
      removed.push(nameOf(key));
    }
    if (removed.length) changes.push(`移除 ${removed.length} 题：${removed.join('、')}`);

    // 2) 指定错题加入复习栏（最多 5 题）；需要时把该题到期日改到目标日
    const addedReview: string[] = [];
    const reviewAdds = unique(data.addReviewKeys);
    if (reviewAdds.length) {
      const noon = localNoon(date).toISOString();
      for (const key of reviewAdds) {
        const row = rowsByKey.get(key);
        if (!row) throw new Error(`题目 ${key} 不在你的错题本中`);
        if (row.review.ignored || row.review.status === 'mastered')
          throw new Error(`题目「${row.name}」已掌握或已忽略，不能加入复习栏`);
        if (review.some((r) => r.key === key))
          throw new Error(`题目「${row.name}」已在 ${date} 的复习栏中`);
        if (review.length >= 5)
          throw new Error(`复习栏最多 5 题，请先移除一题再添加「${row.name}」`);
        const r = row.review;
        const kind = r.awaitingEvaluation
          ? 'evaluation'
          : r.firstReflectionRequired && r.firstRedoAt && !r.firstReflectionAt
            ? 'reflection'
            : r.status === 'reviewing'
              ? 'due'
              : 'pending';
        review.push({ key, kind });
        addedReview.push(row.name);
        if (r.status === 'reviewing' && (!r.nextReview || localDay(new Date(r.nextReview)) !== date))
          reviewUpdates.push({ key, nextReview: noon });
      }
      changes.push(`加入复习 ${addedReview.length} 题：${addedReview.join('、')}`);
    }

    // 3) 把截至目标日已到期的复习题排进复习栏（不超出 5 题上限）
    if (data.includeDue) {
      const dueKeys = rows
        .filter(
          (p) =>
            !p.review.ignored &&
            !p.review.awaitingEvaluation &&
            p.review.status === 'reviewing' &&
            p.review.nextReview &&
            localDay(new Date(p.review.nextReview)) <= date &&
            !review.some((r) => r.key === p.key),
        )
        .sort(
          (a, b) =>
            a.review.nextReview!.localeCompare(b.review.nextReview!) || a.key.localeCompare(b.key),
        );
      const onlyOp = hasOp && changes.length === 0 && !data.moreNew && !data.fewerNew && data.newCount == null && !reviewAdds.length && !unique(data.addNewKeys).length && !removed.length;
      if (!dueKeys.length) {
        if (onlyOp) throw new Error(`截至 ${date} 没有到期的复习题需要加入复习栏`);
      } else {
        const capacity = 5 - review.length;
        if (capacity <= 0)
          throw new Error('复习栏已满（5 题），请先移除一题或同时指定 removeKeys');
        const inserted = dueKeys.slice(0, capacity);
        for (const p of inserted) review.push({ key: p.key, kind: 'due' });
        changes.push(`排入到期复习 ${inserted.length} 题：${inserted.map((p) => p.name).join('、')}`);
        if (inserted.length < dueKeys.length)
          newShortage = newShortage ?? `复习栏上限 5 题，仍有 ${dueKeys.length - inserted.length} 道到期题未排入`;
      }
    }

    // 4) 指定公开题库中的新题加入新知栏（最多 10 题）
    const addedNew: string[] = [];
    const newAdds = unique(data.addNewKeys);
    if (newAdds.length) {
      if (!cf || !catalog?.problems.length)
        throw new Error('请先完成一次 Codeforces 同步以获取公开题库，再添加指定新题');
      for (const key of newAdds) {
        const item = catalogByKey.get(key);
        if (!item) throw new Error(`新题 ${key} 不在公开题库中，请确认题号或先同步 Codeforces`);
        if (newKeys.includes(key)) throw new Error(`题目「${item.name}」已在 ${date} 的新知栏中`);
        if (newKeys.length >= 10) throw new Error(`新知栏最多 10 题，请先移除一题再添加「${item.name}」`);
        newKeys.push(key);
        newReasons[key] = '手动加入（星澪对话确认）';
        addedNew.push(item.name);
      }
      changes.push(`加入新知 ${addedNew.length} 题：${addedNew.join('、')}`);
    }

    // 5) 调整新知数量：moreNew / fewerNew / newCount
    const pickMore = (count: number): { keys: string[]; reason: string; shortage: string | null } => {
      if (!cf || !catalog?.problems.length)
        throw new Error('请先完成一次 Codeforces 同步以获取公开题库，再补充新题');
      const known = this.store.all<Problem>('problems', cf);
      const subs = this.store.all<CFSubmission>('submissions', cf);
      const ac = this.store.activeAtcoder();
      const acProfile = ac ? `ac~${ac.toLowerCase()}` : '';
      const attempts: Attempt[] = [
        ...this.store.all<Attempt>('attempts', cf),
        ...(acProfile ? this.store.all<Attempt>('attempts', acProfile) : []),
      ];
      const eligible = this.store.combinedProblems().filter((p) => !p.review.ignored);
      const weak = weakTags(
        eligible,
        subs,
        attempts,
        new Map(eligible.map((p) => [p.key, p.review])),
        problemKey,
        now,
      );
      const mastery = this.store.combinedStatistics('all', now).mastery;
      const official = latestOfficialRatingOf(this.store, cf);
      const band = recommendationDifficulty(known, subs, problemKey, official);
      const goal = this.store.weeklyGoal(now);
      const focus = goal ? (goal.categories as CategoryName[]) : undefined;
      const blocked = new Set<string>([
        ...known.map((p) => p.key),
        ...subs.map(problemKey),
        ...eligible.map((p) => p.key),
        ...review.map((r) => r.key),
        ...newKeys,
      ]);
      for (const plan of this.store.all<DailyPlan>('daily_plans', cf))
        for (const key of plan.newKeys) blocked.add(key);
      if (ac)
        for (const plan of this.store.externalAll<DailyPlan>(combinedDailyNamespace(this.store)))
          for (const key of plan.newKeys) blocked.add(key);
      const selection = selectProblems(catalog.problems, blocked, mastery, {
        date,
        count,
        band,
        focus,
        weak,
        relax: true,
      });
      const reason = goal
        ? `星澪补充：贴合本周目标（${goal.categories.join('、')}），推荐区间 ${band.minimum}–${band.maximum}，本题难度`
        : `星澪补充：按当前推荐难度，推荐区间 ${band.minimum}–${band.maximum}，本题难度`;
      return {
        keys: selection.picks.map((p) => p.key),
        reason,
        shortage: selection.shortage,
      };
    };

    const addMore = (want: number, label: string) => {
      const room = 10 - newKeys.length;
      if (room <= 0) throw new Error('新知栏已达 10 题上限，请先移除一题');
      const count = Math.min(want, room);
      const picked = pickMore(count);
      if (!picked.keys.length)
        throw new Error('当前推荐难度带内暂无可补充的新题，请先同步题库或稍后再试');
      for (const key of picked.keys) {
        newKeys.push(key);
        const rating = catalogByKey.get(key)?.rating;
        newReasons[key] = `${picked.reason}${rating != null ? ' ' + rating : ''}`.slice(0, 500);
      }
      if (picked.shortage) newShortage = picked.shortage;
      changes.push(
        `${label} ${picked.keys.length} 题：${picked.keys.map((k) => nameOf(k)).join('、')}` +
          (picked.keys.length < count ? `（题库可补充数量不足，目标 ${count} 题）` : ''),
      );
    };
    const removeNew = (want: number, label: string) => {
      const count = Math.min(want, newKeys.length);
      if (count <= 0) throw new Error('当日新知栏已是空的，无法减少');
      const removedKeys = newKeys.splice(newKeys.length - count, count);
      for (const key of removedKeys) delete newReasons[key];
      changes.push(`${label} ${count} 题：${removedKeys.map((k) => nameOf(k)).join('、')}`);
    };

    if (data.moreNew != null) addMore(data.moreNew, '新增新知');
    else if (data.fewerNew != null) removeNew(data.fewerNew, '减少新知');
    else if (data.newCount != null) {
      const delta = data.newCount - newKeys.length;
      if (delta === 0) throw new Error(`当日新知已经是 ${data.newCount} 题，无需调整`);
      if (delta > 0) addMore(delta, '新增新知');
      else removeNew(-delta, '减少新知');
    }

    if (!changes.length) throw new Error('没有产生任何变化');

    const afterPlan = dailyPlanSchema.parse({
      ...beforePlan,
      review,
      newKeys,
      newReasons: Object.fromEntries(Object.entries(newReasons).filter(([key]) => newKeys.includes(key))),
      newShortage,
      catalogReady: beforePlan.catalogReady || !!catalog,
    });
    const summary = `调整 ${date} 题单：${changes.join('；')}${note ? `（${note}）` : ''}`;
    return {
      date,
      before: this.describe(beforePlan, nameOf),
      after: this.describe(afterPlan, nameOf),
      summary,
      input: { date, afterPlan, reviewUpdates, summary },
    };
  }

  apply(input: unknown): { date: string; summary: string; plan: DailyPlan } {
    const parsed = applySchema.parse(input);
    const now = this.now();
    const today = localDay(now);
    if (parsed.date < today) throw new Error('计划日期已经过去，请重新生成方案');
    if (parsed.date > addDaysToDateString(today, 31))
      throw new Error('只能调整今天或未来 31 天内的题单，请重新生成方案');
    if (!this.store.active() && !this.store.activeAtcoder()) throw new Error('请先绑定训练账号');
    const after = dailyPlanSchema.parse(parsed.afterPlan);
    if (after.date !== parsed.date) throw new Error('方案日期与题单不一致，请重新生成方案');
    const summary = parsed.summary ?? `已调整 ${after.date} 题单`;
    return this.store.transaction(() => {
      for (const update of parsed.reviewUpdates) {
        const profile = this.store.profileForKey(update.key);
        const row = this.store.problems(profile).find((p) => p.key === update.key);
        if (!row) throw new Error(`题目 ${update.key} 已不存在，请重新生成方案`);
        if (row.review.ignored || row.review.status === 'mastered')
          throw new Error(`题目「${row.name}」状态已变化，请重新生成方案`);
        this.store.saveReview(profile, update.key, {
          ...row.review,
          nextReview: update.nextReview,
        });
      }
      const cf = this.store.active();
      const ac = this.store.activeAtcoder();
      if (ac) this.store.externalPut(combinedDailyNamespace(this.store), after.date, after);
      if (cf) {
        const cfPlan = dailyPlanSchema.parse({
          ...after,
          review: ac ? after.review.filter((r) => !r.key.startsWith('atcoder:')) : after.review,
        });
        this.store.put('daily_plans', cf, after.date, cfPlan);
      }
      return { date: after.date, summary, plan: after };
    });
  }
}
