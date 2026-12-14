import { legacyTraceArtifacts } from './legacy-traces';
import type { AgentEvent, AgentRecord } from '../../shared/agent-domain';

/**
 * 对话时间线重建。
 *
 * 顺序的唯一真相源是「轮次事件流」：工具轨迹与正文必须同序，
 * 否则对话里只会看到「正文在上、轨迹在下」，与真实发生顺序不符。
 *
 * 这一层是纯函数：给定记录、事件流与卡片，产出渲染要用的时间线。
 * 不碰网络与存储，便于单独验收顺序与去重规则。
 */

export type MessageRecord = Extract<AgentRecord, { kind: 'message' }>;
export type ArtifactRecord = Extract<AgentRecord, { kind: 'artifact' }>;

/** 一轮运行及其有序事件（来自 GET /agent/timeline）。 */
export interface RunTimeline {
  id: string;
  createdAt: string;
  requestId?: string;
  events: AgentEvent[];
}

/** 时间线上的一项：一条消息，或一张卡片对应的一行轨迹。 */
export type TimelineItem =
  | { at: string; kind: 'message'; record: MessageRecord }
  | { at: string; kind: 'trace'; record: ArtifactRecord };

/** 消息正文段与工具轨迹段的交错序列。 */
export interface Segment {
  kind: 'text' | 'tool';
  text?: string;
  name?: string;
  summary?: string;
  seq?: number;
  args?: string;
}

/** 预算耗尽时服务端发出的提示：它不是一次工具执行，不生成轨迹段。 */
const LIMIT_NOTICE = '已达本轮工具调用上限';

/**
 * 从事件流里切出「正文段 / 轨迹段」交错序列。
 *
 * - 只有 tool-end 生成轨迹段：tool-start 是同一次调用的开始，
 *   若也生成一段，同一次调用会显示两行。
 * - 同工具同参数只保留第一条：缓存命中不该让同一次调用显示两遍。
 * - 「已达本轮工具调用上限」不是工具执行，不生成段落（消息级 limited 已说明）。
 */
export function segmentsFromEvents(events: AgentEvent[]): Segment[] {
  const segments: Segment[] = [];
  const traced = new Set<string>();
  for (const event of events) {
    if (event.type === 'text' && event.text) {
      const last = segments.at(-1);
      // 连续的正文合并成一段，与模型上下文的分段方式一致。
      if (last?.kind === 'text') last.text = ((last.text ?? '') + event.text).slice(0, 50000);
      else segments.push({ kind: 'text', text: event.text });
      continue;
    }
    if (event.type !== 'tool-end' || !event.name) continue;
    if (event.text === LIMIT_NOTICE) continue;
    const key = event.name + ':' + (event.args ?? '');
    if (traced.has(key)) continue;
    traced.add(key);
    segments.push({
      kind: 'tool',
      name: event.name,
      summary: event.text,
      seq: event.seq,
      args: event.args,
    });
  }
  return segments;
}

/**
 * 找到一条消息对应的运行。
 *
 * 优先用 runId（显式关联）；老记录没有 runId，按时间就近配对：取「不晚于这条消息、
 * 且最晚」的那一轮 —— 助手消息写在这一轮结束之后，下一轮开始之前。
 *
 * 不能用下标配对：消息序列是「用户 + 助手」交替，而一轮运行只产出一条助手消息，
 * 下标根本对不齐（历史会话会出现「这一轮显示了下一轮的工具轨迹」）。
 */
export function runForMessage(
  message: MessageRecord,
  runs: RunTimeline[],
  index: number,
): RunTimeline | undefined {
  if (message.runId) {
    const hit = runs.find((r) => r.id === message.runId);
    if (hit) return hit;
  }
  const before = runs.filter((r) => r.createdAt <= message.createdAt);
  if (before.length) return before.reduce((a, b) => (a.createdAt >= b.createdAt ? a : b));
  return runs[index];
}

/**
 * 该单独成行的卡片。
 *
 * - 直调产物（无 runId）：用户直接点了某个工具，不是模型那一轮产生的。
 * - 旧会话里模型轮次留下的卡片：新消息自带轨迹，这些卡片再出现就是重复显示。
 *
 * hiddenIds：本轮刚收到的卡片。生成中它们已经以「生成中的轨迹」出现过一次，
 * 而本轮结束时助手消息的轨迹会接手；不排除的话，同一批工具会显示两遍。
 * 按 id 排除而不是按时间：不依赖客户端与服务器的时钟是否一致。
 */
export function cardTraces(
  artifacts: ArtifactRecord[],
  messages: MessageRecord[],
  hiddenIds?: string[],
): ArtifactRecord[] {
  // 「今日题单」只保留最新的一张：刷新首页会再次产出它，
  // 旧记录若留着，对话里就会出现两条一模一样的概况。
  const direct = artifacts.filter((a) => !a.runId);
  const newestBriefing = direct
    .filter((a) => a.artifactKind === 'training-day')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const keptDirect = newestBriefing
    ? direct.filter((a) => a.artifactKind !== 'training-day' || a.id === newestBriefing.id)
    : direct;

  // 旧会话的模型轮次卡片：新消息自带轨迹时不再补行。
  // 判定用 runId（新消息有）与摘要（旧消息没有 runId）两把钥匙：
  // 摘要规则见 legacyTraceArtifacts。
  const coveredRunIds = new Set(
    messages.filter((m) => m.role === 'assistant' && m.segments.length > 0 && m.runId).map((m) => m.runId),
  );
  const legacyKept = legacyTraceArtifacts(artifacts, messages).filter(
    (a) => !a.runId || !coveredRunIds.has(a.runId),
  );

  const hidden = hiddenIds?.length ? new Set(hiddenIds) : null;
  return [...keptDirect, ...legacyKept].filter((a) => !hidden?.has(a.id));
}

/**
 * 重建时间线。
 *
 * - 消息按创建时间排列；工具轨迹来自消息自身的 segments（旧消息回落到
 *   事件流，再旧则回落到 tools 数组）。
 * - 卡片（artifact）只有「直调产物」与「旧会话里模型轮次留下的卡片」
 *   会单独成行：新消息已经自带轨迹，卡片再出现一次就是重复显示。
 *
 * 顺带给出每条消息该渲染的分段序列：渲染层直接用，不必再算一遍。
 */
export function buildTimeline(
  records: AgentRecord[],
  runs: RunTimeline[],
  artifacts: ArtifactRecord[],
  /** 本轮刚收到的卡片 id：先不单独成行（见 cardTraces）。 */
  hiddenIds?: string[],
): { items: TimelineItem[]; segments: Map<string, Segment[]> } {
  const messages = records.filter((r): r is MessageRecord => r.kind === 'message');

  const items: TimelineItem[] = messages.map((record) => ({
    at: record.createdAt,
    kind: 'message' as const,
    record,
  }));

  const traces = cardTraces(artifacts, messages, hiddenIds).map((a) => ({
    at: a.createdAt,
    kind: 'trace' as const,
    record: a,
  }));

  const segments = new Map<string, Segment[]>();
  messages.forEach((record, index) => {
    segments.set(record.id, messageSegments(record, runs, index));
  });

  return {
    items: [...items, ...traces].sort((a, b) => a.at.localeCompare(b.at)),
    segments,
  };
}

/**
 * 取出一条消息该渲染的分段序列。
 *
 * 用户消息只有自己的话：它没有工具轨迹，也不能借用那一轮的运行事件
 * （用户消息与助手消息共享同一个 runId，借用会让用户气泡显示成助手的回答）。
 *
 * 助手消息：新消息用 segments（与正文同序）；旧消息没有 segments 时回落到
 * 「正文 + 工具轨迹在下方」，保证旧会话仍可读。
 */
export function messageSegments(message: MessageRecord, runs: RunTimeline[], index: number): Segment[] {
  if (message.role === 'user') return [{ kind: 'text' as const, text: message.content }];
  if (message.segments.length) return message.segments;
  const run = runForMessage(message, runs, index);
  // 旧消息若能从事件流复原，按事件流复原（顺序更准）。
  if (run && run.events.length) {
    const derived = segmentsFromEvents(run.events);
    if (derived.length) return derived;
  }
  const tools = message.tools.map((t) => ({
    kind: 'tool' as const,
    name: t.name,
    summary: t.summary,
    seq: t.seq,
    args: t.args,
  }));
  if (!tools.length) return [];
  // 旧路径：正文在前，轨迹在后。
  return [{ kind: 'text' as const, text: message.content }, ...tools];
}
