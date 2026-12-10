import { test } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { Store } from '../../server/store';
import { forceClassicHome } from './helpers/classic';

test.beforeEach(async ({ page }) => {
  await forceClassicHome(page);
});

// 临时视觉排查：宽屏遍历主要页面截图，检查文字贴 panel 边的布局。
const store = new Store(':memory:');
store.activate('layout_audit');
store.enrich(
  'layout_audit',
  [
    { id: 4100, name: 'Round A', startTimeSeconds: 1700000000, durationSeconds: 7200, phase: 'FINISHED', type: 'CF' },
    { id: 4101, name: 'Round B', startTimeSeconds: 1700086400, durationSeconds: 7200, phase: 'FINISHED', type: 'CF' },
  ],
  [{ contestId: 90, contestName: 'Rated', oldRating: 1400, newRating: 1520, rank: 100, ratingUpdateTimeSeconds: 1700100000 }],
  Array.from({ length: 40 }, (_, i) => ({
    contestId: 5000 + i,
    index: 'A',
    name: `Audit ${i}`,
    rating: 900 + (i % 10) * 100,
    tags: i % 2 ? ['dp'] : ['math'],
  })),
);
const backup = store.backup();
store.close();

const routes = [
  '/',
  '/statistics?view=monthly',
  '/statistics',
  '/insights',
  '/contests',
  '/problems',
  '/knowledge',
  '/knowledge?view=tree',
  '/battle',
  '/simulation',
  '/growth',
  '/settings',
  '/settings?view=backup',
  '/settings?view=sync',
  '/?view=program',
];

test('layout audit: full-width screenshots of all main pages at 1920', async ({ page }, info) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  const backupFile = info.outputPath('audit.json');
  writeFileSync(backupFile, JSON.stringify(backup));
  await page.goto('/settings?view=backup');
  await page.getByLabel('选择备份文件').setInputFiles(backupFile);
  await page.getByRole('button', { name: '恢复此备份' }).click();
  await page.getByRole('dialog', { name: '操作确认' }).getByRole('button', { name: '确定' }).click();
  await page.locator('.profile-chip', { hasText: 'layout_audit' }).waitFor();
  for (const route of routes) {
    await page.goto(route);
    await page.waitForTimeout(1200);
    const safe = route.replace(/[/?=]/g, '_');
    await page.screenshot({ path: info.outputPath(`w${safe}.png`), fullPage: false });
  }
});
