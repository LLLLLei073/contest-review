import { defineAsyncComponent, type Component } from 'vue';
import type { ArtifactKind } from '../../shared/artifact-domain';

export interface CardDefinition {
  /** 卡片组件；载荷通过 payload prop 传入。 */
  component: Component;
  /** 卡片标题（缺省时用 artifact 自带标题）。 */
  title: string;
}

/**
 * 卡片注册表：Agent 工具产出的 artifact kind → 渲染组件。
 * 未注册的 kind 会退化为通用说明卡，不会让整页报错。
 */
export const cardRegistry: Partial<Record<ArtifactKind, CardDefinition>> = {
  'training-day': {
    component: defineAsyncComponent(() => import('./cards/TrainingDayCard.vue')),
    title: '今日题单',
  },
  'problem-list': {
    component: defineAsyncComponent(() => import('./cards/ProblemListCard.vue')),
    title: '错题库',
  },
  'problem-detail': {
    component: defineAsyncComponent(() => import('./cards/ProblemDetailCard.vue')),
    title: '题目详情',
  },
  radar: {
    component: defineAsyncComponent(() => import('./cards/RadarCard.vue')),
    title: '掌握度',
  },
  plan: {
    component: defineAsyncComponent(() => import('./cards/PlanCard.vue')),
    title: '计划预览',
  },
  stats: {
    component: defineAsyncComponent(() => import('./cards/StatsCard.vue')),
    title: '学习证据',
  },
  insights: {
    component: defineAsyncComponent(() => import('./cards/InsightsCard.vue')),
    title: '数据中心',
  },
  'contest-report': {
    component: defineAsyncComponent(() => import('./cards/ContestReportCard.vue')),
    title: '比赛复盘',
  },
  monthly: {
    component: defineAsyncComponent(() => import('./cards/MonthlyReportCard.vue')),
    title: '月度报告',
  },
  'knowledge-card': {
    component: defineAsyncComponent(() => import('./cards/KnowledgeQueryCard.vue')),
    title: '知识检索',
  },
  text: {
    component: defineAsyncComponent(() => import('./cards/MarkdownCard.vue')),
    title: '文本',
  },
};

export function cardDefinition(kind: ArtifactKind): CardDefinition | undefined {
  return cardRegistry[kind];
}
