import { test, expect } from '@playwright/test';
import { acceptConfirm } from './helpers/confirm';
import { route } from './helpers/navigate';
import { Store } from '../../server/store';
import type { CFSubmission } from '../../shared/domain';

test('weekly goal, recommendation, upsolve, statistics and CF simulation survive browser navigation', async ({
  page,
}, info) => {
  const store = new Store(':memory:');
  store.activate('weekly_tester');
  const submission: CFSubmission = {
    id: 41001,
    contestId: 4100,
    creationTimeSeconds: 1700000100,
    problem: { contestId: 4100, index: 'A', name: 'Old A', rating: 1100, tags: ['math'] },
    verdict: 'WRONG_ANSWER',
    programmingLanguage: 'C++',
    author: { participantType: 'CONTESTANT' },
  };
  store.ingest('weekly_tester', [submission]);
  store.enrich(
    'weekly_tester',
    [
      {
        id: 4100,
        name: 'Weekly Fixture Round',
        startTimeSeconds: 1700000000,
        durationSeconds: 7200,
        phase: 'FINISHED',
        type: 'CF',
      },
    ],
    [],
    [
      submission.problem,
      { contestId: 4100, index: 'B', name: 'Old B', rating: 1200, tags: ['dp'] },
      ...Array.from({ length: 12 }, (_, i) => ({
        contestId: 4200 + i,
        index: 'A',
        name: `Fresh ${i}`,
        rating: i % 4 < 2 ? 1000 + (i % 2) * 100 : 1500 + (i % 2) * 100,
        tags: i < 5 ? ['math'] : ['dp'],
      })),
    ],
  );
  const backup = store.backup();
  store.close();
  const base = info.project.name === 'pages' ? './#/' : '/';
  await page.goto(base + 'settings');
  await page.getByRole('button', { name: '备份与恢复' }).first().click();
  await page.getByLabel('选择备份文件').setInputFiles({
    name: 'weekly.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await page.getByRole('button', { name: '恢复此备份' }).click();
  await acceptConfirm(page);
  await expect(page.locator('.profile-chip')).toContainText('weekly_tester');
  await page.goto(route(info.project.name === 'pages', '/classic'));
  await expect(page.getByText('请选择本周方向')).toBeVisible();
  await expect(page.locator('.daily-panel').nth(1).locator('.daily-task')).toHaveCount(0);
  // 学习方向在计划工作台设定（唯一方向入口，一次保存同时写偏好与领域）。
  await page.getByRole('button', { name: '计划', exact: true }).click();
  const directionCard = page.locator('.planning-options');
  await expect(directionCard).toBeVisible();
  await directionCard.locator('.goal-choices').getByRole('checkbox', { name: '数学' }).check();
  await directionCard.getByRole('button', { name: /保存学习方向/ }).click();
  await page.getByRole('button', { name: '今日题单', exact: true }).click();
  // 新知栏 6–10 题，具体数量随环境可用候选浮动，只锁区间。
  const newLane = page.locator('.daily-panel').nth(1).locator('.daily-task');
  await expect
    .poll(() => newLane.count(), { timeout: 10000 })
    .toBeGreaterThanOrEqual(6);
  await expect.poll(() => newLane.count(), { timeout: 5000 }).toBeLessThanOrEqual(10);
  await page.locator('.recommendation-detail summary').first().click();
  await expect(page.locator('.recommendation-detail').first().locator('p').first()).toContainText('本周目标');
  // 新知栏现为 6–10 题，折叠预算随题量伸缩，仅拦截布局爆炸。
  const taskCount = await page.locator('.daily-panel').nth(1).locator('.daily-task').count();
  expect(
    (await page.locator('.daily-panel').nth(1).locator('.daily-task').last().boundingBox())!.y,
  ).toBeLessThan(400 + taskCount * 120);
  await page.screenshot({ path: info.outputPath('weekly-dashboard-desktop.png'), fullPage: true });
  await page.goto(route(info.project.name === 'pages', '/contests'));
  await page
    .getByRole('button', { name: /Weekly Fixture Round/ })
    .first()
    .click();
  await page.getByRole('button', { name: '未 AC 题加入补题清单' }).click();
  // 等应用自己的完成信号再跳页：浏览器存储模式下补题写入要落盘后才算完成，
  // 提示出现即代表写入已提交（workflow.spec.ts 的「保存比赛复盘」同样等提示）。
  await expect(page.getByText(/已将 \d+ 道未 AC 题加入补题清单/).first()).toBeVisible();
  await page.goto('/insights');
  await page.goto(route(info.project.name === 'pages', '/statistics'));
  await expect(page.locator('.statistics-metrics')).toBeVisible();
  expect((await page.locator('.statistics-mastery').boundingBox())!.y).toBeLessThan(1000);
  await page.goto(route(info.project.name === 'pages', '/contests'));
  await page.getByRole('button', { name: /赛后补题/ }).click();
  await expect(page.getByRole('heading', { name: '赛后补题清单' })).toBeVisible();
  await expect(page.getByText('Old B', { exact: true })).toBeVisible();
  await page.goto(route(info.project.name === 'pages', '/settings'));
  await page.getByRole('button', { name: '同步状态' }).click();
  await expect(page.getByRole('heading', { name: '数据健康' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('weekly-statistics-desktop.png'), fullPage: true });
  await page.goto(route(info.project.name === 'pages', '/contests'));
  await page.getByRole('button', { name: 'CF 模拟赛', exact: true }).click();
  await page.getByLabel('搜索模拟赛').fill('Weekly Fixture');
  await page.getByRole('button', { name: /Weekly Fixture Round · #4100/ }).click();
  await expect(page.getByText(/剩余 \d+:/)).toBeVisible();
  await page.getByRole('button', { name: '手记 AC' }).first().click();
  await page.locator('.report-deep-dive summary').click();
  await expect(page.locator('.report-deep-dive .upsolve-row').filter({ hasText: '手动记录' })).toBeVisible();
  await page.reload();
  await page.locator('.report-deep-dive summary').click();
  await expect(page.locator('.report-deep-dive .upsolve-row').filter({ hasText: '手动记录' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  // 详情页没有常驻底部导航：窄屏下的入口由 ⌘K 承担。
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('option', { name: /^设置与数据/ })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('weekly-simulation-mobile.png'), fullPage: true });
});

test('plan workspace goal editor keeps today fixed until saved and supports failure, focus and balanced modes', async ({
  page,
}, info) => {
  const store = new Store(':memory:');
  store.activate('goal_scene_tester');
  store.enrich(
    'goal_scene_tester',
    [],
    [],
    Array.from({ length: 24 }, (_, index) => ({
      contestId: 5200 + index,
      index: 'A',
      name: `Goal Scene ${index}`,
      rating: index % 4 < 2 ? 1000 + (index % 2) * 100 : 1500 + (index % 2) * 100,
      tags: index % 8 < 4 ? ['math'] : ['dp'],
    })),
  );
  const backup = store.backup();
  store.close();
  await page.goto(info.project.name === 'pages' ? './#/settings' : '/settings');
  await page.getByRole('button', { name: '备份与恢复' }).first().click();
  await page.getByLabel('选择备份文件').setInputFiles({
    name: 'goal-scene.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await page.getByRole('button', { name: '恢复此备份' }).click();
  await acceptConfirm(page);
  await expect(page.locator('.profile-chip')).toContainText('goal_scene_tester');
  await page.goto(route(info.project.name === 'pages', '/classic'));
  await page.getByRole('button', { name: '计划', exact: true }).click();
  const directionCard = page.locator('.planning-options');
  await expect(directionCard).toBeVisible();
  // 未选领域时保存按钮禁用（CF 账号）；生效周可选本周与未来四周。
  const saveButton = directionCard.getByRole('button', { name: /保存学习方向/ });
  await expect(saveButton).toBeDisabled();
  const scopeSelect = directionCard.getByRole('combobox').first();
  await expect(scopeSelect.locator('option')).toHaveCount(5);
  // 拦截领域保存请求模拟失败：错误就地展示，偏好已保存、草稿保留。
  if (info.project.name !== 'pages') {
    await directionCard.locator('.goal-choices').getByRole('checkbox', { name: '数学' }).check();
    await page.route('**/api/planning/goal', (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: '暂时不可用' }),
      }),
    );
    await saveButton.click();
    await expect(page.locator('.planning-workspace .alert').first()).toContainText('暂时不可用');
    await page.unroute('**/api/planning/goal');
    await saveButton.click();
  } else {
    await directionCard.locator('.goal-choices').getByRole('checkbox', { name: '数学' }).check();
    await saveButton.click();
  }
  await expect(directionCard).toContainText('专注 · 数学');
  // 保存后回到今日题单：新知栏 6–10 题；今日已有安排保持固定。
  await page.getByRole('button', { name: '今日题单', exact: true }).click();
  await expect
    .poll(() => page.locator('.daily-panel').nth(1).locator('.daily-task').count(), { timeout: 10000 })
    .toBeGreaterThanOrEqual(6);
  const original = await page.locator('.daily-panel').nth(1).locator('.daily-task strong').allTextContents();

  // 「调整目标」入口跳计划工作台；改为均衡（数学+动态规划）后今日题单不变。
  await page.getByRole('link', { name: '调整目标' }).click();
  await expect(directionCard).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: info.outputPath('goal-editor-mobile.png'), fullPage: true });
  await directionCard.locator('.goal-choices').getByRole('checkbox', { name: '动态规划' }).check();
  const balancedSave = directionCard.getByRole('button', { name: /保存学习方向/ });
  await balancedSave.click();
  await page.getByRole('button', { name: '今日题单', exact: true }).click();
  await expect(page.locator('.weekly-goal')).toContainText('均衡');
  await expect
    .poll(() => page.locator('.daily-panel').nth(1).locator('.daily-task strong').allTextContents())
    .toEqual(original);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
