import { artifactRoute, artifactToolNames, toolLabel } from '../../shared/agent-tools';
import type { ArtifactKind } from '../../shared/artifact-domain';
import type { AgentRecord } from '../../shared/agent-domain';

/**
 * 工具轨迹行的跳转表。
 *
 * 对话里只列「调用了什么工具」；想看数据就跳到承载它的页面，
 * 而不是把整张表铺在对话里。
 */
const toolRoutes: Record<string, string> = {
  今日概况: '/classic',
  错题检索: '/problems',
  掌握度: '/statistics',
  计划预览: '/classic?view=plan',
  知识检索: '/knowledge',
  学习证据: '/statistics',
  比赛复盘: '/contests',
  数据中心: '/insights',
  题目详情: '/problems',
  月度报告: '/statistics?view=monthly',
  未来计划预览: '/classic?view=plan',
  学习概况: '/statistics',
  测评机数据: '/problems',
  题目资料: '/problems',
  复盘情境: '/problems',
  复盘检查点: '/problems',
  学习任务: '/statistics',
  操作方案: '/statistics',
};

/** 模型那一轮的工具轨迹：按工具名找承载页面。 */
export function toolHref(name: string): string | null {
  return toolRoutes[name] ?? null;
}

/** 直调工具的产物：按卡片种类找承载页面。 */
export function artifactHref(kind: ArtifactKind, payload?: unknown): string | null {
  return artifactRoute(kind, payload);
}

/** 直调工具的轨迹行用工具名；没有对应工具的卡片退回卡片标题。 */
export function artifactTraceName(artifact: Extract<AgentRecord, { kind: 'artifact' }>): string {
  const tool = artifactToolNames[artifact.artifactKind];
  return tool ? toolLabel(tool) : artifact.title;
}
