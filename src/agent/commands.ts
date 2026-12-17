/**
 * 命令与工具动作的唯一注册表。
 *
 * 规则：
 * 1. 每条业务能力只有一个 `runXxx()` 实现；⌘K（CommandPalette）与智能体卡片
 *    的 CTA 都调用它，保证两条入口口径一致。
 * 2. 命令层不依赖 LLM：没有配置本地密钥时，⌘K 仍能完成备份等本地操作。
 * 3. `runAction()` 是 artifact 动作的唯一执行入口：命中注册表就调用同名
 *    `runXxx()`，否则按 method/path 走通用接口调用。
 */
import { api, notify } from '../api';
import { appearance, toggleAppearance } from '../composables/useAppearance';

/**
 * 智能体工具执行器：由当前页面注册。
 *
 * ⌘K 命令与智能体卡片 CTA 必须走同一条通道：命令触发后产物要出现在
 * 对话流里，而不是只发一次请求就消失。
 */
type ToolRunner = (name: string, input: Record<string, unknown>) => Promise<unknown>;
let toolRunner: ToolRunner | null = null;

export function registerToolRunner(runner: ToolRunner | null) {
  toolRunner = runner;
}

/**
 * 有页面注册时把产物送进对话流；
 * 没有注册者（例如在「错题」「我的」页触发）就请求回到星澪教练页执行，
 * 产物仍然出现在对话流里，不会静默消失。
 */
async function runAgentTool(name: string, input: Record<string, unknown> = {}) {
  if (toolRunner) {
    await toolRunner(name, input);
    return;
  }
  window.dispatchEvent(new CustomEvent('astra:run-tool', { detail: { name, input } }));
}
export type CommandId =
  | 'backup'
  | 'backup-previous'
  | 'plan-today'
  | 'contest-review'
  | 'problem-review'
  | 'knowledge-query'
  | 'my-data'
  | 'monthly-report'
  | 'toggle-theme';

export type CommandDefinition = {
  id: CommandId;
  label: string;
  caption: string;
  /** ⌘K 面板的降级入口：无 agent 时也能到达同一处。 */
  fallbackCmd: CommandId;
  run: () => Promise<void> | void;
};

async function downloadBackup(previous = false) {
  const data = await api(previous ? '/backup/previous' : '/backup');
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `contest-review-${previous ? 'before-restore-' : ''}${new Date().toISOString().slice(0, 10)}.json`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  if (!previous) await api('/training/backup-exported', {});
  notify('已发起备份下载，请确认文件已保存');
}

/** 导出当前学习记录。 */
export async function runBackup() {
  await downloadBackup(false);
}

/** 导出恢复前的那一份记录。 */
export async function runBackupPrevious() {
  await downloadBackup(true);
}

/** 今日训练计划：只读工具，不经过模型。 */
export async function runPlanToday() {
  await runAgentTool('plan_today');
  notify('已生成今日训练计划');
}

/** 比赛复盘数据。 */
export async function runContestReview() {
  await runAgentTool('contest_report');
  notify('已读取比赛复盘数据');
}

/** 到期题目。 */
export async function runProblemReview() {
  await runAgentTool('problem_query', { due: 'yes' });
  notify('已取出到期复习清单');
}

/** 知识检索。 */
export async function runKnowledgeQuery(query = '') {
  await runAgentTool('knowledge_query', query ? { query } : {});
  notify('已检索知识库');
}

/** 我的训练数据总览。 */
export async function runMyData() {
  await runAgentTool('training_stats');
  notify('已读取训练数据');
}

/** 月度报告。 */
export async function runMonthlyReport() {
  await runAgentTool('monthly_report');
  notify('已生成月度报告');
}

/** 主题切换：全局能力，通过 ⌘K 到达，不再占用顶栏位置。 */
export function runToggleTheme() {
  toggleAppearance();
  notify(appearance.value === 'dark' ? '已切换到深色模式' : '已切换到明亮模式');
}

export const commands: CommandDefinition[] = [
  {
    id: 'backup',
    label: '导出备份记录',
    caption: '保存一份完整的学习记录',
    fallbackCmd: 'backup',
    run: runBackup,
  },
  {
    id: 'backup-previous',
    label: '导出恢复前的记录',
    caption: '导出上一次恢复之前的备份',
    fallbackCmd: 'backup-previous',
    run: runBackupPrevious,
  },
  {
    id: 'plan-today',
    label: '今日训练计划',
    caption: '今天练什么、什么时候练',
    fallbackCmd: 'plan-today',
    run: runPlanToday,
  },
  {
    id: 'contest-review',
    label: '读取比赛复盘',
    caption: '拉取最近的比赛与复盘结论',
    fallbackCmd: 'contest-review',
    run: runContestReview,
  },
  {
    id: 'problem-review',
    label: '查看到期复习',
    caption: '优先处理积压的复习任务',
    fallbackCmd: 'problem-review',
    run: runProblemReview,
  },
  {
    id: 'knowledge-query',
    label: '检索知识',
    caption: '从知识库里找算法与个人经验',
    fallbackCmd: 'knowledge-query',
    run: runKnowledgeQuery,
  },
  {
    id: 'my-data',
    label: '读取训练数据',
    caption: '各平台成绩、关键指标与八领域掌握度',
    fallbackCmd: 'my-data',
    run: runMyData,
  },
  {
    id: 'monthly-report',
    label: '月度报告',
    caption: '回顾这个月的训练变化与证据',
    fallbackCmd: 'monthly-report',
    run: runMonthlyReport,
  },
  {
    id: 'toggle-theme',
    label: '切换深浅主题',
    caption: '在明亮与深色模式之间切换',
    fallbackCmd: 'toggle-theme',
    run: runToggleTheme,
  },
];

const byId = new Map(commands.map((command) => [command.id, command]));

/** 按 id 取命令实现；未知 id 返回 undefined。 */
export function commandById(id: string): CommandDefinition | undefined {
  return byId.get(id as CommandId);
}

/** 执行一条命令（⌘K 与卡片 CTA 共用）。 */
export async function runCommand(id: string): Promise<boolean> {
  const command = commandById(id);
  if (!command) return false;
  await command.run();
  return true;
}

/** artifact 的动作定义（与 shared/artifact-domain.ts 的契约一致）。 */
export type ArtifactAction = {
  id: string;
  label: string;
  method?: string;
  path?: string;
  body?: unknown;
  confirm?: string;
};

/**
 * 执行 artifact 动作的唯一入口。
 * 命中命令注册表时直接调用同一个 `runXxx()`，否则按 method/path 调用接口。
 */
export async function runAction(action: ArtifactAction): Promise<void> {
  if (action.id && (await runCommand(action.id))) return;
  const method = (action.method ?? 'POST').toUpperCase();
  const path = action.path ?? '';
  if (!path) throw new Error('动作缺少请求路径');
  await api(path, action.body ?? {}, method as 'POST' | 'PUT' | 'DELETE');
}
