// 底部导航的三个常驻入口。图标为自绘标记的 key（src/brand/marks.ts），
// 不使用图标包组件，保持 1.5px 线条笔形一致。
export const navigation = [
  { to: '/', label: 'Sig', icon: 'sig' },
  { to: '/battle', label: '开练', icon: 'battle' },
  { to: '/my', label: '我的', icon: 'me' },
];

/**
 * 详情页入口：没有常驻导航，只能由 ⌘K 或工具卡片进入。
 * 它们不是「常驻入口」，不计入底部三项。
 */
export const pageEntries = [
  { to: '/classic', label: '今日训练' },
  { to: '/problems', label: '错题库' },
  { to: '/contests', label: '比赛复盘' },
  { to: '/knowledge', label: '知识中心' },
  { to: '/growth', label: '成长收藏' },
  { to: '/statistics', label: '训练统计' },
  { to: '/settings', label: '设置与数据' },
  // 记忆与偏好是首页的能力，不再占用首屏按钮位，改为工具化入口。
  { to: '/?memory=1', label: '记忆与偏好' },
];
