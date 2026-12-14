import type { AgentRecord } from '../../shared/agent-domain';

type Artifact = Extract<AgentRecord, { kind: 'artifact' }>;
type Message = Extract<AgentRecord, { kind: 'message' }>;

/**
 * 旧会话里的模型轮次卡片：补一行轨迹，别让它们凭空消失。
 *
 * 新消息自带 tools 轨迹，卡片本体不再进对话；但旧消息的 tools 是空的，
 * 若不补一行轨迹，那些卡片在新界面里会凭空消失。补的方式仍是「一行轨迹」，
 * 真实数据依旧去对应页面看。
 *
 * 去重规则：新消息的 tools 摘要已经覆盖同一张卡时不再重复补一条
 * （按摘要前缀双向匹配，卡片摘要常带后续补充文字）。
 *
 * 这条规则是纯函数：与界面、请求、存储都无关，便于单独验收。
 */
export function legacyTraceArtifacts(artifacts: Artifact[], messages: Message[]): Artifact[] {
  const known = messages
    .flatMap((m) => m.tools.map((t) => (t.summary ?? '').trim()))
    .filter((s) => !!s);
  return artifacts.filter((a) => {
    // 直调工具的卡片由「直调产物」那条通道负责，这里不重复。
    if (!a.runId) return false;
    const summary = (a.summary ?? '').trim();
    // 没有摘要的旧卡片也要留住，不能凭空消失。
    if (!summary) return true;
    return !known.some((k) => summary.startsWith(k) || k.startsWith(summary));
  });
}
