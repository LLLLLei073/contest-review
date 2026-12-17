import { z } from 'zod';
import { localDay, problemKey, type CoreStore } from './core-store.js';
import { learningNamespace, type LearningRecord } from './learning-domain.js';
import type { Attempt, CFContest, CFSubmission, CFRating } from './domain.js';
import {
  categoryNames,
  recommendationDifficulty,
  selectProblems,
  weakTags,
  type Catalog,
  type CategoryName,
} from './training.js';
import { normalizeCategoryName } from './weekly.js';
import { estimateMinutes } from './plan-optimizer.js';
import { calibrateBand, contestPerformance } from './contest-performance.js';
import { buildDay, buildProgram, estimateForRating, phaseCount } from './program-planner.js';
import { buildProgramReport, type ProgramReport } from './program-report.js';
import {
  phaseLabels,
  programAssignment,
  programNamespace,
  programProgress,
  trainingProgramSchema,
  type ProgramAssignment,
  type TrainingProgram,
} from './program-domain.js';

const generateInputSchema = z.object({
  duration: z
    .preprocess(
      (value) => (typeof value === 'string' && value.trim() ? Number(value) : value),
      z.union([z.literal(7), z.literal(14)]),
    )
    .default(7),
  style: z.enum(['balanced', 'sprint', 'steady']).default('balanced'),
  dailyCount: z.coerce.number().int().min(6).max(10).default(8),
  focus: z.array(z.enum(categoryNames)).min(1).max(2).optional(),
  /** 一键续期：接续某期已完成计划的结论（报告 nextRound）。 */
  carryOver: z
    .object({
      fromProgramId: z.string().min(1).max(200),
      difficultyShift: z.number().int().min(-200).max(200),
      dailyCountDelta: z.number().int().min(-2).max(2),
      focus: z.enum(categoryNames).array().min(1).max(2).optional(),
      rotateFocus: z.boolean().optional(),
    })
    .optional(),
  /** 热身档纳入 AtCoder 题（估计难度、知识点未映射），默认关闭。 */
  includeAtcoder: z.boolean().default(false),
});
const idInputSchema = z.object({ id: z.string().min(1).max(200) });
const swapInputSchema = z.object({
  id: z.string().min(1).max(200),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  key: z.string().min(1).max(200),
});
interface ProgramState {
  draft: TrainingProgram | null;
  active: TrainingProgram | null;
  progress: ReturnType<typeof programProgress> | null;
  today: (ProgramAssignment & { date: string; theme: string | null; phase: string | null }) | null;
  analysis: {
    mastery: { name: string; score: number; samples: number }[];
    suggestedFocus: CategoryName[];
    band: { minimum: number; maximum: number; preferred: number; basis: string };
  };
  summary: { total: number; ac: number; independent: number } | null;
  /** 规则版总结报告（纯派生）；completed 显示全量，active 过半显示进行中简版。 */
  report: ProgramReport | null;
  /** 仅 generate 响应携带：生成时的候选不足等提示。 */
  generationWarnings?: string[];
  /** 计划中引用题目的展示信息（key → 题名/难度/链接）。 */
  catalog: Record<string, { name: string; rating: number | null; url: string }>;
}
export class ProgramService {
  constructor(
    readonly store: CoreStore,
    private now: () => Date = () => new Date(),
  ) {}
  scope() {
    if (!this.store.active() && !this.store.activeAtcoder()) throw new Error('请先绑定训练账号');
    return programNamespace(this.store.active() || '-', this.store.activeAtcoder() || '');
  }
  private records(): TrainingProgram[] {
    return this.store
      .externalAll<TrainingProgram>(this.scope())
      .map((r) => trainingProgramSchema.parse(r));
  }
  draft() {
    return this.records().find((p) => p.status === 'draft') ?? null;
  }
  active() {
    return this.records().find((p) => p.status === 'active') ?? null;
  }
  private profiles() {
    return [
      this.store.active(),
      this.store.activeAtcoder() ? 'ac~' + this.store.activeAtcoder().toLowerCase() : '',
    ].filter(Boolean);
  }
  private cfSubmissions() {
    const cf = this.store.active();
    return cf ? this.store.all<CFSubmission>('submissions', cf) : [];
  }
  private allAttempts() {
    return this.profiles().flatMap((p) => this.store.all<Attempt>('attempts', p));
  }
  private acceptedDays(): Map<string, string> {
    const map = new Map<string, string>();
    for (const profile of this.profiles())
      for (const s of this.store.all<CFSubmission>('submissions', profile)) {
        if (s.verdict !== 'OK' || s.author.teamId) continue;
        const day = localDay(new Date(s.creationTimeSeconds * 1000));
        const key = problemKey(s);
        const existing = map.get(key);
        if (existing === undefined || day < existing) map.set(key, day);
      }
    return map;
  }
  /**
   * AtCoder 热身池：kenkoooo 目录转 catalog 条目（估计难度、tags 为空）。
   * 虚拟 contestId 用 800000+ 段（CF 目录不收录 ≥100000），同场比赛自然命中「同比赛限两题」。
   * blocked 直接过滤已做/已排的题（AtCoder 已做题会出现在 problems 表，key 同为 atcoder:*）。
   */
  private atcoderPool(blocked: Set<string>): Catalog['problems'] {
    const meta = this.store.externalGet<{
      problems: { id: string; contest_id: string; problem_index: string; name: string }[];
      models: Record<string, { difficulty?: number | null }>;
    }>('atcoder-meta', 'catalog');
    if (!meta?.problems.length) return [];
    const contestSlot = new Map<string, number>();
    const pool: Catalog['problems'] = [];
    for (const p of meta.problems) {
      const key = `atcoder:${p.id}`;
      if (blocked.has(key)) continue;
      const difficulty = meta.models[p.id]?.difficulty;
      if (difficulty == null || !Number.isFinite(difficulty)) continue;
      let slot = contestSlot.get(p.contest_id);
      if (slot === undefined) {
        let hashValue = 0;
        for (let i = 0; i < p.contest_id.length; i++)
          hashValue = (Math.imul(hashValue, 31) + p.contest_id.charCodeAt(i)) >>> 0;
        slot = 800000 + (hashValue % 100000);
        contestSlot.set(p.contest_id, slot);
      }
      pool.push({
        key,
        contestId: slot,
        index: p.problem_index,
        name: p.name || p.id,
        rating: Math.round(difficulty),
        tags: [],
        url: `https://atcoder.jp/contests/${p.contest_id}/tasks/${p.id}`,
        solvedCount: null,
      });
    }
    return pool;
  }
  private analysis() {
    const cf = this.store.active();
    const rows = this.store.combinedProblems().filter((p) => !p.review.ignored);
    const submissions = this.cfSubmissions();
    const attempts = this.allAttempts();
    const reviews = new Map(rows.map((r) => [r.key, r.review]));
    const mastery = this.store.combinedStatistics('all', this.now()).mastery;
    const weak = weakTags(rows, submissions, attempts, reviews, problemKey, this.now());
    const official = cf
      ? this.store
          .contests(cf)
          .filter((c) => c.rating)
          .sort(
            (a, b) => (b.rating?.ratingUpdateTimeSeconds ?? 0) - (a.rating?.ratingUpdateTimeSeconds ?? 0),
          )[0]?.rating?.newRating
      : undefined;
    // 长期计划与每日计划共用同一赛时校准：赛时稳定解出高于当前分的题 → 难度带上探。
    // 取原始比赛行（带 durationSeconds），派生 ContestRow 切不出赛时窗口。
    const performance = cf
      ? contestPerformance(
          this.store.all<CFContest & { rating?: CFRating }>('contests', cf),
          submissions,
          this.now(),
        )
      : null;
    const band = calibrateBand(
      recommendationDifficulty(rows, submissions, problemKey, official),
      performance && performance.sampledContests ? performance : null,
    );
    const ranked = [...mastery].sort((a, b) => a.score - b.score || b.samples - a.samples);
    const suggested = (ranked.filter((a) => a.samples >= 2).length ? ranked.filter((a) => a.samples >= 2) : ranked)
      .slice(0, 2)
      .map((a) => a.name);
    return { rows, submissions, attempts, mastery, weak, band, suggestedFocus: suggested };
  }
  /** 把对话里的领域别名归一成训练领域，并给出中文报错。 */
  private normalizeInput(input: unknown): Record<string, unknown> {
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new Error('训练计划参数需要是一个对象，例如 {"duration":7,"focus":["图论"]}');
    const raw = { ...(input as Record<string, unknown>) };
    if (raw.focus !== undefined) {
      const list = Array.isArray(raw.focus)
        ? raw.focus
        : typeof raw.focus === 'string'
          ? [raw.focus]
          : null;
      if (!list) throw new Error('focus 需要是训练领域列表');
      const names: CategoryName[] = [];
      for (const item of list) {
        if (typeof item !== 'string' || !item.trim())
          throw new Error(`训练领域需要是文字：${categoryNames.join('、')}`);
        const name = normalizeCategoryName(item);
        if (!name)
          throw new Error(`未识别的训练领域「${item}」；可选：${categoryNames.join('、')}`);
        if (!names.includes(name)) names.push(name);
      }
      if (names.length > 2) throw new Error('长期计划主攻方向最多选择两个领域');
      if (names.length) raw.focus = names;
      else delete raw.focus;
    }
    return raw;
  }
  private buildRecord(input: unknown): { record: TrainingProgram; warnings: string[] } {
    const { duration, style, dailyCount, focus, carryOver, includeAtcoder } = generateInputSchema.parse(
      this.normalizeInput(input),
    );
    const cf = this.store.active();
    const catalog = cf ? this.store.get<Catalog>('catalog_cache', cf, 'current') : undefined;
    if (!catalog?.problems.length)
      throw new Error('请先完成一次 Codeforces 同步以获取公开题库，再生成训练计划');
    if (this.active()) throw new Error('已有进行中的长期计划，请先放弃当前计划再重新生成');
    const { rows, submissions, attempts, mastery, weak, band, suggestedFocus } = this.analysis();
    // 主攻方向默认链：显式选择 > 本周目标类目（用户声明的方向优先） > 掌握度薄弱兜底。
    const goalCategories = this.store.weeklyGoal(this.now())?.categories ?? [];
    let chosen = focus?.length
      ? (focus as CategoryName[])
      : goalCategories.length
        ? (goalCategories.slice(0, 2) as CategoryName[])
        : suggestedFocus;
    let effectiveBand = band;
    let effectiveDailyCount = dailyCount;
    let effectiveStyle: 'balanced' | 'sprint' | 'steady' = style;
    let carryNote = '';
    const blocked = new Set<string>([
      ...submissions.map(problemKey),
      ...rows.map((r) => r.key),
    ]);
    for (const profile of this.profiles())
      for (const plan of this.store.all<{ newKeys: string[] }>('daily_plans', profile))
        for (const key of plan.newKeys) blocked.add(key);
    // 已应用规划决策对 AtCoder 绑定账号写在 daily: 命名空间——同样排除，避免重复选题。
    for (const plan of this.store.externalAll<{ newKeys: string[] }>(
      `daily:${this.store.active() || '-'}:${(this.store.activeAtcoder() || '').toLowerCase() || '-'}`,
    ))
      for (const key of plan.newKeys) blocked.add(key);
    if (carryOver) {
      const previous = this.records().find(
        (p) => p.id === carryOver.fromProgramId && (p.status === 'completed' || p.status === 'abandoned'),
      );
      if (!previous) throw new Error('要接续的计划不存在或尚未结束');
      // 上期安排过的题整体排除，避免连续两期重复做同一题。
      for (const day of previous.days) for (const p of day.problems) blocked.add(p.key);
      const clampRating = (n: number) => Math.max(800, Math.min(3500, n));
      effectiveBand = {
        ...band,
        minimum: clampRating(band.minimum + carryOver.difficultyShift),
        maximum: clampRating(band.maximum + carryOver.difficultyShift),
        preferred: clampRating(band.preferred + carryOver.difficultyShift),
      };
      effectiveDailyCount = Math.max(6, Math.min(10, dailyCount + carryOver.dailyCountDelta));
      if (carryOver.focus?.length) chosen = carryOver.focus as CategoryName[];
      else if (carryOver.rotateFocus) {
        // 轮换：排除上期主攻后取当前最薄弱的 1–2 个领域。
        const ranked = [...mastery].sort((a, b) => a.score - b.score || b.samples - a.samples);
        const next = ranked.filter((a) => !previous.focus.includes(a.name)).slice(0, previous.focus.length);
        if (next.length) chosen = next.map((a) => a.name);
      }
      carryNote = [
        `接续上一期：难度平移 ${carryOver.difficultyShift >= 0 ? '+' : ''}${carryOver.difficultyShift}`,
        effectiveDailyCount !== dailyCount ? `每日题量 ${dailyCount} → ${effectiveDailyCount}` : '',
        `主攻 ${chosen.join('、')}`,
      ]
        .filter(Boolean)
        .join('；');
      // 续期沿用上一期的弧线风格（未显式传 style 时）。
      effectiveStyle = previous.style ?? 'balanced';
    }
    const minutes = estimateMinutes(
      attempts.filter((a) => a.result === 'independent').map((a) => a.minutes),
      'new',
    );
    const atcoderPool =
      includeAtcoder && cf ? this.atcoderPool(blocked) : [];
    // 选题扰动种子：同日放弃后重新生成换一批平局题（计划内重放仍确定）。
    const seed = crypto.randomUUID();
    const { program, warnings } = buildProgram({
      today: localDay(this.now()),
      duration,
      style: effectiveStyle,
      dailyCount: effectiveDailyCount,
      focus: chosen,
      catalog: catalog.problems,
      blocked,
      mastery,
      weak,
      band: effectiveBand,
      minutesPerProblem: minutes.minutes,
      minutesBasis: minutes.basis,
      atcoderPool,
      seed,
    });
    if (weak.size === 0)
      warnings.push('暂无失败与错题记录，针对性权重按掌握度与题目质量先验兜底');
    if (carryNote) warnings.unshift(carryNote);
    for (const warning of warnings) console.warn(`[program] ${warning}`);
    if (program.days.every((d) => d.problems.length === 0))
      throw new Error('当前难度基准下没有任何可安排的新题：请先同步题库，或完成几道题以校准难度');
    const record = trainingProgramSchema.parse({
      ...program,
      id: crypto.randomUUID(),
      createdAt: this.now().toISOString(),
      basis: carryNote ? `${program.basis}；${carryNote}` : program.basis,
      style: effectiveStyle,
      seed,
    });
    return { record, warnings };
  }
  generate(input: unknown): ProgramState {
    const { record, warnings } = this.buildRecord(input);
    // 一个账号同时只保留一份草稿：草稿一律以自身 id 为 key 存储（历史 'draft'
    // 字面量 key 是旧版残留——abandon 按 id 写副本后原行残留，导致预览永不消失）。
    for (const old of this.records().filter((p) => p.status === 'draft'))
      this.store.externalDelete(this.scope(), old.id);
    this.store.externalDelete(this.scope(), 'draft');
    this.store.externalPut(this.scope(), record.id, record);
    const result = this.state();
    result.generationWarnings = warnings;
    return result;
  }
  /**
   * 纯预览：生成一份计划参数与完整排题，但不写草稿也不改任何记录。
   * 用于智能体 propose_change(program)：用户确认后再由 activateProgram 落库。
   */
  previewGeneration(input: unknown): {
    before: null;
    after: {
      duration: 7 | 14;
      dailyCount: number;
      focus: CategoryName[];
      style: string;
      basis: string;
      startDate: string;
      endDate: string;
      totalProblems: number;
      days: {
        index: number;
        date: string;
        phase: string;
        phaseLabel: string;
        theme: string;
        problemCount: number;
        estimateMinutes: number;
      }[];
      warnings: string[];
    };
    program: TrainingProgram;
    warnings: string[];
    summary: string;
  } {
    const { record, warnings } = this.buildRecord(input);
    const styleLabel =
      record.style === 'sprint' ? '纯冲刺' : record.style === 'steady' ? '稳态节奏' : '均衡进阶';
    const totalProblems = new Set(record.days.flatMap((d) => d.problems.map((p) => p.key))).size;
    const after = {
      duration: record.duration,
      dailyCount: record.dailyCount,
      focus: [...record.focus],
      style: record.style ?? 'balanced',
      basis: record.basis,
      startDate: record.days[0]?.date ?? '',
      endDate: record.days.at(-1)?.date ?? '',
      totalProblems,
      days: record.days.map((d, i) => ({
        index: i + 1,
        date: d.date,
        phase: d.phase,
        phaseLabel: phaseLabels[d.phase],
        theme: d.theme,
        problemCount: d.problems.length,
        estimateMinutes: d.estimateMinutes,
      })),
      warnings,
    };
    const summary = `生成 ${record.duration} 天训练计划（主攻 ${record.focus.join('、')}，每日约 ${record.dailyCount} 题，${styleLabel}）`;
    return { before: null, after, program: record, warnings, summary };
  }
  /**
   * 启用预生成好的计划（用户确认后调用）：只在这里落库为 active，
   * 清理已有草稿，并写入采纳时的掌握度基线。
   */
  activateProgram(input: unknown): ProgramState {
    const raw =
      input && typeof input === 'object' && 'program' in input
        ? (input as { program: unknown }).program
        : input;
    const program = trainingProgramSchema.parse(raw);
    if (this.active()) throw new Error('已有进行中的长期计划，请先放弃当前计划再启用新计划');
    const confirmed = trainingProgramSchema.parse({
      ...program,
      status: 'active',
      confirmedAt: this.now().toISOString(),
      baselineMastery: this.analysis().mastery.map(({ name, score, samples }) => ({ name, score, samples })),
    });
    for (const old of this.records().filter((p) => p.status === 'draft'))
      this.store.externalDelete(this.scope(), old.id);
    this.store.externalDelete(this.scope(), 'draft');
    this.store.externalPut(this.scope(), confirmed.id, confirmed);
    return this.state();
  }
  confirm(input: unknown): ProgramState {
    const { id } = idInputSchema.parse(input);
    const found = this.records().find((p) => p.id === id && p.status === 'draft');
    if (!found) throw new Error('计划预览不存在或已失效，请重新生成');
    if (this.active()) throw new Error('已有进行中的长期计划');
    const confirmed = trainingProgramSchema.parse({
      ...found,
      status: 'active',
      confirmedAt: this.now().toISOString(),
      baselineMastery: this.analysis().mastery.map(({ name, score, samples }) => ({ name, score, samples })),
    });
    this.store.externalDelete(this.scope(), 'draft');
    this.store.externalPut(this.scope(), confirmed.id, confirmed);
    return this.state();
  }
  abandon(input: unknown): ProgramState {
    const { id } = idInputSchema.parse(input);
    const found = this.records().find(
      (p) => p.id === id && (p.status === 'draft' || p.status === 'active'),
    );
    if (!found) throw new Error('计划不存在或已结束');
    // 草稿以自身 id 为 key 存储；abandon 原地改状态即可（无残留行）。
    // 旧版 'draft' 字面量 key 的残留行在此一并清理。
    this.store.externalDelete(this.scope(), 'draft');
    this.store.externalPut(
      this.scope(),
      found.id,
      trainingProgramSchema.parse({ ...found, status: 'abandoned' }),
    );
    return this.state();
  }
  swap(input: unknown): ProgramState {
    const { id, date, key } = swapInputSchema.parse(input);
    const found = this.records().find(
      (p) => p.id === id && (p.status === 'draft' || p.status === 'active'),
    );
    if (!found) throw new Error('计划不存在或已结束');
    const cf = this.store.active();
    const catalog = cf ? this.store.get<Catalog>('catalog_cache', cf, 'current') : undefined;
    if (!catalog?.problems.length) throw new Error('公开题库缺失，请先重新同步 Codeforces');
    const dayIndex = found.days.findIndex((d) => d.date === date);
    if (dayIndex < 0) throw new Error('该日期不在计划范围内');
    const day = found.days[dayIndex];
    const slotIndex = day.problems.findIndex((p) => p.key === key);
    if (slotIndex < 0) throw new Error('该题不在此日计划中');
    const slot = day.problems[slotIndex];
    const accepted = this.acceptedDays();
    if (found.status === 'active' && accepted.get(key)) throw new Error('该题已完成，不能换题');
    const rows = this.store.combinedProblems().filter((p) => !p.review.ignored);
    const weak = weakTags(
      rows,
      this.cfSubmissions(),
      this.allAttempts(),
      new Map(rows.map((r) => [r.key, r.review])),
      problemKey,
      this.now(),
    );
    // 被换下的题保留在排除集里，避免换题又选中它自身。
    const blocked = new Set<string>([
      ...this.cfSubmissions().map(problemKey),
      ...rows.map((r) => r.key),
      ...found.days.flatMap((d) => d.problems.map((p) => p.key)),
    ]);
    const selection = selectProblems(catalog.problems, blocked, this.analysis().mastery, {
      date,
      count: 1,
      band: { minimum: day.band.minimum, maximum: day.band.maximum, preferred: day.band.preferred },
      focus: day.focus,
      weak,
      role: slot.role,
      relax: true,
    });
    const next = selection.picks[0];
    if (!next) throw new Error('该难度带内暂无可替换的新题，请先同步题库或稍后再试');
    const perProblemMinutes = estimateMinutes(
      this.allAttempts().filter((a) => a.result === 'independent').map((a) => a.minutes),
      'new',
    ).minutes;
    const catalogByKey = new Map(catalog.problems.map((p) => [p.key, p]));
    const days = found.days.map((d, i) => {
      if (i !== dayIndex) return d;
      const problems = d.problems.map((p, j) => (j === slotIndex ? next : p));
      return {
        ...d,
        problems,
        estimateMinutes: problems.reduce(
          (sum, p) => sum + estimateForRating(perProblemMinutes, catalogByKey.get(p.key)?.rating ?? null, d.band.preferred),
          0,
        ),
        reasons: Object.fromEntries(
          Object.entries(d.reasons).filter(([k]) => k !== key && k !== next.key),
        ) as Record<string, string>,
      };
    });
    days[dayIndex].reasons[next.key] =
      `换题（原 ${key}）：${day.reasons[key] ?? phaseLabels[day.phase] + '·' + day.theme}`;
    this.store.externalPut(
      this.scope(),
      found.id,
      trainingProgramSchema.parse({ ...found, days }),
    );
    return this.state();
  }
  /**
   * 中期自适应校准：按前半程完成率调整剩余天（date ≥ 今天）。
   * ≥85% 难度 +100；<50% 难度 −100 且训练日题量 −1（min 4）；中间只刷新选题。phase 序列与日期保持不变。
   */
  recalibrate(input: unknown): ProgramState {
    const { id } = idInputSchema.parse(input);
    const found = this.records().find((p) => p.id === id && p.status === 'active');
    if (!found) throw new Error('只有进行中的计划可以校准');
    const today = localDay(this.now());
    const accepted = this.acceptedDays();
    const past = found.days.filter((d) => d.date < today);
    if (past.length < 2) throw new Error('计划开始至少两天后才能校准');
    const total = past.reduce((sum, d) => sum + d.problems.length, 0);
    const ac = past.reduce(
      (sum, d) =>
        sum +
        d.problems.filter((p) => {
          const at = accepted.get(p.key);
          return at !== undefined && at <= d.date;
        }).length,
      0,
    );
    if (!total) throw new Error('前半程还没有已安排的题目，无法校准');
    const acRate = ac / total;
    const shift = acRate >= 0.85 ? 100 : acRate < 0.5 ? -100 : 0;
    const dailyCount = acRate < 0.5 ? Math.max(4, found.dailyCount - 1) : found.dailyCount;
    const note =
      shift > 0
        ? `前半程完成率 ${Math.round(acRate * 100)}%（${ac}/${total}），执行力强：剩余天难度上调 100`
        : shift < 0
          ? `前半程完成率 ${Math.round(acRate * 100)}%（${ac}/${total}），负荷下调：剩余天难度回落 100，训练日每天 ${dailyCount} 题`
          : `前半程完成率 ${Math.round(acRate * 100)}%（${ac}/${total}），节奏正常：刷新剩余选题`;
    const cf = this.store.active();
    const catalog = cf ? this.store.get<Catalog>('catalog_cache', cf, 'current') : undefined;
    if (!catalog?.problems.length) throw new Error('公开题库缺失，无法重新选题，请先同步 Codeforces');
    const { rows, mastery, weak } = this.analysis();
    const minutesPerProblem = estimateMinutes(
      this.allAttempts().filter((a) => a.result === 'independent').map((a) => a.minutes),
      'new',
    ).minutes;
    const blocked = new Set<string>([
      ...this.cfSubmissions().map(problemKey),
      ...rows.map((r) => r.key),
      ...past.flatMap((d) => d.problems.map((p) => p.key)),
    ]);
    const clamped = (n: number) => Math.max(800, Math.min(3500, n));
    const days = found.days.map((day, i) => {
      if (day.date < today) return day;
      // 减负荷由 dailyCount −1 传导（min 4），训练日与特殊日都按同一 dailyCount 换算。
      const count = Math.max(4, phaseCount(day.phase, dailyCount));
      return buildDay({
        date: day.date,
        index: i,
        phase: day.phase,
        block: day.phase === 'reinforce' ? (/强化II/.test(day.theme) ? 'II' : 'I') : undefined,
        count,
        band: {
          minimum: clamped(day.band.minimum + shift),
          maximum: clamped(day.band.maximum + shift),
          preferred: clamped(day.band.preferred + shift),
        },
        focus: day.focus,
        catalog: catalog.problems,
        blocked,
        mastery,
        weak,
        minutesPerProblem,
        reasonPrefix: '校准后',
      });
    });
    if (days.every((d) => d.problems.length === 0)) throw new Error('校准后没有可选的新题，请先同步题库');
    const updated = trainingProgramSchema.parse({
      ...found,
      days,
      dailyCount,
      recalibrations: [
        ...(found.recalibrations ?? []),
        { at: this.now().toISOString(), acRate, shift, note },
      ].slice(-4),
    });
    this.store.externalPut(this.scope(), updated.id, updated);
    return this.state();
  }
  private summary(program: TrainingProgram, accepted: Map<string, string>) {
    const keys = [...new Set(program.days.flatMap((d) => d.problems.map((p) => p.key)))];
    const attempts = this.allAttempts();
    return {
      total: keys.length,
      ac: keys.filter((k) => accepted.has(k)).length,
      independent: new Set(
        attempts.filter((a) => a.result === 'independent' && keys.includes(a.problemKey)).map((a) => a.problemKey),
      ).size,
    };
  }
  /** 规则版总结报告：active/completed 可用（进行中给出截至今天的进度口径）。 */
  report() {
    const program =
      this.active() ?? this.records().find((p) => p.status === 'completed') ?? null;
    if (!program) throw new Error('没有进行中或已完成的长期计划');
    const accepted = this.acceptedDays();
    const transfers = this.store
      .externalAll<LearningRecord>(
        learningNamespace(this.store.active() || '-', this.store.activeAtcoder()),
      )
      .filter((r) => r.kind === 'transfer')
      .map((r) => ({
        result: r.kind === 'transfer' ? r.result : '',
        problemKey: r.kind === 'transfer' ? r.problemKey : '',
        targetKey: r.kind === 'transfer' ? r.targetKey : '',
      }));
    const report = buildProgramReport({
      program,
      acceptedDays: accepted,
      attempts: this.allAttempts(),
      transfers,
      simulations: this.store
        .simulations()
        .map((s) => ({ startedAt: s.startedAt, solved: s.solved, total: s.problems.length, ended: s.ended })),
      currentMastery: this.analysis().mastery,
      today: localDay(this.now()),
    });
    return { program, report };
  }
  state(): ProgramState {
    const program = this.active() ?? this.records().find((p) => p.status === 'completed') ?? null;
    const accepted = this.acceptedDays();
    let progress: ProgramState['progress'] = null;
    if (program) {
      progress = programProgress(program, localDay(this.now()), accepted);
      // 全部完成后自动收束（最后一天在当天或已过），避免状态滞留。
      if (
        progress.percent === 100 &&
        program.status === 'active' &&
        (program.days.at(-1)?.date ?? '') <= localDay(this.now())
      ) {
        const finished = trainingProgramSchema.parse({
          ...program,
          status: 'completed',
          finishedAt: this.now().toISOString(),
        });
        this.store.externalPut(this.scope(), finished.id, finished);
        progress = programProgress(finished, localDay(this.now()), accepted);
        return this.composeState(finished, progress, accepted);
      }
    }
    return this.composeState(program, progress, accepted);
  }
  private composeState(
    program: TrainingProgram | null,
    progress: ProgramState['progress'],
    accepted: Map<string, string>,
  ): ProgramState {
    const today = localDay(this.now());
    const assignment = program ? programAssignment(program, today, accepted) : null;
    const day = program && assignment?.dayIndex != null ? program.days[assignment.dayIndex] : null;
    const { mastery, band, suggestedFocus } = this.analysis();
    const draft = this.draft();
    const cf = this.store.active();
    const catalogRows = cf ? this.store.get<Catalog>('catalog_cache', cf, 'current')?.problems ?? [] : [];
    const byKey = new Map(catalogRows.map((p) => [p.key, p]));
    const referenced = [
      ...new Set((program ?? draft)?.days.flatMap((d) => d.problems.map((p) => p.key)) ?? []),
    ];
    const catalog: ProgramState['catalog'] = {};
    for (const key of referenced) {
      const p = byKey.get(key);
      if (p) catalog[key] = { name: p.name, rating: p.rating, url: p.url };
    }
    return {
      draft: this.draft(),
      active: program,
      progress,
      today:
        assignment && day
          ? { ...assignment, date: today, theme: day.theme, phase: day.phase }
          : { keys: [], reasons: {}, shortage: null, dayIndex: null, carryCount: 0, date: today, theme: null, phase: null },
      analysis: { mastery, suggestedFocus, band },
      summary: program ? this.summary(program, accepted) : null,
      report: program ? this.report().report : null,
      catalog,
    };
  }
  route(action: string, method: string, input?: unknown) {
    if (action === 'state' && method === 'GET') return this.state();
    if (action === 'generate' && method === 'POST') return this.generate(input);
    if (action === 'preview' && method === 'POST') return this.previewGeneration(input);
    if (action === 'activate' && method === 'POST') return this.activateProgram(input);
    if (action === 'confirm' && method === 'POST') return this.confirm(input);
    if (action === 'abandon' && method === 'POST') return this.abandon(input);
    if (action === 'swap' && method === 'POST') return this.swap(input);
    if (action === 'recalibrate' && method === 'POST') return this.recalibrate(input);
    throw new Error('未知训练计划操作');
  }
}
