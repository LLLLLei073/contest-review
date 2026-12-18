import { z } from 'zod';
import { citationSchema } from './learning-domain.js';
import { artifactActionSchema, artifactKindSchema } from './artifact-domain.js';
const id = z.string().min(1).max(100);
const text = z.string().max(50000);
export const agentContextSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('general') }),
  z.object({ kind: z.literal('problem'), problemKey: z.string().min(1).max(200) }),
  z.object({ kind: z.literal('skill'), skillId: id }),
  z.object({
    kind: z.literal('contest'),
    source: z.enum(['cf', 'atcoder', 'xcpc']),
    contestId: z.string().min(1).max(200),
  }),
  z.object({
    kind: z.literal('monthly'),
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    source: z.enum(['all', 'cf', 'atcoder']).default('all'),
  }),
]);
export type AgentContext = z.infer<typeof agentContextSchema>;
export const changeActions = [
  'review',
  'card',
  'delete',
  'weekly',
  'transfer',
  'agent',
  'plan',
  'program',
  'battle',
] as const;
export const agentRecordSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('session'),
    id,
    title: z.string().max(150),
    context: agentContextSchema,
    xcpc: z.string().max(300),
    createdAt: z.string().datetime(),
  }),
  z.object({
    kind: z.literal('message'),
    id,
    sessionId: id,
    role: z.enum(['user', 'assistant']),
    content: text,
    citations: z.array(citationSchema).max(8).default([]),
    /**
     * 本轮调用过的工具：一行式轨迹。
     * 对话界面只显示工具名与摘要，真实数据留在卡片与专页里。
     */
    tools: z
      .array(
        z.object({
          name: z.string().max(150),
          summary: z.string().max(400).optional(),
          /** 本轮内的调用序号：按模型请求顺序递增。 */
          seq: z.number().int().optional(),
          /** 工具入参指纹：同工具同参数才算重复调用。 */
          args: z.string().max(120).optional(),
        }),
      )
      .max(32)
      .default([]),
    /**
     * 正文与工具轨迹的分段序列（助手消息）。
     *
     * 工具轨迹必须与正文同序——否则对话里只会看到「正文在上、轨迹在下」，
     * 与真实发生顺序不符。这里按事件到达顺序记录，交错存放正文段与轨迹段。
     */
    segments: z
      .array(
        z.object({
          kind: z.enum(['text', 'tool']),
          /** kind==='text'：这一段正文。 */
          text: z.string().max(50000).optional(),
          /** kind==='tool'：工具显示名。 */
          name: z.string().max(150).optional(),
          /** kind==='tool'：一句摘要。 */
          summary: z.string().max(400).optional(),
          /** kind==='tool'：本轮内的调用序号。 */
          seq: z.number().int().optional(),
          /** kind==='tool'：工具入参指纹。 */
          args: z.string().max(120).optional(),
        }),
      )
      .max(256)
      .default([]),
    /** 产生这条消息的运行：用于把消息与事件流对上。 */
    runId: id.optional(),
    /** 本轮是否触到工具调用预算上限（回答只基于已读取的数据）。 */
    limited: z.boolean().default(false),
    createdAt: z.string().datetime(),
  }),
  z.object({
    kind: z.literal('run'),
    id,
    requestId: id,
    workflowId: id.optional(),
    sessionId: id,
    status: z.enum(['running', 'completed', 'failed', 'cancelled']),
    events: z
      .array(
        z.object({
          type: z.enum(['text', 'tool-start', 'tool-end', 'proposal', 'complete', 'error', 'artifact']),
          text: text.optional(),
          name: z.string().max(150).optional(),
          id: id.optional(),
          /** artifact 事件的卡片类型。 */
          artifactKind: artifactKindSchema.optional(),
          /** 工具调用序号：按请求顺序递增。 */
          seq: z.number().int().optional(),
          /** 工具入参指纹：同工具同参数才算重复调用。 */
          args: z.string().max(120).optional(),
        }),
      )
      .max(2000),
    createdAt: z.string().datetime(),
    error: z.string().max(2000).optional(),
  }),
  z.object({
    kind: z.literal('proposal'),
    id,
    runId: id,
    sessionId: id,
    action: z.enum(changeActions),
    input: z.record(z.string(), z.unknown()),
    preview: text,
    fingerprint: id,
    xcpc: z.string().max(300),
    status: z.enum(['pending', 'applied', 'rejected', 'expired']),
    result: text.optional(),
    createdAt: z.string().datetime(),
  }),
  z.object({
    kind: z.literal('memory'),
    id,
    content: z.string().trim().min(1).max(2000),
    sourceId: id,
    createdAt: z.string().datetime(),
  }),
  z.object({
    kind: z.literal('artifact'),
    id,
    /** 会话标识；首页级卡片使用 home。 */
    sessionId: id,
    /** 产生该卡片的运行；直调工具没有运行。 */
    runId: id.optional(),
    artifactKind: artifactKindSchema,
    version: z.number().int().min(1).max(99),
    title: z.string().min(1).max(200),
    subtitle: z.string().max(300).optional(),
    payload: z.unknown(),
    summary: z.string().max(2000),
    actions: z.array(artifactActionSchema).max(8).optional(),
    createdAt: z.string().datetime(),
  }),
  z.object({
    kind: z.literal('settings'),
    id: z.literal('settings'),
    memory: z.boolean().default(true),
    proactive: z.boolean().default(false),
  }),
  z.object({
    kind: z.literal('suggestion'),
    id,
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    fingerprint: id,
    content: text,
    dismissed: z.boolean(),
    createdAt: z.string().datetime(),
  }),
]);
export type AgentRecord = z.infer<typeof agentRecordSchema>;
export type AgentEvent = Extract<AgentRecord, { kind: 'run' }>['events'][number];
export const agentNamespace = (cf: string, ac: string) =>
  `agent:${cf || '-'}:${ac ? 'ac~' + ac.toLowerCase() : '-'}`;
export const agentRunInputSchema = z.object({
  sessionId: id,
  requestId: id,
  message: z.string().trim().min(1).max(10000),
  workflowId: id.optional(),
});
