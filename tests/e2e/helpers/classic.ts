import type { Page } from '@playwright/test';

/**
 * 首页恒为「今日训练」，不再需要固定经典模式。
 *
 * M1 起 `/` 始终挂载 Dashboard；星澪教练迁到 `/coach`。
 * 保留这个空实现只为兼容既有 spec 的调用，新用例请直接导航。
 */
export async function forceClassicHome(_page: Page) {
  /* 首页不再分经典 / 对话两种模式，无需初始化脚本。 */
}
