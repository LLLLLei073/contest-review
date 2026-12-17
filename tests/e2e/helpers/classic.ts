import type { Page } from '@playwright/test';

/**
 * 首页不再分经典 / 对话两种模式，无需初始化脚本。
 *
 * M2 起 `/` 是星澪对话与日历首页，今日训练工作台在 `/today`；
 * `/classic` 与旧 `/?view=` 参数仍保留重定向，兼容既有 spec 的深链。
 * 保留这个空实现只为兼容既有 spec 的调用，新用例请直接导航。
 */
export async function forceClassicHome(_page: Page) {
  /* 首页不再分经典 / 对话两种模式，无需初始化脚本。 */
}
