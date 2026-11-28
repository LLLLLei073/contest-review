import { test, expect } from '@playwright/test';
import { acceptConfirm } from './helpers/confirm';
import { Store } from '../../server/store';
import { mockCodeforces } from '../browser-fixture';

test('all workbench pages fit three viewports', async ({ page }, info) => {
  test.setTimeout(180000);
  const pages = info.project.name === 'pages';
  const target = (path: string) => (pages ? './#' + path : path);
  const store = new Store(':memory:');
  store.activate('visual_audit');
  for (let i = 0; i < 45; i++)
    store.manualProblem('visual_audit', {
      contestId: 9700 + i,
      index: 'A',
      name: `Audit problem ${i}`,
      rating: 1200,
      tags: ['binary search'],
    });
  store.saveWeeklyGoal({ mode: 'focus', categories: ['搜索与技巧'] });
  store.markRecentChecked('visual_audit');
  const backup = store.backup();
  store.close();
  if (pages) await mockCodeforces(page);
  await page.goto(target('/settings?view=backup'));
  await page
    .getByLabel('选择备份文件')
    .setInputFiles({
      name: 'audit.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(backup)),
    });
  await page.getByRole('button', { name: '恢复此备份' }).click();
  await acceptConfirm(page);
  await expect(page.locator('.profile-chip')).toContainText('visual_audit');
  // 知识图谱已移除（改为技能树），此处仅保留全站三视口溢出审计。
  const routes = [
    '/',
    '/problems',
    '/problems/9700%3AA',
    '/contests',
    '/simulation',
    '/statistics',
    '/knowledge',
    '/growth',
    '/companion',
    '/settings',
  ];
  for (const [index, route] of routes.entries()) {
    await page.goto(target(route));
    await expect(page.locator('h1').first()).toBeVisible();
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 960 });
      for (const theme of ['light', 'dark']) {
        const html = page.locator('html');
        if ((await html.getAttribute('data-theme')) !== theme)
          await page
            .getByRole('button', { name: theme === 'light' ? '切换为明亮模式' : '切换为深色模式' })
            .click();
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth), {
            message: `${route} ${width} ${theme} must not overflow`,
          })
          .toBeLessThanOrEqual(1);
        await page.screenshot({
          path: info.outputPath(`page-${index}-${width}-${theme}.png`),
          fullPage: true,
        });
      }
    }
  }
});
