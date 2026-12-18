import { test, expect } from '@playwright/test';
import { toggleTheme } from './helpers/theme';

test('workspace appearance persists and command search supports keyboard, focus and mobile navigation', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  await page.goto(pages ? './#/settings?view=backup' : '/settings?view=backup');
  await expect(page.getByRole('heading', { name: '备份与恢复' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'AI 助手配置' })).toBeHidden();
  await page.getByRole('button', { name: '账号连接', exact: true }).click();
  await expect(page.getByRole('heading', { name: '备份与恢复' })).toBeHidden();
  await expect(page.getByRole('heading', { name: 'AI 助手配置' })).toBeHidden();
  await page.getByRole('button', { name: '备份与恢复', exact: true }).click();
  await page.goto(pages ? './#/contests' : '/contests');
  await expect(page.getByRole('heading', { name: '赛后补题清单' })).toBeHidden();
  await page.getByRole('button', { name: /赛后补题/ }).click();
  await expect(page.getByRole('heading', { name: '赛后补题清单' })).toBeVisible();
  await page.getByRole('button', { name: '比赛报告', exact: true }).click();
  await expect(page.getByRole('heading', { name: '赛后补题清单' })).toBeHidden();
  await page.goto(pages ? './#/today' : '/today');
  await page.getByRole('button', { name: '计划', exact: true }).click();
  await expect(page.locator('.planning-workspace')).toBeVisible();
  await page.getByRole('button', { name: '今日题单', exact: true }).click();
  await expect(page.locator('.planning-workspace')).toBeHidden();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await toggleTheme(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await toggleTheme(page);
  // 顶部触发器已删除：⌘K 是唯一入口。
  await page.keyboard.press('Control+k');
  const search = page.getByRole('combobox', { name: '搜索页面、题目与知识点' });
  await expect(search).toBeFocused();
  await search.fill('没有这个操作');
  await expect(page.getByText('没有匹配的结果，试试题号、算法名或页面名。')).toBeVisible();
  await search.press('Escape');
  await expect(page.getByRole('dialog', { name: '想从哪里继续？' })).not.toBeVisible();
  await page.keyboard.press('Control+k');
  await search.fill('错题库');
  await search.press('Enter');
  await expect(page.getByRole('heading', { name: /^错题库/, level: 1 })).toBeVisible();
  await expect(page.getByRole('dialog', { name: '想从哪里继续？' })).not.toBeVisible();
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 960 });
    // 错题库是二级入口（从连战页、我的页与 ⌘K 直达），不再占底部导航。
    await expect(page.locator('.tab-bar')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`workbench-light-${width}.png`), fullPage: true });
  }
  // 非主循环页面（比赛复盘）没有底部导航。
  await page.goto(pages ? './#/contests' : '/contests');
  await expect(page.locator('.tab-bar a')).toHaveCount(0);
  await page.goto(pages ? './#/' : '/');
  await expect(page.locator('.tab-bar a')).toHaveCount(3);
  await page.keyboard.press('Control+k');
  // 「备份」在 ⌘K 里同时命中「导出备份记录」命令与「设置与数据」页面入口；
  // 这里验证页面入口可达（命令入口由 sigma-surface 单独验收）。
  await search.fill('设置与数据');
  await search.press('Enter');
  await expect(page).toHaveURL(/settings/);
  await page.getByRole('button', { name: '备份与恢复' }).first().click();
  await expect(page.getByRole('heading', { name: '备份与恢复' })).toBeVisible();
  await toggleTheme(page);
  await page.screenshot({ path: info.outputPath('workbench-dark-390.png'), fullPage: true });
});
