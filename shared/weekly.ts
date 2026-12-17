import { z } from 'zod';
import {
  categories,
  categoryNames,
  chooseNewProblems,
  type Catalog,
  type CategoryName,
  type DifficultyBand,
  type MasteryArea,
} from './training.js';

export const weeklyGoalSchema = z
  .object({
    week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    mode: z.enum(['focus', 'balanced']),
    categories: z.array(z.enum(categoryNames)).min(1).max(8),
    updatedAt: z.string().datetime(),
  })
  .refine((value) => value.mode !== 'focus' || value.categories.length === 1, '专注模式只能选择一个领域')
  .refine((value) => value.mode !== 'balanced' || value.categories.length >= 2, '均衡模式至少选择两个领域');
export type WeeklyGoal = z.infer<typeof weeklyGoalSchema>;

export function weekStart(date: Date): string {
  const day = new Date(date.getTime() + 8 * 3600000);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

/**
 * 领域别名：用户在对话里常说「图论」「DP」「贪心」，
 * 统一归一到八个训练领域，避免模型因为措辞不同而生成失败。
 */
const categoryAliases: Record<string, CategoryName> = {
  图论: '图与树',
  图: '图与树',
  树: '图与树',
  树论: '图与树',
  图与树: '图与树',
  graphs: '图与树',
  trees: '图与树',
  dp: '动态规划',
  动规: '动态规划',
  动态规划: '动态规划',
  'dynamic programming': '动态规划',
  贪心: '贪心与构造',
  构造: '贪心与构造',
  贪心与构造: '贪心与构造',
  greedy: '贪心与构造',
  数学: '数学',
  数论: '数学',
  组合数学: '数学',
  math: '数学',
  数据结构: '数据结构',
  字符串: '字符串',
  搜索: '搜索与技巧',
  搜索与技巧: '搜索与技巧',
  模拟: '实现与模拟',
  实现: '实现与模拟',
  实现与模拟: '实现与模拟',
};

export function normalizeCategoryName(value: string): CategoryName | null {
  const text = value.trim();
  if (!text) return null;
  if ((categoryNames as readonly string[]).includes(text)) return text as CategoryName;
  return categoryAliases[text] ?? categoryAliases[text.toLowerCase()] ?? null;
}

/**
 * 把对话里的周目标输入归一成合法 WeeklyGoal：
 * 支持别名、单字符串、缺省 mode（单领域→focus，多领域→balanced）。
 */
export function normalizeWeeklyGoalInput(input: unknown, now = new Date()): WeeklyGoal {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('周目标需要是一个对象，例如 {"mode":"focus","categories":["图论"]}');
  const raw = input as Record<string, unknown>;
  const list = Array.isArray(raw.categories)
    ? raw.categories
    : typeof raw.categories === 'string'
      ? [raw.categories]
      : typeof raw.category === 'string'
        ? [raw.category]
        : [];
  if (!list.length)
    throw new Error(`请至少选择一个训练领域：${categoryNames.join('、')}`);
  const seen = new Set<CategoryName>();
  for (const item of list) {
    if (typeof item !== 'string' || !item.trim())
      throw new Error(`训练领域需要是文字：${categoryNames.join('、')}`);
    const name = normalizeCategoryName(item);
    if (!name)
      throw new Error(`未识别的训练领域「${item}」；可选：${categoryNames.join('、')}`);
    seen.add(name);
  }
  const categories = [...seen];
  const requestedMode = raw.mode;
  if (requestedMode !== undefined && requestedMode !== 'focus' && requestedMode !== 'balanced')
    throw new Error('周目标模式只能是 focus（专注）或 balanced（均衡）');
  const mode = requestedMode ?? (categories.length === 1 ? 'focus' : 'balanced');
  if (mode === 'focus' && categories.length !== 1)
    throw new Error('专注模式只能选择一个领域；多个领域请使用均衡模式（mode: balanced）');
  if (mode === 'balanced' && categories.length < 2)
    throw new Error('均衡模式至少选择两个领域；只练一个领域请使用专注模式（mode: focus）');
  return weeklyGoalSchema.parse({
    week: weekStart(now),
    mode,
    categories,
    updatedAt: now.toISOString(),
  });
}

function hash(value: string): number {
  let n = 2166136261;
  for (const char of value) n = Math.imul(n ^ char.charCodeAt(0), 16777619);
  return n >>> 0;
}

export interface PickResult {
  keys: string[];
  reasons: Record<string, string>;
  goalCount: number;
  shortage: string | null;
}
export function chooseWeeklyProblems(
  catalog: Catalog['problems'],
  blocked: Set<string>,
  mastery: MasteryArea[],
  difficulty: DifficultyBand,
  date: string,
  goal: WeeklyGoal,
  priorCoverage: Record<string, number> = {},
  count = 8,
  weak?: Map<string, number>,
): PickResult {
  const available = catalog.filter(
    (p) =>
      !blocked.has(p.key) &&
      p.rating !== null &&
      p.rating >= difficulty.minimum &&
      p.rating <= difficulty.maximum,
  );
  const scores = new Map(mastery.map((a) => [a.name, a.score]));
  const order = (a: Catalog['problems'][number], b: Catalog['problems'][number]) =>
    Math.abs(a.rating! - difficulty.preferred) - Math.abs(b.rating! - difficulty.preferred) ||
    hash(`${date}:${a.key}`) - hash(`${date}:${b.key}`) ||
    a.key.localeCompare(b.key);
  const keys: string[] = [];
  const reasons: Record<string, string> = {};
  const used = new Set(blocked);
  let goalCount = 0;
  for (let i = 0; i < 2; i++) {
    const eligible = available.filter(
      (p) => !used.has(p.key) && categories(p.tags).some((c) => goal.categories.includes(c)),
    );
    if (!eligible.length) break;
    const category = [...goal.categories].sort(
      (a, b) =>
        (priorCoverage[a] ?? 0) - (priorCoverage[b] ?? 0) ||
        (scores.get(a) ?? 50) - (scores.get(b) ?? 50) ||
        a.localeCompare(b),
    )[0];
    const selected =
      eligible.filter((p) => categories(p.tags).includes(category)).sort(order)[0] ?? eligible.sort(order)[0];
    const matched = categories(selected.tags).filter((c) => goal.categories.includes(c));
    keys.push(selected.key);
    used.add(selected.key);
    goalCount++;
    for (const c of matched) priorCoverage[c] = (priorCoverage[c] ?? 0) + 1;
    reasons[selected.key] =
      `本周目标：${matched.join('、')}；${difficulty.basis}，推荐区间 ${difficulty.minimum}–${difficulty.maximum}，本题难度 ${selected.rating}`;
  }
  const byKey = new Map(available.map((p) => [p.key, p]));
  for (const key of chooseNewProblems(catalog, new Set(used), mastery, difficulty, date, count, weak).slice(
    0,
    Math.max(0, count - keys.length),
  )) {
    const selected = byKey.get(key)!;
    keys.push(key);
    const weak = categories(selected.tags).sort((a, b) => (scores.get(a) ?? 50) - (scores.get(b) ?? 50))[0];
    reasons[key] =
      `薄弱领域：${weak}（掌握度 ${scores.get(weak) ?? 50}）；${difficulty.basis}，推荐区间 ${difficulty.minimum}–${difficulty.maximum}，本题难度 ${selected.rating}`;
  }
  return {
    keys,
    reasons,
    goalCount,
    shortage:
      goalCount < 2
        ? `本周目标领域在难度 ${difficulty.minimum}–${difficulty.maximum} 内仅找到 ${goalCount} 道未做过的有难度题`
        : keys.length < count
          ? `难度 ${difficulty.minimum}–${difficulty.maximum} 内仅找到 ${keys.length} 道未做过的有难度题`
          : null,
  };
}
