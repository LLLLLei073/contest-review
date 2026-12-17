/**
 * 自绘图标的唯一数据源。
 *
 * 统一笔形：1.5px 描边、圆头圆角、无填充、单色（currentColor 随主题）。
 * 每个图标是一组 path（`d` 字符串），渲染时拼成同一个 <svg>。
 * 24×24 网格；线条图标不使用 <circle> 等元素，保证 stroke 行为一致。
 */
export const MARK_VIEWBOX = '0 0 24 24';
export const MARK_STROKE = 1.5;

/** 品牌标记：一笔开口圆弧 + 一大一小两点星芒。 */
export const brandMark: string[] = [
  'M6.2 17.8a7.2 7.2 0 1 1 5.4-5.4',
  'M18 2.6l1.15 2.75L21.9 6.5 19.15 7.65 18 10.4 16.85 7.65 14.1 6.5 16.85 5.35z',
  'M20.5 11.6l.7 1.7 1.7.7-1.7.7-.7 1.7-.7-1.7-1.7-.7 1.7-.7z',
];

/** 对话页 AI 消息标记：主标记的简化形（弧 + 一点）。 */
export const aiMark: string[] = [
  'M6.5 15.5a6.6 6.6 0 1 1 4.2-4.2',
  'M18.4 4.6l.85 2 2 .85-2 .85-.85 2-.85-2-2-.85 2-.85z',
];

/** 底部导航三枚：今日日历、错题书签、我的轮廓。 */
export const navMarks: Record<'today' | 'problems' | 'me', string[]> = {
  today: [
    'M5 6.2h14a1.6 1.6 0 0 1 1.6 1.6v10.4a1.6 1.6 0 0 1-1.6 1.6H5a1.6 1.6 0 0 1-1.6-1.6V7.8A1.6 1.6 0 0 1 5 6.2z',
    'M3.4 10.4h17.2',
    'M7.8 3.8v4.2',
    'M16.2 3.8v4.2',
    'M8.4 14.4l2.2 2.2 4.6-4.6',
  ],
  problems: ['M6.5 4h11a1.5 1.5 0 0 1 1.5 1.5V20l-7-4-7 4V5.5A1.5 1.5 0 0 1 6.5 4z', 'M9 8.5h6'],
  me: ['M15.6 8.2a3.6 3.6 0 1 1-7.2 0a3.6 3.6 0 1 1 7.2 0', 'M4.8 20.2a7.6 7.6 0 0 1 14.4 0'],
};

export type MarkKey = keyof typeof navMarks;

/** 按 key 取图标数据；未知 key 退回品牌标记。 */
export function markPaths(key: string): string[] {
  if (key === 'brand') return brandMark;
  if (key === 'ai') return aiMark;
  const mark = navMarks[key as MarkKey];
  return mark ?? brandMark;
}
