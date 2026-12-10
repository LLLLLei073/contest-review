import type { Page } from '@playwright/test';

/**
 * 固定首页为经典模式。
 *
 * 首页现在是 Agent 对话页（检测到 AI 与账号时自动进入对话模式）。
 * 断言经典训练台的用例显式固定为经典模式，避免受其它用例留下的
 * AI 配置影响；对话模式的用例请改用 agent-home.spec.ts。
 */
export async function forceClassicHome(page: Page) {
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem('contest-review:home-mode', 'classic');
    } catch {
      /* 隐私模式下不可写：仅影响该次会话 */
    }
  });
}
