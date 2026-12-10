import { z } from 'zod';

/**
 * Artifact：Agent 工具产出的结构化结果。
 *
 * 真实数据放在 payload 里，直接进入渲染层；模型只看到 summary（≤800 字符）。
 * 这样「所有数据由 Agent 调度获取」不会把模型上下文撑爆（工具结果还有 48KB 截断）。
 */
export const artifactKindSchema = z.enum([
  'training-day',
  'problem-list',
  'problem-detail',
  'radar',
  'stats',
  'insights',
  'contest-report',
  'monthly',
  'knowledge-card',
  'plan',
  'battle',
  'settings',
  'text',
]);
export type ArtifactKind = z.infer<typeof artifactKindSchema>;

/** 卡片上的确定性动作：由前端直接调用既有接口执行，不经过模型。 */
export const artifactActionSchema = z.object({
  id: z.string().min(1).max(80),
  label: z.string().min(1).max(60),
  method: z.enum(['GET', 'POST', 'PUT', 'DELETE']).default('POST'),
  path: z.string().min(1).max(500),
  body: z.unknown().optional(),
  /** 需要用户确认时展示的说明。 */
  confirm: z.string().max(200).optional(),
});
export type ArtifactAction = z.infer<typeof artifactActionSchema>;

export const artifactSchema = z.object({
  kind: artifactKindSchema,
  /** 卡片渲染器版本，便于日后调整同一 kind 的结构。 */
  version: z.number().int().min(1).max(99),
  title: z.string().min(1).max(200),
  subtitle: z.string().max(300).optional(),
  createdAt: z.string().datetime(),
  payload: z.unknown(),
  /** 给模型看的摘要，严格限制长度。 */
  summary: z.string().max(2000),
  actions: z.array(artifactActionSchema).max(8).optional(),
});
export type Artifact = z.infer<typeof artifactSchema>;

/** 单个 artifact 载荷上限：超过即降级为摘要，不再把原始数据送给渲染层。 */
export const ARTIFACT_PAYLOAD_LIMIT = 256 * 1024;
/** 进入模型上下文的摘要上限。 */
export const ARTIFACT_SUMMARY_LIMIT = 800;
/** 每个会话保留的 artifact 数量上限。 */
export const ARTIFACT_SESSION_LIMIT = 50;

export function artifactPayloadSize(payload: unknown): number {
  try {
    return JSON.stringify(payload ?? null).length;
  } catch {
    return ARTIFACT_PAYLOAD_LIMIT + 1;
  }
}

/**
 * 载荷超限时降级：保留标题与摘要，payload 只留一个说明对象，
 * 卡片据此提示「数据过大，已降级为摘要」。
 */
export function clampArtifactPayload(payload: unknown): {
  payload: unknown;
  degraded: boolean;
} {
  if (artifactPayloadSize(payload) <= ARTIFACT_PAYLOAD_LIMIT) return { payload, degraded: false };
  return {
    payload: { degraded: true, message: '数据过大，已降级为摘要；请缩小筛选范围后重试。' },
    degraded: true,
  };
}

/** 摘要裁剪：保证进入模型上下文的工具结果不会超过上限。 */
export function clampSummary(summary: string): string {
  const text = summary.trim();
  if (text.length <= ARTIFACT_SUMMARY_LIMIT) return text;
  return text.slice(0, ARTIFACT_SUMMARY_LIMIT - 1) + '…';
}
