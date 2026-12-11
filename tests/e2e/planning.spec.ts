import { test, expect } from '@playwright/test';
import { acceptConfirm } from './helpers/confirm';
import { route } from './helpers/navigate';
import { toggleTheme } from './helpers/theme';
import { Store } from '../../server/store';
test('offline-capable learning path and budget plan preview, apply, replace and revert preserve today', async ({
  page,
}, info) => {
  const store = new Store(':memory:');
  store.activate('planning_browser');
  store.enrich(
    'planning_browser',
    [],
    [],
    Array.from({ length: 24 }, (_, i) => ({
      contestId: 6500 + i,
      index: 'A',
      name: `Planning ${i}`,
      rating: 1100,
      tags: i % 3 ? ['implementation'] : ['binary search'],
    })),
  );
  const tomorrow = new Date(Date.now() + 86400000);
  store.saveWeeklyGoal({ mode: 'focus', categories: ['实现与模拟'] });
  store.saveWeeklyGoal({ mode: 'focus', categories: ['实现与模拟'] }, tomorrow);
  store.combinedTrainingDay();
  store.markRecentChecked('planning_browser');
  const backup = store.backup();
  store.close();
  const base = info.project.name === 'pages' ? './#/' : '/';
  await page.goto(base + 'settings?view=backup');
  await page.getByLabel('选择备份文件').setInputFiles({
    name: 'planning.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await page.getByRole('button', { name: '恢复此备份' }).click();
  await acceptConfirm(page);
  await expect(page.locator('.profile-chip')).toContainText('planning_browser');
  await page.goto(route(info.project.name === 'pages', '/classic'));
  // 今日题单为异步渲染，落定后再记录基线，否则会捕获到空列表。
  await expect
    .poll(() => page.locator('.daily-panel').nth(1).locator('.daily-task strong').count())
    .toBeGreaterThan(0);
  const original = await page.locator('.daily-panel').nth(1).locator('.daily-task strong').allTextContents();
  await page.getByRole('button', { name: '计划', exact: true }).click();
  // 目标知识点在「高级」折叠内，展开后勾选。
  const directionCard = page.locator('.planning-options');
  await directionCard.locator('.advanced-targets summary').click();
  const knowledgeChoices = page.locator('.knowledge-choices:not(.goal-choices)');
  await knowledgeChoices.getByLabel('实现与模拟', { exact: true }).check();
  await knowledgeChoices.getByLabel('二分答案', { exact: true }).check();
  // 领域默认从周目标同步（实现与模拟）；一次保存同时写偏好与领域。
  await directionCard.getByRole('button', { name: /保存学习方向/ }).click();
  await expect(page.locator('.path-steps>li')).toHaveCount(2);
  await expect(page.locator('.path-steps>li').first()).toContainText('实现与模拟');
  await page.getByLabel('每天可用时间').selectOption('15');
  await page.getByRole('button', { name: '预览未来计划', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('至少需要 70 分钟');
  await expect(page.getByRole('button', { name: '确认采用此计划' })).toBeDisabled();
  await page.getByLabel('每天可用时间').selectOption('90');
  await page.getByRole('button', { name: '预览未来计划', exact: true }).click();
  await expect(page.getByRole('button', { name: '确认采用此计划' })).toBeEnabled();
  const selected = await page.locator('.planned-tasks strong').allTextContents();
  expect(selected).toHaveLength(2);
  await page.getByRole('button', { name: '换一道并重新校验' }).first().click();
  await expect.poll(() => page.locator('.planned-tasks strong').allTextContents()).not.toContain(selected[0]);
  await page.getByRole('button', { name: '确认采用此计划' }).click();
  await expect(page.getByRole('button', { name: '撤回此计划' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('learning-path-plan-desktop.png'), fullPage: true });
  await page.getByRole('button', { name: '撤回此计划' }).click();
  await expect(page.getByRole('status').filter({ hasText: '已恢复变更前的安排' })).toBeVisible();
  await page.getByRole('button', { name: '今日题单', exact: true }).click();
  await expect
    .poll(() => page.locator('.daily-panel').nth(1).locator('.daily-task strong').allTextContents())
    .toEqual(original);
  await page.getByRole('button', { name: '计划', exact: true }).click();
  await page.reload();
  await expect(page.locator('.path-steps>li')).toHaveCount(2);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await toggleTheme(page);
  await page.screenshot({ path: info.outputPath('learning-path-dark-mobile.png'), fullPage: true });
});

test('contest performance observations surface in the plan workspace and upsolve enters previews', async ({
  page,
}, info) => {
  const store = new Store(':memory:');
  store.activate('perf_planner');
  store.enrich(
    'perf_planner',
    [],
    [],
    Array.from({ length: 12 }, (_, i) => ({
      contestId: 7500 + i,
      index: 'A',
      name: `Pool ${i}`,
      rating: 1100,
      tags: ['implementation'],
    })),
  );
  const tomorrow = new Date(Date.now() + 86400000);
  store.saveWeeklyGoal({ mode: 'focus', categories: ['实现与模拟'] });
  store.saveWeeklyGoal({ mode: 'focus', categories: ['实现与模拟'] }, tomorrow);
  store.combinedTrainingDay();
  store.markRecentChecked('perf_planner');
  const start = Math.floor(Date.now() / 1000) - 3 * 86400;
  store.put('contests', 'perf_planner', '9001', {
    id: 9001,
    name: 'Performance Round (Div. 2)',
    type: 'CF',
    phase: 'FINISHED',
    durationSeconds: 7200,
    startTimeSeconds: start,
    rating: {
      contestId: 9001,
      contestName: 'Performance Round',
      handle: 'perf_planner',
      oldRating: 1200,
      newRating: 1241,
      rank: 4000,
      ratingUpdateTimeSeconds: start + 8100,
    },
  });
  const sub = (id: number, index: string, name: string, verdict: string, offset: number, rating?: number) => ({
    id,
    contestId: 9001,
    creationTimeSeconds: start + offset,
    problem: { contestId: 9001, index, name, rating, tags: ['dp'] },
    verdict,
    programmingLanguage: 'C++',
    author: { participantType: 'CONTESTANT' },
  });
  // 走生产同款 ingest：同步提交的同时建立关联题目行，备份恢复校验要求题目齐全。
  store.ingest('perf_planner', [
    sub(1, 'A', 'Warmup', 'OK', 300, 800),
    sub(2, 'B', 'Midsolve', 'OK', 1500, 1500),
    sub(3, 'D', 'Frontier Miss', 'WRONG_ANSWER', 3600, 1900),
    sub(4, 'D', 'Frontier Miss', 'TIME_LIMIT_EXCEEDED', 5400, 1900),
  ]);
  const backup = store.backup();
  store.close();
  const base = info.project.name === 'pages' ? './#/' : '/';
  await page.goto(base + 'settings?view=backup');
  await page.getByLabel('选择备份文件').setInputFiles({
    name: 'performance.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await page.getByRole('button', { name: '恢复此备份' }).click();
  await acceptConfirm(page);
  await expect(page.locator('.profile-chip')).toContainText('perf_planner');
  await page.goto(route(info.project.name === 'pages', '/classic'));
  await page.getByRole('button', { name: '计划', exact: true }).click();
  const perf = page.locator('.planning-performance');
  await expect(perf.locator('summary')).toContainText('赛时表现观察');
  await expect(perf.locator('summary')).toContainText('+41');
  await perf.locator('summary').click();
  await expect(perf).toContainText('赛时未 AC · 补题队列');
  await expect(perf.getByRole('link', { name: 'D「Frontier Miss」' })).toBeVisible();
  await expect(perf).toContainText('预览优先补题');
  await expect(perf).toContainText('上探 100');
  await page.screenshot({ path: info.outputPath('plan-performance-desktop.png'), fullPage: true });
  await page.getByLabel('每天可用时间').selectOption('90');
  await page.getByRole('button', { name: '预览未来计划', exact: true }).click();
  await expect(page.getByRole('button', { name: '确认采用此计划' })).toBeEnabled();
  // 前沿题经错题本进入复习通道并带上赛时证据，优先级高于普通复习。
  await expect(page.locator('.planned-tasks')).toContainText('9001:D');
  await expect(page.locator('.planned-tasks')).toContainText('赛时未 AC');
});
