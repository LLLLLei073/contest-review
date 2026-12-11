import { expect, type Page } from '@playwright/test';

/**
 * 主题切换助手。
 *
 * 重构后顶栏被删除，主题切换不再有常驻按钮：全局入口是 ⌘K 里的
 * 「切换深浅主题」命令，设置页另有一行弱入口。这里统一走 ⌘K，
 * 与应用内的其它全局能力保持同一入口口径。
 */
export async function toggleTheme(page: Page) {
  await page.keyboard.press('Control+k');
  const option = page.getByRole('option', { name: /切换深浅主题/ });
  await expect(option).toBeVisible();
  await option.click();
  await expect(page.getByRole('dialog', { name: '想从哪里继续？' })).not.toBeVisible();
}
