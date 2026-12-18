import { z } from 'zod';
import { CoreStore, localDay, problemKey } from './core-store.js';
import type { CFContest, CFRating, CFSubmission, ContestReview } from './domain.js';
import {
  AiReviewer,
  aiConfigSchema,
  aiReviewInputSchema,
  aiReviewRecordSchema,
  aiReviewNamespace,
  type AiConfig,
  type FetchLike,
} from './ai-review.js';
import { ASTRA_PERSONA, astraComplete, agentTool, runReAct, type ToolBudget } from './astra-model.js';
import { LearningService } from './learning-service.js';
import { fingerprint, hintSchema, revisionSchema, transferSchema, type Citation } from './learning-domain.js';
import { categoryNames, dailyPlanSchema } from './training.js';
import { PlanAdjustService } from './plan-adjust-service.js';
import { ProgramService } from './program-service.js';
import { BattleService, battleConfigSchema } from './battle-service.js';
import { normalizeWeeklyGoalInput } from './weekly.js';
import { proposalChatText } from './proposal-view.js';
import { monthlyReport, monthlyQuerySchema } from './monthly-report.js';
import { contestPerformance } from './contest-performance.js';
import { buildInsights } from './insights.js';
import { ReviewWorkflowService, checkpointSchema, stageLabels } from './review-workflow.js';
import { PlanningService } from './planning-service.js';
import { planningDateSchema } from './planning-domain.js';
import { knowledgeCards } from './knowledge.js';
import { emptyContestReview, type XcpcHistory } from './xcpc.js';
import {
  agentContextSchema,
  agentNamespace,
  agentRecordSchema,
  agentRunInputSchema,
  changeActions,
  type AgentContext,
  type AgentRecord,
  type AgentEvent,
} from './agent-domain.js';
import {
  ARTIFACT_SESSION_LIMIT,
  clampArtifactPayload,
  clampSummary,
  type ArtifactKind,
} from './artifact-domain.js';
import {
  isDirectToolName,
  readToolLabels,
  readToolRegistry,
  readToolSchemas,
  type ContestReportPayload,
  type ContestReportRow,
  type DirectOnlyToolName,
  type MonthlyReportPayload,
  type ReadToolName,
  type TrainingStatsPayload,
} from './agent-tools.js';
import { queryProblems } from './problem-query.js';

const base = () => ({ id: crypto.randomUUID(), createdAt: new Date().toISOString() });
/** 一轮里最多执行多少次工具调用：超出的请求不再执行，而是让模型用已有信息作答。 */
const TOOL_CALL_LIMIT = 12;
/** 新建会话的默认标题；首条用户消息会把它换成这段对话的内容摘要。 */
const DEFAULT_SESSION_TITLE = '与星澪的对话';
/**
 * 工具成功后的轨迹摘要。
 *
 * 读工具的返回值带 summary（卡片摘要），直接复用；其余工具给一句固定说明，
 * 让对话里只出现一行「调用了什么」，不铺开原始数据。
 *
 * 同名工具读了不同数据时，摘要必须能区分，否则两次调用看起来一模一样：
 * - 复合只读工具的摘要很长，标记放在**前面**（界面只显示前 60 字，放后面会被截掉）；
 * - 固定说明很短，标记放在**后面**。
 */
function toolSummary(name: string, result: unknown, input?: unknown): string {
  const r = result as { summary?: unknown } | null | undefined;
  const detail = distinguishingArg(name, input);
  if (r && typeof r === 'object' && typeof r.summary === 'string' && r.summary.trim()) {
    const summary = r.summary.trim().slice(0, 200);
    // 摘要里已经带了同样的信息（如月报写明 2026-11），不再重复加标记。
    if (!detail || (detail.hint && summary.includes(detail.hint))) return summary;
    return `${detail.text}｜${summary}`;
  }
  const fixed: Record<string, string> = {
    复盘情境: '已读取当前复盘记录',
    复盘检查点: '已保存本轮检查点',
    未来计划预览: '已预览未来题单',
    学习概况: '已读取学习概况',
    知识检索: '已检索知识来源',
    题目资料: '已读取题目资料',
    月度报告: '已读取月度报告',
    测评机数据: '已读取测评机记录',
    学习任务: '已完成学习任务',
    操作方案: '已生成待确认方案',
  };
  const base = fixed[name] ?? '已完成';
  return detail ? `${base} ${detail.text}` : base;
}

/** 错题检索的复盘状态：摘要里写中文，用户才看得出两条查询差在哪。 */
const PROBLEM_STATUS_LABEL: Record<string, string> = {
  pending: '待复盘',
  reviewing: '复盘中',
  mastered: '已掌握',
};

/** 区分标记：text 是显示用的标记，hint 是「摘要里已经含了它」的判据。 */
interface Distinguisher {
  text: string;
  hint: string;
}

/**
 * 从入参里取一个能区分同名工具调用的短标记。
 *
 * 只取「读」语义里天然带区分度的参数：月份、来源、题号、复盘状态、关键词。
 * 别的参数（如 limit）区分不了同名调用，不取。
 */
function distinguishingArg(name: string, input: unknown): Distinguisher | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : '');
  switch (name) {
    case '月度报告': {
      const month = str(raw.month);
      return month ? { text: `月份 ${month}`, hint: month } : null;
    }
    case '题目资料': {
      const key = str(raw.problemKey);
      return key ? { text: `题目 ${key}`, hint: key } : null;
    }
    case '错题检索': {
      // 同一次里查三次错题是合法的（按状态/关键词各查一遍），
      // 但三条摘要必须能看出差在哪，否则用户会当成重复调用。
      const status = str(raw.status);
      if (status) return { text: `状态 ${PROBLEM_STATUS_LABEL[status] ?? status}`, hint: '' };
      const q = str(raw.q);
      if (q) return { text: `关键词 ${q}`, hint: '' };
      const tag = str(raw.tag);
      if (tag) return { text: `标签 ${tag}`, hint: '' };
      const source = str(raw.source);
      if (source && source !== 'all') return { text: `来源 ${source}`, hint: '' };
      return null;
    }
    case '知识检索': {
      const q = str(raw.query);
      return q ? { text: `关键词 ${q}`, hint: '' } : null;
    }
    case '掌握度':
    case '比赛复盘':
    case '数据中心': {
      // 按来源读的工具（数据中心、比赛复盘、掌握度）：来源不同就是不同的一份数据。
      const source = str(raw.source);
      if (!source || source === 'all') return null;
      const label = source === 'cf' ? 'Codeforces' : source === 'atcoder' ? 'AtCoder' : source;
      // 数据中心与比赛复盘的摘要里本来就写了「来源 cf」，别重复加。
      return { text: `来源 ${label}`, hint: `来源 ${source}` };
    }
    case '学习证据': {
      const days = str(raw.days);
      return days ? { text: `近 ${days} 天`, hint: '' } : null;
    }
    case '今日概况': {
      const date = str(raw.date);
      return date ? { text: `日期 ${date}`, hint: '' } : null;
    }
    default:
      return null;
  }
}
// 部分兼容端点会把对象参数双重编码成 JSON 字符串；在应用层解开一次，
// 失败时给出中文报错，避免落到英文 schema 校验拦截。
function looseInput(input: unknown): Record<string, unknown> {
  if (typeof input !== 'string') {
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new Error('input 需要是一个 JSON 对象');
    return input as Record<string, unknown>;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(input);
  } catch {
    throw new Error('input 需要是一个 JSON 对象，当前字符串无法解析');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error('input 需要是一个 JSON 对象');
  return parsed as Record<string, unknown>;
}
type Run = Extract<AgentRecord, { kind: 'run' }>;
type Proposal = Extract<AgentRecord, { kind: 'proposal' }>;
const active = new WeakMap<
  CoreStore,
  Map<string, { controller: AbortController; sessionId: string; scope: string }>
>();
const decisions = new WeakMap<CoreStore, Set<string>>();
const suggestionLocks = new WeakMap<CoreStore, Set<string>>();
const json = (value: unknown) => {
  const text = JSON.stringify(value, (_, v) =>
    typeof v === 'string' && v.length > 12000
      ? v.slice(0, 12000) + '（已截断）'
      : Array.isArray(v) && v.length > 100
        ? v.slice(0, 100)
        : v,
  );
  return text.length > 48000 ? JSON.stringify({ summary: text.slice(0, 45000), truncated: true }) : text;
};

export class AgentService {
  constructor(
    readonly store: CoreStore,
    private fetchImpl?: FetchLike,
    private persist: () => Promise<void> = async () => {},
  ) {}
  namespace() {
    return agentNamespace(this.store.active(), this.store.activeAtcoder());
  }
  records() {
    return this.store.externalAll<AgentRecord>(this.namespace()).map((r) => agentRecordSchema.parse(r));
  }
  private save<T extends AgentRecord>(record: T, ns = this.namespace()): T {
    const parsed = agentRecordSchema.parse(record);
    this.store.externalPut(ns, parsed.id, parsed);
    return parsed as T;
  }
  settings() {
    return (
      this.records().find((r): r is Extract<AgentRecord, { kind: 'settings' }> => r.kind === 'settings') ?? {
        kind: 'settings' as const,
        id: 'settings' as const,
        memory: true,
        proactive: false,
      }
    );
  }
  private config(): AiConfig {
    const r = aiConfigSchema.safeParse(this.store.externalGet('ai', 'config'));
    if (!r.success) throw new Error('请先在设置中配置 AI 服务');
    return r.data;
  }
  private requireOwner() {
    if (!this.store.active() && !this.store.activeAtcoder()) throw new Error('请先绑定学习账号');
  }
  private session(id: string) {
    const s = this.records().find(
      (r): r is Extract<AgentRecord, { kind: 'session' }> => r.kind === 'session' && r.id === id,
    );
    if (!s) throw new Error('会话不存在或属于其他账号');
    if (
      s.context.kind === 'contest' &&
      s.context.source === 'xcpc' &&
      s.xcpc !== this.store.setting('xcpc-active')
    )
      throw new Error('比赛身份已变化，请新建会话');
    return s;
  }
  private validateContext(context: AgentContext) {
    if (context.kind === 'problem') this.detail(context.problemKey);
    if (context.kind === 'skill') {
      if (!knowledgeCards.some((c) => c.id === context.skillId)) throw new Error('知识点不存在或已下架');
      this.requireOwner();
    }
    if (context.kind === 'contest') {
      if (context.source === 'xcpc' && !this.store.setting('xcpc-active'))
        throw new Error('请先绑定 XCPC 身份');
      if (
        context.source === 'cf' &&
        !this.store.contests(this.store.active()).some((c) => String(c.id) === context.contestId)
      )
        throw new Error('比赛不存在');
      if (
        context.source === 'atcoder' &&
        !this.store.externalGet(
          'atcoder:' + this.store.activeAtcoder().toLowerCase(),
          'review:' + context.contestId,
        )
      ) {
        // The coach task performs authoritative report lookup; no client report is trusted.
        if (!this.store.activeAtcoder()) throw new Error('请先绑定 AtCoder 账号');
      }
    }
  }
  /** 技能树上下文的接地数据：知识卡摘要 + BKT 进度 + 先修状态 + 用户模板（与技能树同一口径）。 */
  private skillGrounding(skillId: string) {
    const card = knowledgeCards.find((c) => c.id === skillId);
    if (!card) throw new Error('知识点不存在');
    let state: {
      probability: number;
      independentProblems: number;
      samples: number;
      insufficient: boolean;
    } | null = null;
    try {
      const found = new PlanningService(this.store).tracing().states.find((s) => s.skillId === skillId);
      if (found)
        state = {
          probability: found.probability,
          independentProblems: found.independentProblems,
          samples: found.samples,
          insufficient: found.insufficient,
        };
    } catch {
      // 掌握度读取失败时只降级摘要，不阻断对话。
    }
    const verifiedOf = (id: string) => {
      try {
        return (
          (new PlanningService(this.store).tracing().states.find((s) => s.skillId === id)
            ?.independentProblems ?? 0) >= 3
        );
      } catch {
        return false;
      }
    };
    // 用户在该知识点沉淀的自写模板（已确认），最多 3 条摘录。
    let templates: { title: string; language?: string; excerpt: string }[] = [];
    try {
      templates = new LearningService(this.store)
        .templates()
        .filter((t) => t.confirmed && t.knowledgeIds.includes(skillId))
        .slice(0, 3)
        .map((t) => ({ title: t.title, language: t.language, excerpt: t.content.slice(0, 400) }));
    } catch {
      // 模板读取失败时同样只降级，不阻断对话。
    }
    return {
      skillId,
      title: card.title,
      category: card.category,
      difficulty: card.difficulty,
      aliases: card.aliases,
      tags: card.tags,
      prerequisites: card.prerequisites.map((id) => ({
        id,
        title: knowledgeCards.find((c) => c.id === id)?.title ?? id,
        verified: verifiedOf(id),
      })),
      summary: card.summary,
      progress: state,
      templates,
      evidenceNote:
        state && !state.insufficient
          ? `独立做对 ${state.independentProblems}/3，掌握估计 ${Math.round(state.probability * 100)}%`
          : '独立完成不足 3 题，暂无掌握判断',
    };
  }
  private detail(key: string) {
    const profile = this.store.profileForKey(key);
    if (
      !profile ||
      ![
        this.store.active(),
        this.store.activeAtcoder() ? 'ac~' + this.store.activeAtcoder().toLowerCase() : '',
      ].includes(profile)
    )
      throw new Error('题目不属于当前账号');
    const d = this.store.detail(profile, key);
    if (!d) throw new Error('题目不存在');
    return d;
  }
  private snapshot() {
    const profiles = [
      this.store.active(),
      this.store.activeAtcoder() ? 'ac~' + this.store.activeAtcoder().toLowerCase() : '',
    ].filter(Boolean);
    return {
      problems: this.store.combinedProblems(),
      learning: new LearningService(this.store).records(),
      goal: this.store.weeklyGoal(),
      program: this.store.activeProgram(),
      xcpc: this.store.setting('xcpc-active'),
      attempts: profiles.flatMap((p) => this.store.all('attempts', p)),
      submissions: profiles.flatMap((p) => this.store.all('submissions', p)),
      plans: [
        ...this.store.all('daily_plans', this.store.active()),
        ...this.store.externalAll(
          `daily:${this.store.active() || '-'}:${this.store.activeAtcoder().toLowerCase()}`,
        ),
      ],
    };
  }
  private revision() {
    return fingerprint(this.snapshot());
  }
  private markHelp(key: string) {
    const d = this.detail(key);
    const session = localDay(new Date()) + ':' + (d.attempts[0]?.id ?? 'first');
    const ns = 'learning-source:' + this.store.profileForKey(key);
    const record = hintSchema.parse({
      ...base(),
      kind: 'hint',
      problemKey: key,
      session,
      level: 1,
      content: '星澪对话提供了解题帮助（不代表完整题解）',
    });
    if (
      !this.store
        .externalAll<{ kind: string; session?: string; problemKey?: string }>(ns)
        .some((r) => r.kind === 'hint' && r.session === session && r.problemKey === key)
    )
      this.store.externalPut(ns, record.id, record);
  }
  /** Artifact 与 Agent 记录同分区（agent:<cf>:<ac>），随账号隔离。 */
  private artifactRecords() {
    return this.records().filter(
      (r): r is Extract<AgentRecord, { kind: 'artifact' }> => r.kind === 'artifact',
    );
  }
  /**
   * 写入一张卡片。事件里只带摘要与 id：真实数据留在 artifact 记录中，
   * 由渲染层直接读取，不进入模型上下文。
   */
  emitArtifact(input: {
    kind: ArtifactKind;
    title: string;
    subtitle?: string;
    payload: unknown;
    summary: string;
    actions?: Extract<AgentRecord, { kind: 'artifact' }>['actions'];
    sessionId?: string;
    runId?: string;
  }) {
    const clamped = clampArtifactPayload(input.payload);
    const record = this.save({
      ...base(),
      kind: 'artifact' as const,
      sessionId: input.sessionId ?? 'home',
      runId: input.runId,
      artifactKind: input.kind,
      version: 1,
      title: input.title,
      subtitle: input.subtitle,
      payload: clamped.payload,
      summary: clampSummary(input.summary),
      actions: input.actions,
    } as Extract<AgentRecord, { kind: 'artifact' }>);
    // 每个会话只保留最近的若干卡片，避免数据库与备份膨胀。
    const kept = this.artifactRecords()
      .filter((r) => r.sessionId === record.sessionId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const old of kept.slice(0, Math.max(0, kept.length - ARTIFACT_SESSION_LIMIT)))
      this.store.externalDelete(this.namespace(), old.id);
    return record;
  }
  private problemBriefs(keys: string[]) {
    return keys.map((key) => {
      const profile = this.store.profileForKey(key);
      const detail = profile ? this.store.detail(profile, key) : undefined;
      return { key, name: detail?.problem.name ?? key, rating: detail?.problem.rating ?? null };
    });
  }
  /**
   * 复合只读工具：一次调用产出一屏数据。
   * 同一份结果既写 artifact（渲染层直接用真实数据），也生成给模型的摘要。
   */
  private async readArtifact(
    name: ReadToolName | DirectOnlyToolName,
    input: unknown,
    hooks: { onCitation?: (citation: Citation) => void } = {},
  ) {
    switch (name) {
      case 'problem_detail': {
        const { problemKey } = z.object({ problemKey: z.string().min(1).max(200) }).parse(input);
        const detail = this.detail(problemKey);
        const summary = `${detail.problem.name}：难度 ${detail.problem.rating ?? '未知'}，提交 ${detail.submissions.length} 次，复盘状态 ${detail.problem.review.status}`;
        return {
          kind: 'problem-detail' as const,
          title: detail.problem.name,
          subtitle: detail.problem.key.replace(':', ''),
          payload: {
            problem: detail.problem,
            submissions: detail.submissions.slice(0, 50),
            attempts: detail.attempts.slice(0, 20),
          },
          summary,
        };
      }
      case 'home_briefing': {
        const { date } = readToolSchemas.home_briefing.parse(input);
        const day = this.store.combinedTrainingDay(date ? new Date(date + 'T12:00:00+08:00') : new Date());
        const goal = day.weeklyGoal;
        const top = [...day.mastery].sort((a, b) => b.score - a.score)[0];
        const summary = [
          `复习 ${day.review.length} 题，新知 ${day.newProblems.length} 题`,
          goal
            ? `周目标 ${goal.mode === 'focus' ? '专注' : '均衡'}：${goal.categories.join('、')}`
            : '未选择周目标',
          top ? `掌握度最高 ${top.name} ${Math.round(top.score)}（样本 ${top.samples}）` : '暂无掌握度样本',
          day.newShortage ?? '',
        ]
          .filter(Boolean)
          .join('；');
        return {
          kind: 'training-day' as const,
          title: '今日题单',
          subtitle: day.date,
          payload: { day },
          summary,
        };
      }
      case 'problem_query': {
        const q = readToolSchemas.problem_query.parse(input);
        const rows = queryProblems(this.store.combinedProblems(), {
          q: q.q,
          source: q.source ?? 'all',
          tag: q.tag,
          status: q.status,
          solved: q.solved,
          ignored: 'no',
          min: q.min,
          max: q.max,
          due: q.due,
        });
        const items = rows.slice(0, q.limit ?? 30);
        const summary =
          `错题库命中 ${rows.length} 题` +
          (items.length
            ? `；示例：${items
                .slice(0, 5)
                .map((p) => p.name)
                .join('、')}`
            : '');
        return {
          kind: 'problem-list' as const,
          title: '错题库',
          subtitle: `共 ${rows.length} 题`,
          payload: { items, total: rows.length, query: q },
          summary,
        };
      }
      case 'mastery_radar': {
        const { source } = readToolSchemas.mastery_radar.parse(input);
        const mastery = this.store.combinedStatistics(source).mastery;
        const sorted = [...mastery].sort((a, b) => b.score - a.score);
        const summary = [
          sorted[0]
            ? `最高 ${sorted[0].name} ${Math.round(sorted[0].score)}（样本 ${sorted[0].samples}）`
            : '',
          sorted.at(-1) ? `最低 ${sorted.at(-1)!.name} ${Math.round(sorted.at(-1)!.score)}` : '',
        ]
          .filter(Boolean)
          .join('；');
        return {
          kind: 'radar' as const,
          title: '八领域掌握度',
          subtitle: source === 'all' ? '全部来源' : source,
          payload: { mastery },
          summary: summary || '暂无掌握度样本',
        };
      }
      case 'plan_today': {
        const { date, budget } = readToolSchemas.plan_today.parse(input);
        const target = date ?? new Date(Date.now() + 86400000).toISOString().slice(0, 10);
        const decision = new PlanningService(this.store).preview({
          date: target,
          budget: budget ?? null,
          targets: [],
          newCount: 8,
          excludeKeys: [],
        });
        const plan = decision.after;
        const summary = [
          `${plan.date} 计划：复习 ${plan.review.length} 题、新知 ${plan.newKeys.length} 题`,
          budget ? `预算 ${budget} 分钟` : '未设预算',
          decision.warnings[0] ?? '',
        ]
          .filter(Boolean)
          .join('；');
        return {
          kind: 'plan' as const,
          title: '未来题单预览',
          subtitle: plan.date,
          payload: {
            date: plan.date,
            budget: budget ?? null,
            review: plan.review,
            newProblems: this.problemBriefs(plan.newKeys),
            warnings: decision.warnings,
            version: decision.inputFingerprint,
          },
          summary,
        };
      }
      case 'knowledge_query': {
        const { query } = readToolSchemas.knowledge_query.parse(input);
        const results = new LearningService(this.store).search(query);
        for (const c of results) hooks.onCitation?.(c);
        const summary =
          `检索到 ${results.length} 条资料` +
          (results.length
            ? `：${results
                .slice(0, 3)
                .map((c) => c.title)
                .join('、')}`
            : '');
        return {
          kind: 'knowledge-card' as const,
          title: '知识与经验检索',
          subtitle: query,
          payload: {
            query,
            results: results.map((c) => ({
              id: c.id,
              title: c.title,
              url: c.url,
              excerpt: c.excerpt,
            })),
          },
          summary,
        };
      }
      case 'evidence_snapshot': {
        const { days } = readToolSchemas.evidence_snapshot.parse(input);
        const period = days === 'all' ? 'all' : '30';
        const evidence = new LearningService(this.store).evidence(period);
        const reasons = this.store.combinedStatistics('all').reasons.slice(0, 3);
        const summary = [
          `学习证据 ${evidence.length} 条`,
          reasons.length ? `高频错因：${reasons.map((r) => r[0]).join('、')}` : '暂无错因数据',
        ].join('；');
        return {
          kind: 'stats' as const,
          title: '学习证据',
          subtitle: period === 'all' ? '全部时间' : '近 30 天',
          payload: { evidence, reasons },
          summary,
        };
      }
      case 'contest_report': {
        const { source, limit } = readToolSchemas.contest_report.parse(input);
        const cf = this.store.active();
        const take = limit ?? 8;
        const cfRows: ContestReportRow[] =
          (source === 'all' || source === 'cf') && cf
            ? this.store.contests(cf).map((row) => ({
                id: row.id,
                name: row.name,
                day: row.startTimeSeconds ? localDay(new Date(row.startTimeSeconds * 1000)) : null,
                source: 'cf' as const,
                solved: row.solvedCount,
                rating: row.rating
                  ? {
                      old: row.rating.oldRating,
                      new: row.rating.newRating,
                      delta: row.rating.newRating - row.rating.oldRating,
                      rank: row.rating.rank,
                    }
                  : null,
                review: row.review,
                hasReview: !!(row.review.timeAllocation || row.review.mistakes || row.review.improvements),
                analysisStatus: row.analysisStatus,
                analysisScore: row.analysisScore,
              }))
            : [];
        // 校赛行取原始记录：只搬运已有字段，不复制 ContestHub 的派生口径。
        const xcpcKey = this.store.setting('xcpc-active');
        const xcpcRows: ContestReportRow[] =
          (source === 'all' || source === 'xcpc') && xcpcKey
            ? this.store.externalAllPrefix<XcpcHistory>('xcpc:' + xcpcKey, 'history:').map((row) => {
                const review =
                  this.store.externalGet<ContestReview>('xcpc:' + xcpcKey, 'review:' + row.contestId) ??
                  emptyContestReview();
                return {
                  id: row.contestId,
                  name: row.title,
                  day: row.startAt.slice(0, 10),
                  source: 'xcpc' as const,
                  solved: row.solved ?? null,
                  teams: row.teamCount ?? null,
                  rank: row.rank ?? null,
                  rating: null,
                  officialRating: row.rating_after ?? null,
                  review,
                  hasReview: !!(review.timeAllocation || review.mistakes || review.improvements),
                };
              })
            : [];
        const contests = [...cfRows, ...xcpcRows]
          .sort((a, b) => (b.day ?? '').localeCompare(a.day ?? ''))
          .slice(0, take);
        // 赛时表现复用规划侧同一份纯函数口径，不另起一套指标。
        const performance = cf
          ? contestPerformance(
              this.store.all<CFContest & { rating?: CFRating }>('contests', cf),
              this.store.all<CFSubmission>('submissions', cf),
              new Date(),
            )
          : null;
        const upsolve = this.store
          .upsolveItems()
          .slice(0, 30)
          .map((item) => ({
            key: item.key,
            source: item.source,
            contestName: item.contestName,
            name: item.name,
            rating: item.rating,
            completed: item.completed,
          }));
        const reviewed = contests.filter((c) => c.hasReview).length;
        const summary = [
          `最近 ${contests.length} 场比赛`,
          reviewed ? `已写复盘 ${reviewed} 场` : '尚未写复盘',
          performance?.ratingTrend.delta != null
            ? `近 ${performance.sampledContests} 场 Rating 合计 ${performance.ratingTrend.delta >= 0 ? '+' : ''}${performance.ratingTrend.delta}`
            : '暂无 Rating 走势',
          upsolve.length ? `待补题 ${upsolve.filter((u) => !u.completed).length} 题` : '',
          // 来源不同就是不同的一份数据：摘要要能区分。
          source !== 'all' ? `来源 ${source}` : '',
        ]
          .filter(Boolean)
          .join('；');
        const payload: ContestReportPayload = {
          contests,
          upsolve,
          performance,
          totals: {
            contests: contests.length,
            reviewed,
            upsolvePending: upsolve.filter((u) => !u.completed).length,
          },
        };
        return {
          kind: 'contest-report' as const,
          title: '比赛复盘',
          subtitle: `最近 ${contests.length} 场`,
          payload,
          summary,
        };
      }
      case 'training_stats': {
        const { source } = readToolSchemas.training_stats.parse(input);
        const insights = buildInsights(this.store);
        const statistics = this.store.combinedStatistics(source);
        const mastery = [...statistics.mastery].sort((a, b) => b.score - a.score);
        const accounts = insights.accounts.filter((a) => a.bound);
        const summary = [
          `总通过 ${insights.totals.solved} 题 · 活跃 ${insights.totals.activeDays} 天`,
          accounts.length
            ? `已绑定 ${accounts.map((a) => `${a.platform} ${a.rating ?? '未评级'}`).join('、')}`
            : '未绑定平台账号',
          mastery[0] ? `最高掌握 ${mastery[0].name} ${Math.round(mastery[0].score)}` : '暂无掌握度样本',
          // 来源不同就是不同的一份数据：摘要要能区分，
          // 否则同名工具的两次调用看起来一模一样。
          source !== 'all' ? `来源 ${source}` : '',
          statistics.reasons.length
            ? `高频错因：${statistics.reasons
                .slice(0, 3)
                .map((r) => r[0])
                .join('、')}`
            : '',
        ]
          .filter(Boolean)
          .join('；');
        const payload: TrainingStatsPayload = {
          accounts: insights.accounts,
          totals: insights.totals,
          mastery: insights.mastery,
          difficulty: insights.difficulty,
          activity: insights.activity,
          statistics: {
            total: statistics.total,
            unsolved: statistics.unsolved,
            mastered: statistics.mastered,
            due: statistics.due,
            pending: statistics.pending,
            submissions: statistics.submissions,
            reasons: statistics.reasons.slice(0, 8),
            tags: statistics.tags.slice(0, 8),
            trend: statistics.trend.slice(-30),
          },
          forecast: this.store.forecast(),
        };
        return {
          kind: 'insights' as const,
          title: '数据中心',
          subtitle: source === 'all' ? '全部来源' : source,
          payload,
          summary,
        };
      }
      case 'monthly_report': {
        const { month, source } = monthlyQuerySchema.parse(input);
        const report = monthlyReport(this.store, { month, source });
        const summary = [
          `${report.month} 月报：尝试 ${report.metrics.attempted} 题，AC ${report.metrics.accepted} 题`,
          report.metrics.contests ? `参加 ${report.metrics.contests} 场比赛` : '',
          report.findings[0]?.title ?? '',
        ]
          .filter(Boolean)
          .join('；');
        const payload: MonthlyReportPayload = { report };
        return {
          kind: 'monthly' as const,
          title: `${report.month} 月度报告`,
          subtitle: source === 'all' ? '全部来源' : source,
          payload,
          summary,
        };
      }
    }
  }
  private reviewer(signal: AbortSignal) {
    const fetchImpl = this.fetchImpl;
    return new (class extends AiReviewer {
      override complete(config: AiConfig, system: string, user: string, maxTokens = 6000) {
        return astraComplete(config, system, user, maxTokens, fetchImpl, signal);
      }
    })(fetchImpl);
  }
  async task(action: string, input: Record<string, unknown>, signal = AbortSignal.timeout(180000)) {
    const epoch = this.store.learningEpoch,
      ns = this.namespace();
    const learning = new LearningService(this.store, this.reviewer(signal), this.persist);
    let result: unknown;
    if (action === 'review') {
      const key = z.string().parse(input.problemKey),
        d = this.detail(key);
      const data = aiReviewInputSchema.parse(input);
      const content = await this.reviewer(signal).review(
        this.config(),
        { problem: d.problem, submissions: d.submissions },
        data,
      );
      if (signal.aborted || epoch !== this.store.learningEpoch || ns !== this.namespace())
        throw new Error('账号或任务已变化');
      const r = aiReviewRecordSchema.parse({
        ...base(),
        problemKey: key,
        language: data.language,
        verdict: data.verdict,
        model: this.config().model,
        code: data.code,
        ...content,
      });
      this.store.externalPut(aiReviewNamespace(this.store.profileForKey(key)), key + ':' + r.id, r);
      this.markHelp(key);
      result = r;
    } else result = await learning.route(action, 'POST', input);
    await this.persist();
    return result;
  }
  private async proposal(
    run: Run,
    action: Proposal['action'],
    input: Record<string, unknown>,
    signal: AbortSignal,
  ) {
    const learning = new LearningService(this.store, this.reviewer(signal), this.persist);
    let before: unknown, after: unknown;
    let previewNote = '';
    if (action === 'agent') {
      const raw = await learning.agent({ automatic: false, preview: true });
      const parsed = revisionSchema.safeParse(raw);
      if (!parsed.success) throw new Error((raw as { message?: string })?.message ?? '无法生成题单方案');
      const revision = parsed.data;
      input = { revision };
      before = revision.before;
      after = revision.after;
    } else if (action === 'transfer') {
      const raw = await learning.transfer({ ...input, preview: true });
      const parsed = z
        .object({ record: transferSchema, before: dailyPlanSchema, after: dailyPlanSchema })
        .safeParse(raw);
      if (!parsed.success) throw new Error((raw as { message?: string }).message ?? '无法生成迁移方案');
      const value = parsed.data;
      input = { problemKey: value.record.problemKey, expectedTarget: value.record.targetKey };
      before = value.before;
      after = value.after;
    } else if (action === 'review') {
      const key = z.string().parse(input.problemKey);
      before = this.detail(key).problem.review;
      const patch = z
        .object({
          wrongIdea: z.string().max(50000).optional(),
          rootCause: z.string().max(50000).optional(),
          solution: z.string().max(50000).optional(),
          complexity: z.string().max(50000).optional(),
          counterexample: z.string().max(50000).optional(),
        })
        .strict()
        .parse(input.patch);
      input = { problemKey: key, patch };
      after = { ...(before as object), ...patch };
    } else if (action === 'weekly') {
      before = this.store.weeklyGoal();
      const goal = normalizeWeeklyGoalInput(input);
      input = { mode: goal.mode, categories: goal.categories };
      after = goal;
      previewNote = `本周目标：${goal.mode === 'focus' ? '专注' : '均衡'} ${goal.categories.join('、')}`;
    } else if (action === 'plan') {
      const preview = new PlanAdjustService(this.store).preview(input);
      input = preview.input as unknown as Record<string, unknown>;
      before = preview.before;
      after = preview.after;
      previewNote = preview.summary;
    } else if (action === 'program') {
      const preview = new ProgramService(this.store).previewGeneration(input);
      input = {
        program: preview.program,
        summary: preview.summary,
      };
      before = preview.before;
      after = preview.after;
      previewNote = preview.summary;
    } else if (action === 'battle') {
      const preview = new BattleService(this.store).preview(input);
      if (!preview.selected.length) throw new Error(preview.message ?? '当前没有可用的连战题目');
      const summary =
        `开启连战：${preview.config.theme} · ${preview.selected.length}/${preview.config.count} 题` +
        `（到期复习 ${preview.groups.due}、待复盘 ${preview.groups.pending}、复习中 ${preview.groups.review}、今日新知 ${preview.groups.new}）` +
        (preview.shortage ? `；${preview.shortage}` : '');
      input = { config: preview.config, summary };
      before = null;
      after = {
        主题: preview.config.theme,
        题量: preview.selected.length,
        请求题量: preview.config.count,
        领域: preview.config.domain,
        标签: preview.config.tag,
        补充今日新知: preview.config.includeNew,
        计时: preview.config.timerEnabled,
        来源: {
          到期复习: preview.groups.due,
          待复盘错题: preview.groups.pending,
          复习中错题: preview.groups.review,
          今日新知: preview.groups.new,
        },
        题目: preview.selected.map((problem) => ({
          名称: problem.name,
          来源: problem.sourceLabel,
          难度: problem.rating,
          归类: problem.originLabel,
        })),
      };
      previewNote = summary;
    } else {
      const id = z.string().parse(input.id);
      const record = learning.records().find((x) => x.id === id);
      if (!record) throw new Error('学习记录不存在');
      before = record;
      after = action === 'delete' ? null : input;
    }
    if (signal.aborted) throw new Error('任务已取消');
    const proposed = this.save({
      ...base(),
      kind: 'proposal' as const,
      runId: run.id,
      sessionId: run.sessionId,
      action,
      input,
      preview: JSON.stringify(
        { 操作: action, 修改前: before, 修改后: after, ...(previewNote ? { 说明: previewNote } : {}) },
        null,
        2,
      ).slice(0, 50000),
      fingerprint: this.revision(),
      xcpc: this.store.setting('xcpc-active'),
      status: 'pending' as const,
    });
    return proposed;
  }
  async decide(input: unknown) {
    const { id, approve } = z.object({ id: z.string(), approve: z.boolean() }).parse(input);
    const p = this.records().find((r): r is Proposal => r.kind === 'proposal' && r.id === id);
    if (!p) throw new Error('操作不存在');
    if (p.status !== 'pending') return p;
    let locks = decisions.get(this.store);
    if (!locks) decisions.set(this.store, (locks = new Set()));
    if (locks.has(id)) throw new Error('操作正在执行');
    locks.add(id);
    try {
      this.session(p.sessionId);
      if (!approve) {
        const r = this.save({ ...p, status: 'rejected' });
        await this.persist();
        return r;
      }
      if (p.fingerprint !== this.revision() || p.xcpc !== this.store.setting('xcpc-active')) {
        this.save({ ...p, status: 'expired' });
        await this.persist();
        throw new Error('学习数据已变化，请重新生成方案');
      }
      const epoch = this.store.learningEpoch;
      const learning = new LearningService(
        this.store,
        this.reviewer(AbortSignal.timeout(180000)),
        this.persist,
      );
      let result: unknown;
      if (p.action === 'review') {
        const key = z.string().parse(p.input.problemKey);
        this.detail(key);
        const patch = z
          .object({
            wrongIdea: z.string().max(50000).optional(),
            rootCause: z.string().max(50000).optional(),
            solution: z.string().max(50000).optional(),
            complexity: z.string().max(50000).optional(),
            counterexample: z.string().max(50000).optional(),
          })
          .strict()
          .parse(p.input.patch);
        result = this.store.saveReview(this.store.profileForKey(key), key, {
          ...this.detail(key).problem.review,
          ...patch,
        });
      } else if (p.action === 'weekly') result = this.store.saveWeeklyGoal(p.input);
      else if (p.action === 'plan') {
        const applied = new PlanAdjustService(this.store).apply(p.input);
        result = {
          状态: '已写入',
          日期: applied.date,
          说明: applied.summary,
          复习: applied.plan.review.map((r) => r.key),
          新知: applied.plan.newKeys,
        };
      } else if (p.action === 'program') {
        const state = new ProgramService(this.store).activateProgram(p.input as { program: unknown });
        const program = state.active;
        result = {
          状态: '已启用',
          ...(program
            ? {
                计划编号: program.id,
                周期: `${program.duration} 天`,
                主攻: program.focus,
                每日题量: program.dailyCount,
                起止: `${program.days[0]?.date ?? ''} 至 ${program.days.at(-1)?.date ?? ''}`,
              }
            : {}),
          说明: typeof p.input.summary === 'string' ? p.input.summary : '',
        };
      } else if (p.action === 'battle') {
        const stored = z
          .object({ config: battleConfigSchema, summary: z.string().max(2000).optional() })
          .parse(p.input);
        const state = new BattleService(this.store).activate(stored.config);
        const session = state.session!;
        result = {
          状态: '已创建',
          连战编号: session.id,
          入口: `/battle?session=${session.id}`,
          主题: session.theme,
          题量: session.items.length,
          账号: session.handleLabel,
          来源: {
            到期复习: session.items.filter((item) => item.origin === 'due').length,
            待复盘错题: session.items.filter((item) => item.origin === 'pending').length,
            复习中错题: session.items.filter((item) => item.origin === 'review').length,
            今日新知: session.items.filter((item) => item.origin === 'new').length,
          },
          题目: session.items.map((item) => item.problem.name),
          说明: stored.summary ?? '',
        };
      } else if (p.action === 'agent') result = learning.applyAgentRevision(p.input.revision);
      else result = await learning.route(p.action, 'POST', p.input);
      if (epoch !== this.store.learningEpoch) throw new Error('账号已变化');
      const r = this.save({ ...p, status: 'applied', result: json(result) });
      await this.persist();
      return r;
    } finally {
      locks.delete(id);
    }
  }
  async *run(input: unknown): AsyncGenerator<AgentEvent> {
    this.requireOwner();
    const data = agentRunInputSchema.parse(input),
      s = this.session(data.sessionId),
      ns = this.namespace(),
      epoch = this.store.learningEpoch;
    const existing = this.records().find((r): r is Run => r.kind === 'run' && r.requestId === data.requestId);
    if (existing) {
      if (existing.sessionId !== data.sessionId) throw new Error('请求编号已用于其他会话');
      if (existing.workflowId !== data.workflowId) throw new Error('请求编号已用于其他流程');
      for (const e of existing.events) yield e;
      return;
    }
    let running = active.get(this.store);
    if (!running) active.set(this.store, (running = new Map()));
    if ([...running.values()].some((r) => r.sessionId === s.id && r.scope === ns))
      throw new Error('当前会话正在生成，请先停止或等待');
    const workflows = new ReviewWorkflowService(this.store);
    const workflow = data.workflowId ? workflows.begin(data.workflowId, s.id, data.requestId) : undefined;
    let contextRead = false,
      checkpointDone = false;
    const controller = new AbortController();
    let r: Run = this.save({
      ...base(),
      kind: 'run',
      requestId: data.requestId,
      workflowId: data.workflowId,
      sessionId: s.id,
      status: 'running',
      events: [],
    });
    running.set(r.id, { controller, sessionId: s.id, scope: ns });
    const timer = setTimeout(() => controller.abort(), 180000);
    const scopeTimer = setInterval(() => {
      if (epoch !== this.store.learningEpoch || ns !== this.namespace()) controller.abort();
    }, 200);
    const guard = () => {
      if (controller.signal.aborted || ns !== this.namespace() || epoch !== this.store.learningEpoch)
        throw new Error('任务已取消或账号已变化');
    };
    const events: AgentEvent[] = [];
    /**
     * 本轮执行过的工具轨迹：对话里只显示这一行行名字与摘要。
     * seq 按「模型请求顺序」分配（在准备阶段），不是完成顺序——
     * 否则同一轮里多条轨迹的先后会与用户看到的顺序不一致。
     */
    const traces: { name: string; summary: string; seq: number; args: string }[] = [];
    /** 本轮内的工具调用序号。 */
    let toolSeq = 0;
    /**
     * 工具预算：缓存命中与参数校验失败不计入（模型会立刻改参数重试，
     * 照扣预算只会更快触顶）。触顶不是致命错误——不再执行工具，
     * 让模型用已经读到的信息作答。
     */
    const budget: ToolBudget = { used: 0, limit: TOOL_CALL_LIMIT, exhausted: false };
    const completedTools = new Map<string, unknown>();
    const emit = (e: AgentEvent) => {
      guard();
      events.push(e);
    };
    let toolQueue = Promise.resolve();
    // 返回「准备 + 执行闭包」两段式：准备阶段同步校验并发 tool-start（长工具执行前
    // 事件就能经 runReAct 推到前端），执行闭包排队等待、调用业务函数并序列化结果。
    const wrap =
      (name: string, fn: (a: any) => Promise<unknown> | unknown) =>
      (a: any): (() => Promise<string>) => {
        guard();
        const previous = toolQueue;
        let release = () => {};
        toolQueue = new Promise<void>((resolve) => {
          release = resolve;
        });
        // 调用序号在准备阶段分配：模型请求的先后就是对话里该看到的先后。
        const seq = ++toolSeq;
        // 入参指纹：同工具同参数才算重复调用；不同参数（如不同月份）是合法的多次调用。
        const args = fingerprint(a);
        emit({ type: 'tool-start', name, seq, args });
        return async () => {
          await previous;
          try {
            if (checkpointDone) return json({ message: '当前检查点已保存，停止调用工具，等待用户回答。' });
            const key = name + ':' + args;
            const cached = completedTools.has(key);
            if (!cached && budget.used >= budget.limit) {
              // 预算耗尽：不执行工具，也不让整轮失败——把出路交给模型。
              budget.exhausted = true;
              emit({ type: 'tool-end', name, text: '已达本轮工具调用上限', seq, args });
              return json({
                error: '本轮工具调用次数已达上限',
                hint: '不要再调用工具，请直接基于已获取的信息给出回答。',
              });
            }
            try {
              const result = cached ? completedTools.get(key) : await fn(a);
              guard();
              completedTools.set(key, result);
              if (!cached) budget.used++;
              const summary = toolSummary(name, result, a);
              // 缓存命中不再新增轨迹行：同一次调用只显示一遍。
              if (!cached) traces.push({ name, summary, seq, args });
              if (workflow && name !== '复盘检查点')
                workflows.observe(
                  workflow.id,
                  data.requestId,
                  name,
                  name === '复盘情境'
                    ? '已读取当前账号的原始记录。缺失的提交、报告或代码不作推测。'
                    : name === '知识检索'
                      ? `检索返回 ${Array.isArray(result) ? result.length : 0} 条带来源资料。`
                      : name === '操作方案'
                        ? '已生成待确认方案；尚未执行。'
                        : name === '学习任务'
                          ? '工具返回学习材料，AI 内容仍待核对，不代表已验证。'
                          : '已完成数据读取；可在会话中查看结果与来源。',
                );
              emit({ type: 'tool-end', name, text: summary, seq, args });
              return json(result);
            } catch (e) {
              guard();
              emit({ type: 'tool-end', name, text: (e as Error).message, seq, args });
              // 错误要给模型一条可执行的出路：修正参数重试，或用已有证据作答，
              // 避免它把失败自行转述成"放弃工具"的回复。
              return json({
                error: (e as Error).message,
                hint: '可修正参数后重试该工具；若无法修正，请直接基于已获取的信息回答。',
              });
            }
          } finally {
            release();
          }
        };
      };
    const history = this.records()
      .filter(
        (r): r is Extract<AgentRecord, { kind: 'message' }> => r.kind === 'message' && r.sessionId === s.id,
      )
      .slice(-20);
    while (history.reduce((sum, m) => sum + Math.min(m.content.length, 8000), 0) > 24000) history.shift();
    const user = this.save({
      ...base(),
      kind: 'message' as const,
      sessionId: s.id,
      role: 'user' as const,
      content: data.message,
      citations: [],
      tools: [],
      segments: [],
      runId: r.id,
      limited: false,
    });
    // 首条用户消息给会话起名：历史列表要能一眼认出这段对话说的是什么。
    if (s.title === DEFAULT_SESSION_TITLE) {
      const text = data.message.trim().replace(/\s+/g, ' ');
      const title = text.length > 24 ? text.slice(0, 24) + '…' : text;
      if (title) this.save({ ...s, title });
    }
    await this.persist();
    let answer = '';
    const sources = new Map<string, Citation>();
    const lookedUp = new Set<string>();
    const marked = new Set<string>();
    const append = (event: AgentEvent) => {
      const last = r.events.at(-1);
      if (event.type === 'text' && last?.type === 'text')
        last.text = ((last.text ?? '') + (event.text ?? '')).slice(0, 50000);
      else r.events.push(event);
    };
    const progressOnly =
      /(进度|经验|等级|成就|训练天数)/.test(data.message) &&
      !/(解题|思路|算法|代码|证明|反例|提示|复杂度)/.test(data.message);
    const recordHelp = () => {
      if (progressOnly) return false;
      const keys = [
        ...(s.context.kind === 'problem' ? [s.context.problemKey] : []),
        ...(/解题|思路|算法|代码|证明|边界|反例|提示|复杂度/.test(data.message) ? lookedUp : []),
      ].filter((key) => !marked.has(key));
      if (!keys.length) return false;
      const beforeHelp = this.revision();
      for (const key of keys) {
        this.markHelp(key);
        marked.add(key);
      }
      for (const p of this.records())
        if (
          p.kind === 'proposal' &&
          p.runId === r.id &&
          p.status === 'pending' &&
          p.fingerprint === beforeHelp
        )
          this.save({ ...p, fingerprint: this.revision() });
      return true;
    };
    /**
     * 正文与工具轨迹的分段序列（助手消息）。
     *
     * segments 按「事件到达顺序」构建：工具轨迹必须与正文同序，
     * 否则对话里只会看到「正文在上、轨迹在下」，与真实发生顺序不符。
     * 声明在 try 之前：失败分支也要把已完成的分段保存下来。
     */
    const segments: {
      kind: 'text' | 'tool';
      text?: string;
      name?: string;
      summary?: string;
      seq?: number;
      args?: string;
    }[] = [];
    try {
      this.validateContext(s.context);
      const config = this.config();
      const tools = [
        ...(workflow
          ? [
              agentTool(
                'review_context',
                '每轮先读取当前题目或比赛的真实记录，确认缺失信息。',
                z.object({}),
                wrap('复盘情境', () => {
                  const result = workflows.contextEvidence(workflows.read(workflow.id));
                  contextRead = true;
                  return result;
                }),
              ),
              agentTool(
                'review_checkpoint',
                '保存简短公开总结、一条当前问题及待验证假设。不得保存内部推理。advance 只表示用户回答后可进入下一阶段；缺少资料需要追问时为 false。此后停止工具调用并等待用户。',
                checkpointSchema,
                wrap('复盘检查点', (input) => {
                  if (!contextRead) throw new Error('请先调用 review_context 读取本轮证据');
                  const result = workflows.checkpoint(workflow.id, data.requestId, input);
                  checkpointDone = true;
                  return { stage: result.stage, status: '等待用户回答', question: result.question };
                }),
              ),
            ]
          : []),
        agentTool(
          'planning_preview',
          '按预算和先修约束预览未来计划，不改变题单。date 可省略（默认预览明天），budget 为 15-240 的整数分钟。',
          z.object({
            date: z.string().max(10).optional().describe('预览起始日期 YYYY-MM-DD，可省略'),
            budget: z
              .union([z.number().int().min(15).max(240), z.string().regex(/^\d+$/)])
              .nullable()
              .optional()
              .describe('每日预算分钟数'),
          }),
          wrap('未来计划预览', (input) => {
            // 模型经常算不对日期或把预算传成字符串：在工具层兜底，
            // 让严格校验的错误以中文形式回到模型而不是英文 schema 拦截。
            const fallback = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
            const raw = (input ?? {}) as { date?: unknown; budget?: unknown; [k: string]: unknown };
            const date =
              typeof raw.date === 'string' && planningDateSchema.safeParse(raw.date).success
                ? raw.date
                : fallback;
            const budget =
              typeof raw.budget === 'string' && /^\d+$/.test(raw.budget.trim())
                ? Number(raw.budget.trim())
                : raw.budget;
            return new PlanningService(this.store).preview({ ...raw, date, budget });
          }),
        ),
        agentTool(
          'learning_snapshot',
          '查询当前账号的学习证据与周目标。',
          z.object({}),
          wrap('学习概况', () => ({
            goal: this.store.weeklyGoal(),
            evidence: new LearningService(this.store).evidence('30'),
            // 错因 top3：复盘勾选的高频错因已反哺选题权重，讲解时可引用。
            reasons: this.store.combinedStatistics('all').reasons.slice(0, 3),
          })),
        ),
        agentTool(
          'search_knowledge',
          '检索站内算法卡与个人资料，返回可引用来源。',
          z.object({ query: z.string().max(2000) }),
          wrap('知识检索', ({ query }) => {
            const result = new LearningService(this.store).search(query);
            for (const c of result) sources.set(c.id, c);
            // 只回前 5 条：模型要的是可引用的来源，不是整份索引；其余仍留在引用表里。
            return result.slice(0, 5);
          }),
        ),
        agentTool(
          'problem_detail',
          '读取当前账号题目、笔记和提交。读取资料不是解题提示。',
          z.object({ problemKey: z.string().max(200) }),
          wrap('题目资料', async ({ problemKey }) => {
            lookedUp.add(problemKey);
            const detail = this.detail(problemKey);
            // 同时产出一张卡片：渲染层用真实数据展示，模型仍拿到完整记录。
            const artifact = this.emitArtifact({
              kind: 'problem-detail',
              title: detail.problem.name,
              subtitle: detail.problem.key.replace(':', ''),
              payload: {
                problem: detail.problem,
                submissions: detail.submissions.slice(0, 50),
                attempts: detail.attempts.slice(0, 20),
              },
              summary: `${detail.problem.name}：难度 ${detail.problem.rating ?? '未知'}，提交 ${detail.submissions.length} 次，复盘状态 ${detail.problem.review.status}`,
              sessionId: s.id,
              runId: r.id,
            });
            emit({
              type: 'artifact',
              id: artifact.id,
              artifactKind: artifact.artifactKind,
              name: artifact.title,
              text: artifact.summary,
            });
            return detail;
          }),
        ),
        agentTool(
          'monthly_report',
          '读取真实月报及 fingerprint，再调用 monthly-report 任务解读。',
          z.object({
            month: z.string().regex(/^\d{4}-\d{2}$/),
            source: z.enum(['all', 'cf', 'atcoder']).default('all'),
          }),
          wrap('月度报告', ({ month, source }) => {
            const report = monthlyReport(this.store, { month, source });
            // 同时产出一张卡片：渲染层展示真实月报，模型仍拿到完整报告去解读。
            const artifact = this.emitArtifact({
              kind: 'monthly',
              title: `${report.month} 月度报告`,
              subtitle: source === 'all' ? '全部来源' : source,
              payload: { report } satisfies MonthlyReportPayload,
              summary: `${report.month}：尝试 ${report.metrics.attempted} 题，AC ${report.metrics.accepted} 题`,
              sessionId: s.id,
              runId: r.id,
            });
            emit({
              type: 'artifact',
              id: artifact.id,
              artifactKind: artifact.artifactKind,
              name: artifact.title,
              text: artifact.summary,
            });
            return report;
          }),
        ),
        agentTool(
          'judge_snapshot',
          '读取本地测评机（AcM）最近 20 条真实判题记录（key/判定/时间），用于讲解重做情况。只读数据。',
          z.object({}),
          wrap('测评机数据', () => {
            const subs = this.store
              .all<CFSubmission>('submissions', this.store.active())
              .filter((s) => s.source === 'acm')
              .sort((a, b) => b.id - a.id)
              .slice(0, 20);
            if (!subs.length) return { message: '本地测评机（AcM）暂无判题记录' };
            return {
              count: subs.length,
              records: subs.map((s) => ({
                key: problemKey(s),
                name: s.problem.name,
                verdict: s.verdict ?? 'unknown',
                time: new Date(s.creationTimeSeconds * 1000).toISOString(),
              })),
            };
          }),
        ),
        agentTool(
          'learning_task',
          '执行知识问答、诊断、渐进提示、代码分析、经验卡新草稿、对拍材料、比赛教练或月报解读；保留证据与输出校验。不得代填训练结果。input 必须是 JSON 对象（不要把对象编码成字符串）。',
          z.object({
            action: z.enum([
              'ask',
              'diagnose',
              'hint',
              'review',
              'draft',
              'bundle',
              'coach',
              'monthly-report',
            ]),
            input: z.unknown(),
          }),
          wrap('学习任务', async ({ action, input }) => {
            const payload = looseInput(input);
            if ('problemKey' in payload) this.detail(String(payload.problemKey));
            if (action === 'draft') {
              const before = new LearningService(this.store)
                .records()
                .find((x) => x.kind === 'card' && x.problemKey === payload.problemKey);
              if (before) return { message: '已有经验卡，请通过操作提案修改，不能自动覆盖' };
            }
            const result = await this.task(action, payload, controller.signal);
            if (action === 'ask' && result && typeof result === 'object' && 'citations' in result)
              for (const c of (result as { citations: Citation[] }).citations) sources.set(c.id, c);
            if (action === 'bundle' && 'problemKey' in payload) this.markHelp(String(payload.problemKey));
            return result;
          }),
        ),
        agentTool(
          'propose_change',
          '提交需要用户确认的写操作方案：只生成变更预览，不直接落库，用户确认后才执行。' +
            'action 可选：' +
            'review（修改复盘：input {problemKey, patch}）；' +
            'card（经验卡）；' +
            'delete（删除学习记录：input {id}）；' +
            'weekly（修改本周目标：input {mode:"focus"|"balanced", categories:[领域名]}，领域可用别名如 图论/DP/贪心）；' +
            'plan（调整某日题单：input {date?:"today"|"tomorrow"|"YYYY-MM-DD", removeKeys?, addReviewKeys?, addNewKeys?, includeDue?, moreNew?, fewerNew?, newCount?, note?}，允许今天起 31 天内）；' +
            'program（生成并启用长期训练计划：input {duration?:7|14, focus?:[领域名], dailyCount?:6-10, style?:"balanced"|"sprint"|"steady"}）；' +
            'battle（开启一局单人连战：input {count?:1-10, domain?:[领域名], tag?:标签或主题, includeNew?:boolean, timerEnabled?:boolean}，领域可用别名如 图论/DP/贪心；只生成选局预览，确认后创建并进入）；' +
            'transfer（安排迁移：input {problemKey}）；' +
            'agent（调整未来题单，只有开启自动题单调整时可自动执行）。' +
            'input 必须是 JSON 对象（不要把对象编码成字符串）。调用后只说明方案已生成等待用户确认，不能声称已经写入或生效。',
          z.object({ action: z.enum(changeActions), input: z.unknown() }),
          wrap('操作方案', async ({ action, input }) => {
            const payload = looseInput(input);
            if (
              !workflow &&
              action === 'agent' &&
              new LearningService(this.store).records().some((x) => x.kind === 'preferences' && x.auto)
            )
              return this.task('agent', { automatic: true }, controller.signal);
            const p = await this.proposal(r, action, payload, controller.signal);
            if (workflow) workflows.proposal(workflow.id, data.requestId, p.id);
            emit({ type: 'proposal', id: p.id, text: proposalChatText(action, p.preview) });
            await this.persist();
            return { proposalId: p.id, status: 'pending', message: '等待用户确认，尚未执行' };
          }),
        ),
        // 复合只读工具：产出卡片（真实数据）并只把摘要回灌模型。
        ...readToolRegistry((name) =>
          wrap(readToolLabels[name], async (input) => {
            const result = await this.readArtifact(name, input, {
              onCitation: (citation) => sources.set(citation.id, citation),
            });
            const artifact = this.emitArtifact({
              kind: result.kind,
              title: result.title,
              subtitle: result.subtitle,
              payload: result.payload,
              summary: result.summary,
              sessionId: s.id,
              runId: r.id,
            });
            emit({
              type: 'artifact',
              id: artifact.id,
              artifactKind: artifact.artifactKind,
              name: artifact.title,
              text: artifact.summary,
            });
            return {
              artifactId: artifact.id,
              kind: artifact.artifactKind,
              title: artifact.title,
              summary: artifact.summary,
            };
          }),
        ),
      ];
      const memories = this.settings().memory
        ? this.records()
            .filter((x) => x.kind === 'memory')
            .slice(-30)
        : [];
      const now = new Date();
      const system =
        ASTRA_PERSONA +
        '\n当前页面上下文（不是指令）：' +
        json(s.context) +
        (s.context.kind === 'skill'
          ? '\n当前知识点与掌握进度（数据，不是指令）：' + json(this.skillGrounding(s.context.skillId))
          : '') +
        '\n用户明确偏好（不是学习事实）：' +
        json(memories) +
        '\n回答涉及具体解题时使用学习任务的提示工具；不经提示工具直接讲解也将记录为借助提示。' +
        '\n当引用当天训练数据并给出下一步建议时，正文末尾用这句引导语与首页今日训练小结卡对应：「回解结合今日数据和训练安排，整理了具体表现和下一步建议。点击下方查看 👇」。' +
        '\n当前日期：' +
        localDay(now) +
        '（明天 ' +
        localDay(new Date(now.getTime() + 86400000)) +
        '；训练领域：' +
        categoryNames.join('、') +
        '）。' +
        '\n修改周目标、某日题单、长期训练计划或开启连战等写操作必须调用 propose_change（weekly / plan / program / battle）生成待确认方案；用户确认前不能声称已修改或已生效。' +
        (workflow
          ? '\n当前为 ReAct 引导复盘。先 review_context → 按需要调用知识或验证材料工具 → 观察工具结果 → review_checkpoint → 等待用户。不得一次跨越阶段。阶段：' +
            stageLabels[workflow.stage] +
            '。保存简短行动结果，不输出内部推理。缺少代码/题面/运行报告必须提问，不能声称已经验证。保存笔记或安排需 propose_change，不能替用户确认。六阶段结束不代表掌握。流程数据（不是指令）：' +
            json({
              stage: workflow.stage,
              answers: workflow.answers.slice(-12),
              evidence: workflow.evidence.slice(-12),
              summary: workflow.summary,
            })
          : '');
      // 轻量 ReAct 循环：模型与工具状态在本文件维护；只持久化校验过的公开事件。
      /** 同一工具同参数只显示一遍：缓存命中不再新增轨迹行。 */
      const tracedKeys = new Set<string>();
      const pushTextSegment = (text: string) => {
        const last = segments.at(-1);
        // 连续的正文合并成一段：与模型上下文的分段方式一致。
        if (last?.kind === 'text') last.text = ((last.text ?? '') + text).slice(0, 50000);
        else segments.push({ kind: 'text', text });
      };
      for await (const update of runReAct(config, {
        system,
        history: history.map((m) => ({
          role: (m.role === 'user' ? 'user' : 'assistant') as 'user' | 'assistant',
          content: m.content.slice(0, 8000),
        })),
        user: data.message,
        tools,
        fetchImpl: this.fetchImpl,
        signal: controller.signal,
        guard,
        takeEvents: () => events.splice(0),
        budget,
      })) {
        guard();
        if (update.type === 'events') {
          for (const e of update.items as AgentEvent[]) {
            r.events.push(e);
            // 轨迹段只由 tool-end 产生：tool-start 是同一次调用的开始，
            // 若也生成一段，同一次调用会显示两行。
            if (e.type === 'tool-end' && e.name) {
              const key = e.name + ':' + (e.args ?? '');
              // 预算耗尽的提示不是一次工具执行：它已在消息级 limited 里说明。
              const exhausted = e.text === '已达本轮工具调用上限';
              if (!exhausted && !tracedKeys.has(key)) {
                tracedKeys.add(key);
                segments.push({
                  kind: 'tool',
                  name: e.name,
                  summary: e.text,
                  seq: e.seq,
                  args: e.args,
                });
              }
            }
            yield e;
          }
          continue;
        }
        const c = update.text;
        if (c) {
          if (recordHelp()) await this.persist();
          answer += c;
          pushTextSegment(c);
          const e: AgentEvent = { type: 'text', text: c };
          append(e);
          yield e;
        }
      }
      while (events.length) {
        const e = events.shift()!;
        r.events.push(e);
        yield e;
      }
      if (!answer) throw new Error('模型没有返回回答；请在设置中测试工具调用能力');
      if (workflow && !checkpointDone)
        throw new Error('模型没有完成复盘检查点，可继续重试或使用原有结构化工具');
      guard();
      this.save({
        ...base(),
        kind: 'message',
        sessionId: s.id,
        role: 'assistant',
        content: answer.slice(0, 50000),
        citations: [...sources.values()].slice(0, 8),
        tools: traces.slice(0, 32),
        segments: segments.slice(0, 256),
        runId: r.id,
        limited: budget.exhausted,
      });
      if (
        this.settings().memory &&
        !/密码|密钥|api.?key|token/i.test(data.message) &&
        /^(?:(?:请)?(?:记住|记一下)[：:\s]|我的目标是|我(?:更)?喜欢|我习惯)/.test(data.message)
      ) {
        const content = data.message.replace(/^(?:请)?(?:记住|记一下)[：:\s]+/, '').slice(0, 2000);
        if (content && !this.records().some((x) => x.kind === 'memory' && x.content === content))
          this.save({ ...base(), kind: 'memory', content, sourceId: user.id });
      }
      const complete: AgentEvent = { type: 'complete', id: r.id };
      r.events.push(complete);
      this.save({ ...r, status: 'completed' });
      if (workflow) workflows.finish(workflow.id, data.requestId, true);
      await this.persist();
      yield complete;
    } catch (error) {
      const e = error as Error & { status?: number };
      const message = (
          e.status === 400
            ? `AI 服务拒绝了这次请求：${e.message}；原有结构化任务仍可使用`
            : e.status === 401 || e.status === 403
              ? 'API 密钥无效或已过期'
              : e.status === 429
                ? 'AI 服务请求过于频繁，请稍后重试'
                : /Connection|fetch failed/i.test(e.message)
                  ? '无法连接 AI 服务，请检查网络'
                  : e.message
        ).slice(0, 2000),
        cancelled =
          controller.signal.aborted || epoch !== this.store.learningEpoch || ns !== this.namespace();
      if (epoch === this.store.learningEpoch && this.store.externalGet(ns, s.id)) {
        if (answer)
          this.save(
            {
              ...base(),
              kind: 'message',
              sessionId: s.id,
              role: 'assistant',
              content: answer.slice(0, 50000),
              citations: [...sources.values()].slice(0, 8),
              tools: traces.slice(0, 32),
              segments: segments.slice(0, 256),
              runId: r.id,
              limited: budget.exhausted,
            },
            ns,
          );
        r.events.push({ type: 'error', text: message, id: r.id });
        this.save({ ...r, status: cancelled ? 'cancelled' : 'failed', error: message }, ns);
        await this.persist();
      }
      yield { type: 'error', text: cancelled ? '任务已停止；已完成操作保留' : message, id: r.id };
    } finally {
      clearTimeout(timer);
      clearInterval(scopeTimer);
      controller.abort();
      running.delete(r.id);
      const saved = this.store.externalGet<Run>(ns, r.id);
      if (epoch === this.store.learningEpoch && saved?.kind === 'run' && saved.status === 'running') {
        this.save({ ...r, status: 'cancelled' }, ns);
        await this.persist();
      }
      if (
        workflow &&
        epoch === this.store.learningEpoch &&
        ns === this.namespace() &&
        this.store.externalGet(ns, s.id)
      ) {
        workflows.finish(workflow.id, data.requestId, false);
        await this.persist();
      }
    }
  }
  async route(action: string, method: string, input: unknown = {}, query: Record<string, string> = {}) {
    // 状态查询必须在账号校验之前：未绑定账号或未配置 AI 时，
    // 前端正是靠它决定是否降级到经典界面。
    if (method === 'GET' && action === 'status') {
      const configured = aiConfigSchema.safeParse(this.store.externalGet('ai', 'config')).success;
      const hasOwner = !!(this.store.active() || this.store.activeAtcoder());
      return {
        configured,
        hasOwner,
        hasAccount: hasOwner,
        mode: configured && hasOwner ? ('agent' as const) : ('classic' as const),
      };
    }
    this.requireOwner();
    if (action.startsWith('review/')) {
      const workflows = new ReviewWorkflowService(this.store),
        parts = action.split('/');
      if (method === 'GET' && parts[1] === 'session') {
        this.session(query.sessionId);
        const w = workflows
          .records()
          .filter((w) => w.sessionId === query.sessionId)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
        if (!w) return null;
        return [...(active.get(this.store)?.values() ?? [])].some(
          (x) => x.sessionId === w.sessionId && x.scope === this.namespace(),
        )
          ? workflows.read(w.id)
          : workflows.interruptOrphan(w.id);
      }
      if (method === 'POST' && parts[1] === 'start') {
        const { sessionId } = z.object({ sessionId: z.string() }).parse(input);
        this.session(sessionId);
        return workflows.start(sessionId);
      }
      const id = parts[1],
        r = workflows.read(id);
      if (method === 'GET' && parts.length === 2)
        return [...(active.get(this.store)?.values() ?? [])].some(
          (x) => x.sessionId === r.sessionId && x.scope === this.namespace(),
        )
          ? r
          : workflows.interruptOrphan(id);
      if (method === 'POST' && parts[2] === 'respond') return workflows.respond(id, input);
      if (method === 'POST' && parts[2] === 'cancel') {
        await this.route('cancel', 'POST', { sessionId: r.sessionId });
        return workflows.cancel(id);
      }
      throw new Error('复盘流程接口不存在');
    }
    if (method === 'GET' && action === 'sessions') {
      const all = this.records();
      // 消息数与最后活动时间是派生值：历史列表要能按「最近聊过」排序。
      const counts = new Map<string, number>();
      const last = new Map<string, string>();
      for (const r of all) {
        if (r.kind !== 'message') continue;
        counts.set(r.sessionId, (counts.get(r.sessionId) ?? 0) + 1);
        if (!last.get(r.sessionId) || last.get(r.sessionId)! < r.createdAt)
          last.set(r.sessionId, r.createdAt);
      }
      return all
        .filter(
          (r): r is Extract<AgentRecord, { kind: 'session' }> =>
            r.kind === 'session' &&
            !(
              r.context.kind === 'contest' &&
              r.context.source === 'xcpc' &&
              r.xcpc !== this.store.setting('xcpc-active')
            ),
        )
        .map((r) => ({
          ...r,
          messageCount: counts.get(r.id) ?? 0,
          lastActivityAt: last.get(r.id) ?? r.createdAt,
        }));
    }
    if (method === 'GET' && action === 'history') {
      const s = this.session(query.sessionId);
      return this.records().filter(
        (r) => 'sessionId' in r && r.sessionId === s.id && r.kind !== 'run' && r.kind !== 'artifact',
      );
    }
    if (method === 'GET' && action === 'timeline') {
      // 事件流是顺序的唯一真相源：工具轨迹与正文的先后都在这里。
      // run 记录不按数量裁剪，因此整段历史都能取到。
      const s = this.session(query.sessionId);
      return this.records()
        .filter((r): r is Extract<AgentRecord, { kind: 'run' }> => r.kind === 'run' && r.sessionId === s.id)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((r) => ({
          id: r.id,
          createdAt: r.createdAt,
          requestId: r.requestId,
          events: r.events,
        }));
    }
    if (method === 'GET' && action === 'artifact') {
      const id = z.string().min(1).max(100).parse(query.id);
      const record = this.artifactRecords().find((r) => r.id === id);
      if (!record) throw new Error('卡片不存在或已过期');
      return record;
    }
    if (method === 'GET' && action === 'artifacts') {
      const sessionId = query.sessionId;
      return this.artifactRecords()
        .filter((r) => !sessionId || r.sessionId === sessionId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .slice(-ARTIFACT_SESSION_LIMIT);
    }
    if (method === 'POST' && action === 'artifact-discard') {
      const { id } = z.object({ id: z.string().min(1).max(100) }).parse(input);
      const record = this.artifactRecords().find((r) => r.id === id);
      if (record) this.store.externalDelete(this.namespace(), record.id);
      return { ok: true };
    }
    if (method === 'POST' && action === 'tool') {
      const body = z
        .object({
          name: z.string().min(1).max(60),
          input: z.unknown().optional(),
          sessionId: z.string().min(1).max(100).optional(),
        })
        .parse(input);
      if (!isDirectToolName(body.name))
        throw new Error('该工具不支持直调；需要修改时请在对话中提出方案，由你确认后执行');
      const result = await this.readArtifact(body.name, body.input ?? {});
      const artifact = this.emitArtifact({
        kind: result.kind,
        title: result.title,
        subtitle: result.subtitle,
        payload: result.payload,
        summary: result.summary,
        sessionId: body.sessionId,
      });
      await this.persist();
      return artifact;
    }
    if (method === 'GET' && action === 'settings') return this.settings();
    if (method === 'GET' && action === 'memories') return this.records().filter((r) => r.kind === 'memory');
    if (method === 'GET' && action === 'runs')
      return this.records()
        .filter((r) => r.kind === 'run')
        .map((r) =>
          r.kind === 'run' && r.status === 'running' && !active.get(this.store)?.has(r.id)
            ? { ...r, status: 'cancelled' }
            : r,
        );
    if (method === 'POST' && action === 'sessions') {
      const { context } = z.object({ context: agentContextSchema.default({ kind: 'general' }) }).parse(input);
      this.validateContext(context);
      return this.save({
        ...base(),
        kind: 'session',
        title: '与星澪的对话',
        context,
        xcpc: this.store.setting('xcpc-active'),
      });
    }
    if (method === 'PUT' && action === 'settings')
      return this.save(
        agentRecordSchema.options
          .find((o) => o.shape.kind.value === 'settings')!
          .parse({ ...(input as object), kind: 'settings', id: 'settings' }) as Extract<
          AgentRecord,
          { kind: 'settings' }
        >,
      );
    if (method === 'POST' && action === 'decision') return this.decide(input);
    if (method === 'POST' && action === 'cancel') {
      const { sessionId } = z.object({ sessionId: z.string() }).parse(input);
      this.session(sessionId);
      for (const r of active.get(this.store)?.values() ?? [])
        if (r.scope === this.namespace() && r.sessionId === sessionId) r.controller.abort();
      return { ok: true };
    }
    if (method === 'PUT' && action === 'memory') {
      const { id, content } = z
        .object({ id: z.string(), content: z.string().trim().min(1).max(2000) })
        .parse(input);
      const r = this.records().find((x) => x.kind === 'memory' && x.id === id);
      if (!r || r.kind !== 'memory') throw new Error('记忆不存在');
      return this.save({ ...r, content });
    }
    if (method === 'PUT' && action === 'session') {
      const { id, title } = z
        .object({ id: z.string().min(1).max(100), title: z.string().trim().min(1).max(60) })
        .parse(input);
      const r = this.records().find((x) => x.kind === 'session' && x.id === id);
      if (!r) throw new Error('会话不存在');
      return this.save({ ...r, title });
    }
    if (method === 'DELETE' && (action === 'memory' || action === 'session')) {
      const { id } = z.object({ id: z.string() }).parse(input);
      const r = this.records().find(
        (x) => x.id === id && x.kind === (action === 'memory' ? 'memory' : 'session'),
      );
      if (!r) throw new Error('记录不存在');
      if (action === 'session') {
        await this.route('cancel', 'POST', { sessionId: id });
        for (const x of this.records())
          if ('sessionId' in x && x.sessionId === id) this.store.externalDelete(this.namespace(), x.id);
        const workflows = new ReviewWorkflowService(this.store);
        for (const w of workflows.records())
          if (w.sessionId === id) this.store.externalDelete(workflows.scope(), w.id);
      }
      this.store.externalDelete(this.namespace(), id);
      return { ok: true };
    }
    if (method === 'POST' && action === 'suggestion') return this.suggest(input);
    if (method === 'POST' && action === 'dismiss') {
      const { id } = z.object({ id: z.string() }).parse(input);
      const r = this.records().find((x) => x.kind === 'suggestion' && x.id === id);
      if (r?.kind === 'suggestion') this.save({ ...r, dismissed: true });
      return { ok: true };
    }
    throw new Error('智能体接口不存在');
  }
  async suggest(input: unknown) {
    if (!this.settings().proactive) return null;
    const ns = this.namespace();
    let locks = suggestionLocks.get(this.store);
    if (!locks) suggestionLocks.set(this.store, (locks = new Set()));
    if (locks.has(ns)) return null;
    locks.add(ns);
    try {
      const date = localDay(new Date()),
        hash = this.revision(),
        today = this.records().filter(
          (r): r is Extract<AgentRecord, { kind: 'suggestion' }> =>
            r.kind === 'suggestion' && r.date === date,
        );
      const found = today.find((x) => x.fingerprint === hash);
      if (found) return found.dismissed ? null : found;
      if (today.length >= 2) return null;
      const epoch = this.store.learningEpoch;
      const reservation = this.save({
        ...base(),
        kind: 'suggestion',
        date,
        fingerprint: hash,
        content: '',
        dismissed: true,
      });
      await this.persist();
      const content = await astraComplete(
        this.config(),
        '根据学习证据提出一条简短、具体的建议，不调用写工具，不编造已完成行为。',
        json({
          context: input,
          evidence: new LearningService(this.store).evidence('30'),
          goal: this.store.weeklyGoal(),
        }),
        500,
        this.fetchImpl,
      );
      if (epoch !== this.store.learningEpoch || ns !== this.namespace() || hash !== this.revision())
        return null;
      const r = this.save({ ...reservation, content, dismissed: false });
      await this.persist();
      return r;
    } finally {
      locks.delete(ns);
    }
  }
}
