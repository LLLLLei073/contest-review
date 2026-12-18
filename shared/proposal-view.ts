/**
 * 提案卡的呈现层：把落库的提案预览（原始 JSON）翻译成人话。
 *
 * 只读展示层：提案的数据结构、落库逻辑、确认流程与权限校验都不在这里改。
 * 原始 JSON 始终保留，由界面折叠在「查看原始数据」里，主视图只出人话。
 */

/** 提案动作的中文标题（提案卡标题与文案共用）。 */
export const proposalActionLabels: Record<string, string> = {
  review: '保存复盘笔记',
  card: '修改或确认经验卡',
  delete: '删除学习记录',
  weekly: '更新本周目标',
  transfer: '安排迁移任务',
  agent: '调整未来题单',
  plan: '调整每日题单',
  program: '启用长期训练计划',
  battle: '开启连战',
};

/** 提案状态的中文标题。 */
export const proposalStatusLabels: Record<string, string> = {
  pending: '待确认',
  applied: '已执行',
  expired: '已失效',
  rejected: '已拒绝',
};

/** 字段名 → 中文标签。预览自身用中文键，业务数据用英文键，这里统一翻成人话。 */
const FIELD_LABELS: Record<string, string> = {
  // 预览外壳
  操作: '操作类型',
  修改前: '修改前',
  修改后: '修改后',
  说明: '方案说明',
  // 连战
  主题: '主题',
  题量: '题量',
  请求题量: '计划题量',
  领域: '领域',
  标签: '标签',
  补充今日新知: '补充今日新知',
  计时: '显示计时',
  来源: '题目来源',
  题目: '题目',
  名称: '题名',
  难度: '难度',
  归类: '归类',
  // 执行结果
  状态: '状态',
  日期: '日期',
  复习: '复习题',
  新知: '新知题',
  计划编号: '计划编号',
  周期: '周期',
  主攻: '主攻领域',
  每日题量: '每日题量',
  起止: '起止日期',
  连战编号: '连战编号',
  入口: '入口',
  账号: '账号',
  // 周目标
  week: '周次',
  mode: '目标模式',
  categories: '关注领域',
  updatedAt: '更新时间',
  // 题单
  date: '日期',
  review: '复习题',
  newKeys: '新知题',
  newProblems: '新知题',
  newCount: '新知题量',
  newReasons: '新知理由',
  newShortage: '题量缺口',
  catalogReady: '题库已就绪',
  createdAt: '创建时间',
  kind: '类型',
  key: '题号',
  name: '题名',
  // 长期训练计划
  duration: '周期天数',
  dailyCount: '每日题量',
  focus: '主攻领域',
  style: '节奏',
  basis: '难度依据',
  startDate: '开始日期',
  endDate: '结束日期',
  totalProblems: '总题量',
  days: '每日安排',
  index: '第几天',
  phase: '阶段代码',
  phaseLabel: '阶段',
  theme: '主题',
  problemCount: '题量',
  estimateMinutes: '预计分钟',
  warnings: '提示',
  // 复盘记录
  wrongIdea: '当时的思路',
  rootCause: '问题根源',
  solution: '正确解法',
  complexity: '复杂度',
  counterexample: '反例',
  code: '代码',
  language: '语言',
  reasons: '错因',
  status: '状态',
  stage: '复习阶段',
  nextReview: '下次复习',
  ignored: '已忽略',
  // 迁移练习
  problemKey: '题目',
  targetKey: '目标日期',
  expectedTarget: '目标日期',
  knowledgeIds: '知识点',
  reason: '原因',
  result: '结果',
  minutes: '预计分钟',
  // 通用
  id: '编号',
  title: '标题',
  text: '正文',
  content: '内容',
  problem: '题目',
  plan: '题单',
  revision: '题单修订',
  patch: '修改内容',
  summary: '摘要',
  inputSummary: '调整摘要',
  fingerprint: '方案指纹',
  reverted: '已回退',
  planningDecisionId: '决策编号',
  period: '统计区间',
  cause: '错因',
  action: '应对',
  evidenceIds: '证据',
};

/** 枚举值 → 中文。同一串在不同上下文里含义一致时才在这里翻译。 */
const VALUE_LABELS: Record<string, string> = {
  focus: '专注',
  balanced: '均衡',
  sprint: '纯冲刺',
  steady: '稳态节奏',
  due: '到期复习',
  pending: '待复盘',
  reflection: '待写复盘',
  evaluation: '待评价',
  reviewing: '复习中',
  mastered: '已掌握',
  independent: '独立做对',
  hint: '借助提示',
  failed: '没做出来',
  card: '经验卡',
  experience: '经验条目',
  revision: '题单修订',
  diagnosis: '诊断',
  hint_record: '提示',
};

/** 摘要里优先展示的字段（执行结果用）。 */
const SUMMARY_KEYS = [
  '状态',
  '日期',
  '主题',
  '题量',
  '周期',
  '主攻领域',
  '目标模式',
  '关注领域',
  '每日题量',
  '账号',
  '计划编号',
  '起止日期',
];

export interface ProposalField {
  /** 字段的中文标签。 */
  label: string;
  /** 标量值（无标量时为空串）。 */
  value: string;
  /** 列表值（数组展开成一行一项）。 */
  items?: string[];
}

export interface ProposalView {
  /** 动作标题。 */
  title: string;
  /** 一句话摘要。 */
  summary: string;
  /** 修改前的字段。 */
  before: ProposalField[];
  /** 修改后的字段。 */
  after: ProposalField[];
  /** 前后是否有差异。 */
  changed: boolean;
  /** 前后存在差异的字段标签。 */
  changedFields: string[];
  /** 是否走了降级路径（结构未知或无法解析）。 */
  fallback: boolean;
  /** 原始预览文本，供界面折叠展示。 */
  raw: string;
}

export interface ProposalResultView {
  /** 一句话摘要。 */
  summary: string;
  /** 执行结果字段。 */
  fields: ProposalField[];
  /** 可直接跳转的入口（连战等）。 */
  link?: { href: string; label: string };
  /** 原始结果文本，供界面折叠展示。 */
  raw: string;
}

function parseObject(text: string): Record<string, unknown> | null {
  try {
    const data: unknown = JSON.parse(text);
    return data && typeof data === 'object' && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** 标量值转成人话文本。 */
function textOf(value: unknown): string {
  if (value === null || value === undefined) return '无';
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return '（空）';
    if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) return trimmed.slice(0, 10);
    return VALUE_LABELS[trimmed] ?? trimmed;
  }
  return '';
}

/** 列表里每一项的一行文字：先取题名/日期这类主字段，再补其余字段。 */
const ITEM_NAME_KEYS = ['名称', '题名', 'name', 'title', '题号', 'key', '日期', 'date', '主题', 'theme'];

function itemLine(item: unknown): string {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return textOf(item);
  const entries = Object.entries(item as Record<string, unknown>);
  const nameEntry = ITEM_NAME_KEYS.map((key) => entries.find(([k]) => k === key)).find(Boolean);
  const parts: string[] = [];
  if (nameEntry) {
    const text = textOf(nameEntry[1]);
    if (text && text !== '无') parts.push(text);
  }
  for (const [key, raw] of entries) {
    if (nameEntry && key === nameEntry[0]) continue;
    if (raw === null || raw === undefined || raw === '') continue;
    if (Array.isArray(raw)) continue;
    const text = textOf(raw);
    if (!text || text === '无') continue;
    parts.push(`${FIELD_LABELS[key] ?? key}：${text}`);
  }
  return parts.join(' · ');
}

/** 任意结构转成字段列表；嵌套对象展平，数组展开成条目。 */
function fieldsOf(value: unknown): ProposalField[] {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) {
    const items = value.map(itemLine).filter((line) => line && line !== '无');
    return items.length ? [{ label: '内容', value: '', items }] : [];
  }
  if (typeof value !== 'object') {
    const text = textOf(value);
    return text ? [{ label: '内容', value: text }] : [];
  }
  const fields: ProposalField[] = [];
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const label = FIELD_LABELS[key] ?? key;
    if (raw === null || raw === undefined) continue;
    if (typeof raw === 'string' && raw.trim() === '') continue;
    if (Array.isArray(raw)) {
      if (!raw.length) continue;
      const objects = raw.every((item) => item && typeof item === 'object' && !Array.isArray(item));
      fields.push({
        label,
        value: objects ? '' : raw.map(textOf).filter((text) => text && text !== '无').join('、'),
        items: objects ? raw.map(itemLine).filter((line) => line && line !== '无') : undefined,
      });
      continue;
    }
    if (raw && typeof raw === 'object') {
      for (const nested of fieldsOf(raw))
        fields.push({ label: `${label} · ${nested.label}`, value: nested.value, items: nested.items });
      continue;
    }
    fields.push({ label, value: textOf(raw) });
  }
  return fields;
}

function sameField(left: ProposalField, right: ProposalField | undefined): boolean {
  if (!right) return false;
  if (left.value !== right.value) return false;
  return (left.items ?? []).join('\n') === (right.items ?? []).join('\n');
}

/** 前后差异涉及的字段标签。 */
function changedLabels(before: ProposalField[], after: ProposalField[]): string[] {
  const labels: string[] = [];
  for (const field of before) {
    const other = after.find((candidate) => candidate.label === field.label);
    if (!sameField(field, other)) labels.push(field.label);
  }
  for (const field of after) {
    if (!before.some((candidate) => candidate.label === field.label)) labels.push(field.label);
  }
  return labels;
}

/**
 * 提案卡视图：把落库的预览 JSON 翻成人话。
 *
 * 任何结构都走同一条路：解析成功就逐字段渲染，解析失败或结构未知就降级成一行摘要，
 * 原始 JSON 仍然原样保留在 raw 里，由界面折叠展示。
 */
export function proposalView(action: string, preview: string): ProposalView {
  const title = proposalActionLabels[action] ?? '数据变更';
  const data = parseObject(preview);
  // 结构未知（既没有修改前/修改后，也没有说明）时优雅降级成一行摘要，不回落成 JSON。
  if (!data || (!('修改前' in data) && !('修改后' in data) && !('说明' in data)))
    return {
      title,
      summary: '方案已生成，具体内容见下方原始数据。',
      before: [],
      after: [],
      changed: false,
      changedFields: [],
      fallback: true,
      raw: preview,
    };
  const before = fieldsOf(data['修改前']);
  const after = fieldsOf(data['修改后']);
  const note = typeof data['说明'] === 'string' ? data['说明'].trim() : '';
  const labels = changedLabels(before, after);
  const summary =
    note ||
    (labels.length
      ? `共 ${labels.length} 处改动：${labels.slice(0, 4).join('、')}${labels.length > 4 ? ' 等' : ''}`
      : '内容没有变化');
  return {
    title,
    summary,
    before,
    after,
    changed: labels.length > 0,
    changedFields: labels,
    fallback: false,
    raw: preview,
  };
}

/** 执行结果视图：同样只出人话，连战类结果额外给出入口。 */
export function proposalResultView(action: string, result: string): ProposalResultView {
  const data = parseObject(result);
  if (!data)
    return { summary: '执行结果已记录，详情见下方原始数据。', fields: [], raw: result };
  const fields = fieldsOf(data);
  const picked = fields
    .filter((field) => SUMMARY_KEYS.includes(field.label) && field.value)
    .map((field) => field.value);
  const note = typeof data['说明'] === 'string' ? data['说明'].trim() : '';
  const statusText = typeof data['状态'] === 'string' ? data['状态'].trim() : '';
  const rest = picked.filter((value) => value !== statusText);
  const summary =
    note ||
    (statusText
      ? rest.length
        ? `${statusText}：${rest.join(' · ')}`
        : statusText
      : rest.length
        ? `执行完成：${rest.join(' · ')}`
        : '执行完成。');
  const entry = typeof data['入口'] === 'string' ? data['入口'] : '';
  return {
    summary,
    fields,
    link: action === 'battle' && entry.startsWith('/battle') ? { href: entry, label: '进入这局连战' } : undefined,
    raw: result,
  };
}

/** 聊天流里的提案文案：一句话摘要，不出现原始 JSON。 */
export function proposalChatText(action: string, preview: string): string {
  const view = proposalView(action, preview);
  const title = proposalActionLabels[action] ?? '数据变更';
  const suffix =
    action === 'battle'
      ? '请核对候选题，确认后才会创建并进入这一局。'
      : action === 'delete'
        ? '请确认要删除的内容，确认后才会执行删除。'
        : '请核对修改前后内容，确认后才会写入。';
  const summary = view.fallback ? `${title}方案已生成` : view.summary;
  const sentence = /[。！？：]$/.test(summary) ? summary : `${summary}。`;
  return `方案已生成：${sentence}${suffix}`;
}
