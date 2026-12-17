// 底部导航的三个常驻入口，对应主循环：今日训练 → 错题本 → 我的。
// 图标为自绘标记的 key（src/brand/marks.ts），不使用图标包组件，保持 1.5px 线条笔形一致。
export const navigation = [
  { to: '/', label: '今日', icon: 'today' },
  { to: '/problems', label: '错题', icon: 'problems' },
  { to: '/my', label: '我的', icon: 'me' },
];

/**
 * 二级入口：不在底部导航里，可从「我的」页、⌘K 或工具卡片进入。
 * 它们不是「常驻入口」，不计入底部三项。
 */
export const pageEntries = [
  { to: '/', label: '今日训练' },
  { to: '/problems', label: '错题库' },
  { to: '/contests', label: '比赛复盘' },
  { to: '/coach', label: '星澪教练' },
  { to: '/statistics', label: '训练统计' },
  { to: '/insights', label: '数据中心' },
  { to: '/knowledge', label: '知识中心' },
  { to: '/growth', label: '成长收藏' },
  { to: '/battle', label: '知识点连战' },
  { to: '/settings', label: '设置与数据' },
  // 记忆与偏好是星澪教练页的能力，不占首屏按钮位，改为工具化入口。
  { to: '/coach?memory=1', label: '记忆与偏好' },
];
