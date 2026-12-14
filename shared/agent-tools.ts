import { z } from 'zod';
import { agentTool, type AgentTool } from './astra-model.js';
import { planningDateSchema } from './planning-domain.js';
import type { ArtifactKind } from './artifact-domain.js';
import type { ContestPerformance } from './contest-performance.js';
import type { GrowthSummary } from './growth-domain.js';
import type { InsightsPayload } from './insights.js';
import type { MonthlyAlgorithmReport } from './monthly-report.js';
import type { Statistics, ContestReview } from './domain.js';
import type { TrainingForecast } from './training.js';

/**
 * 复合只读工具：一次调用 = 一屏数据。
 *
 * 这些工具同时服务两条路径：
 * 1. 模型路径（ReAct 循环）：工具产出 artifact，并把「摘要」回灌模型；
 * 2. 直调路径（POST /agent/tool）：不经过模型，首页与快捷指令直接取卡片。
 *
 * 写操作不在此列：修改仍走 propose_change 提案通道，避免模型代替用户确认。
 */
export const READ_TOOL_NAMES = [
  'home_briefing',
  'problem_query',
  'mastery_radar',
  'plan_today',
  'knowledge_query',
  'evidence_snapshot',
  'contest_report',
  'training_stats',
] as const;
export type ReadToolName = (typeof READ_TOOL_NAMES)[number];

export function isReadToolName(name: string): name is ReadToolName {
  return (READ_TOOL_NAMES as readonly string[]).includes(name);
}

/**
 * 直调通道额外支持的工具：它们同时是模型工具，
 * 但直调时只产出卡片，不把原始记录回灌模型。
 */
export const DIRECT_ONLY_TOOL_NAMES = ['problem_detail', 'monthly_report'] as const;
export type DirectOnlyToolName = (typeof DIRECT_ONLY_TOOL_NAMES)[number];

export const DIRECT_TOOL_NAMES = [...READ_TOOL_NAMES, ...DIRECT_ONLY_TOOL_NAMES] as const;
export type DirectToolName = (typeof DIRECT_TOOL_NAMES)[number];

export function isDirectToolName(name: string): name is DirectToolName {
  return (DIRECT_TOOL_NAMES as readonly string[]).includes(name);
}

export const readToolSchemas = {
  home_briefing: z.object({
    date: z.string().max(10).optional().describe('本地日期 YYYY-MM-DD，缺省为今天'),
  }),
  problem_query: z.object({
    q: z.string().max(200).optional().describe('题目名称或编号关键词'),
    source: z.enum(['all', 'cf', 'atcoder', 'luogu']).optional().describe('平台筛选'),
    tag: z.string().max(100).optional().describe('算法标签'),
    status: z.enum(['pending', 'reviewing', 'mastered']).optional().describe('复盘状态'),
    solved: z.enum(['yes', 'no']).optional().describe('是否已 AC'),
    due: z.enum(['yes']).optional().describe('只看已到期的复习'),
    min: z.number().int().min(0).max(10000).optional().describe('最低难度'),
    max: z.number().int().min(0).max(10000).optional().describe('最高难度'),
    limit: z.number().int().min(1).max(200).optional().describe('最多返回条数，缺省 30'),
  }),
  mastery_radar: z.object({
    source: z.enum(['all', 'cf', 'atcoder']).default('all').describe('统计来源'),
  }),
  plan_today: z.object({
    date: planningDateSchema.optional().describe('计划日期 YYYY-MM-DD，缺省预览明天'),
    budget: z.number().int().min(15).max(240).optional().describe('每日预算分钟数'),
  }),
  knowledge_query: z.object({
    query: z.string().min(1).max(2000).describe('算法或经验关键词'),
  }),
  evidence_snapshot: z.object({
    days: z.string().max(10).optional().describe('统计窗口天数，缺省 30'),
  }),
  contest_report: z.object({
    source: z.enum(['all', 'cf', 'xcpc']).default('all').describe('比赛来源'),
    limit: z.number().int().min(1).max(20).optional().describe('最多返回的最近比赛数，缺省 8'),
  }),
  training_stats: z.object({
    source: z.enum(['all', 'cf', 'atcoder', 'luogu']).default('all').describe('统计来源'),
  }),
} satisfies Record<ReadToolName, z.ZodType>;

export const readToolDescriptions: Record<ReadToolName, string> = {
  home_briefing:
    '读取今天的训练概况：复习栏、新知栏、本周目标、掌握度与到期复习。只读数据。',
  problem_query:
    '按平台、标签、复盘状态、是否到期等条件查询错题库，返回题目清单与计数。只读数据。',
  mastery_radar: '读取八个算法领域的掌握度与样本数。只读数据。',
  plan_today:
    '按预算与先修约束预览未来题单，不改变任何安排。只读数据，确认落地请另行提出方案。',
  knowledge_query: '检索站内算法卡与个人经验，返回可引用来源。只读数据。',
  evidence_snapshot: '读取近期复习、重做、错因与迁移证据。只读数据。',
  contest_report:
    '读取最近的 Codeforces 比赛复盘记录：每场题目、Rating 变化、赛时表现、赛后补题队列与你的复盘笔记。只读数据。',
  training_stats:
    '读取数据中心：各平台成绩、关键指标、八领域掌握度、难度分布、活跃度与训练错因。只读数据。',
};

/** 工具在界面上的显示名（执行摘要里展示）。 */
export const readToolLabels: Record<ReadToolName, string> = {
  home_briefing: '今日概况',
  problem_query: '错题检索',
  mastery_radar: '掌握度',
  plan_today: '计划预览',
  knowledge_query: '知识检索',
  evidence_snapshot: '学习证据',
  contest_report: '比赛复盘',
  training_stats: '数据中心',
};

/** 直调通道专有的两个工具的显示名。 */
export const directToolLabels: Record<DirectOnlyToolName, string> = {
  problem_detail: '题目详情',
  monthly_report: '月度报告',
};

/** 全部直调工具的显示名：对话里的工具轨迹行用它。 */
export const toolLabels: Record<string, string> = { ...readToolLabels, ...directToolLabels };

/** 工具名 → 界面显示名；未知工具原样返回。 */
export function toolLabel(name: string): string {
  return toolLabels[name] ?? name;
}

/**
 * 卡片种类 → 产出它的直调工具名。
 *
 * 对话里的轨迹行显示「调用了什么工具」，不是卡片标题。
 */
export const artifactToolNames: Partial<Record<ArtifactKind, string>> = {
  'training-day': 'home_briefing',
  'problem-list': 'problem_query',
  'problem-detail': 'problem_detail',
  radar: 'mastery_radar',
  plan: 'plan_today',
  stats: 'evidence_snapshot',
  insights: 'training_stats',
  'contest-report': 'contest_report',
  monthly: 'monthly_report',
  'knowledge-card': 'knowledge_query',
};

/**
 * 卡片种类 → 承载这份数据的页面。
 *
 * 对话里不再渲染卡片本体，只给一行工具轨迹；想看数据就跳到对应页面。
 */
export function artifactRoute(kind: ArtifactKind, payload?: unknown): string | null {
  switch (kind) {
    case 'training-day':
      return '/classic';
    case 'problem-list':
      return '/problems';
    case 'problem-detail': {
      const key = (payload as { problem?: { key?: string } } | undefined)?.problem?.key;
      return key ? '/problems/' + encodeURIComponent(key) : '/problems';
    }
    case 'radar':
    case 'stats':
      return '/statistics';
    case 'monthly':
      return '/statistics?view=monthly';
    case 'insights':
      return '/insights';
    case 'contest-report':
      return '/contests';
    case 'knowledge-card':
      return '/knowledge';
    case 'plan':
      return '/classic?view=plan';
    default:
      return null;
  }
}

/**
 * 生成模型可见的工具清单。执行闭包由调用方注入，
 * 这样 agent-service 可以在 ReAct 循环里复用同一份定义。
 */
export function readToolRegistry(make: (name: ReadToolName) => AgentTool['run']): AgentTool[] {
  return READ_TOOL_NAMES.map((name) =>
    agentTool(name, readToolDescriptions[name], readToolSchemas[name], make(name)),
  );
}

/* ---------------------------------------------------------------------------
 * 卡片载荷契约
 *
 * 载荷在 shared 层定义类型，工具按此产出、卡片按此消费：
 * 卡片组件不再自带一份「看起来对」的接口，字段改名会立刻在类型检查里暴露。
 * ------------------------------------------------------------------------- */

/** 比赛复盘卡：每场比赛的复盘记录 + 赛时画像 + 补题队列。 */
export interface ContestReportPayload {
  contests: ContestReportRow[];
  upsolve: {
    key: string;
    source: string;
    contestName: string;
    name: string;
    rating: number | null;
    completed: boolean;
  }[];
  performance: ContestPerformance | null;
  totals: { contests: number; reviewed: number; upsolvePending: number };
}

/** 一场比赛在复盘卡里的呈现（CF 官方赛与 XCPC 校赛共用同一张表）。 */
export interface ContestReportRow {
  id: number | string;
  name: string;
  day: string | null;
  source: 'cf' | 'xcpc';
  /** 榜单上的通过题数。 */
  solved: number | null;
  /** 参赛队伍数（校赛）。 */
  teams?: number | null;
  rank?: number | null;
  /** CF 官方 Rating 变化；校赛用 officialRating。 */
  rating: { old: number; new: number; delta: number; rank: number } | null;
  officialRating?: number | null;
  /** 复盘笔记：CF 与 XCPC 都有独立复盘记录。 */
  review: ContestReview;
  hasReview: boolean;
  /** 赛时分析状态（仅 CF）。 */
  analysisStatus?: string;
  analysisScore?: number | null;
}

/** 数据中心卡：平台成绩、关键指标、掌握度、难度、活跃度与训练统计。 */
export interface TrainingStatsPayload {
  accounts: InsightsPayload['accounts'];
  totals: InsightsPayload['totals'];
  mastery: InsightsPayload['mastery'];
  difficulty: InsightsPayload['difficulty'];
  activity: InsightsPayload['activity'];
  battles: InsightsPayload['battles'];
  statistics: Pick<
    Statistics,
    'total' | 'unsolved' | 'mastered' | 'due' | 'pending' | 'submissions' | 'reasons' | 'tags'
  > & { trend: Statistics['trend'] };
  growth: GrowthSummary;
  forecast: TrainingForecast;
}

/** 月报卡：既有月报算法的完整结果。 */
export interface MonthlyReportPayload {
  report: MonthlyAlgorithmReport;
}
