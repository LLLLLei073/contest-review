import type { Page } from '@playwright/test';

/**
 * 应用内导航助手。
 *
 * 重构后没有常驻侧栏：详情页只能由 ⌘K 或工具卡片进入。
 * 因此既有 e2e 里「点侧栏链接」一律改为直接路由跳转，
 * 保持被测的业务流程不变，只是不再依赖已删除的导航结构。
 */

/** 目标路径：浏览器端是 history 路由，Pages 端是 hash 路由。 */
export function route(pages: boolean, path: string): string {
  return pages ? './#' + path : path;
}

/** 直接跳转到某个路由。 */
export async function goto(page: Page, pages: boolean, path: string): Promise<void> {
  await page.goto(route(pages, path));
}

/** 详情页入口路径。 */
export const pageRoutes = {
  classic: '/classic',
  problems: '/problems',
  contests: '/contests',
  knowledge: '/knowledge',
  growth: '/growth',
  statistics: '/statistics',
  insights: '/insights',
  settings: '/settings',
  my: '/my',
  battle: '/battle',
  home: '/',
} as const;
