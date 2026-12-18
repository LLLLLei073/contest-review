import { test, expect } from '@playwright/test';
import { mockCodeforces } from '../browser-fixture';
import { route } from './helpers/navigate';

test.beforeEach(async ({ page }, testInfo) => {
  if (testInfo.project.name === 'pages') await mockCodeforces(page);
  else {
    // Other flows share the fixture server and may have started an asynchronous report.
    await expect
      .poll(
        async () => {
          const response = await page.request.get('/api/contests/2000/analysis');
          const data = await response.json();
          return data.task?.status !== 'running';
        },
        { timeout: 20000 },
      )
      .toBe(true);
    // Navigation tests must not start another profile's automatic AtCoder network sync.
    await page.route('**/api/training/recent', (route) =>
      route.fulfill({ json: { checkedAt: new Date().toISOString(), error: null } }),
    );
  }
});

test('navigation spring, chart endpoint and reduced-motion fallback', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const pages = testInfo.project.name === 'pages';
  await page.goto(pages ? './#/' : '/');
  // 侧栏已删除：常驻入口只剩底部三段，指示条改为 .tab-indicator。
  const indicator = page.locator('.tab-indicator');
  const active = page.locator('.tab-bar a.active');
  await expect(indicator).toBeVisible();
  await expect
    .poll(async () => {
      const marker = await indicator.boundingBox();
      const link = await active.boundingBox();
      return marker && link ? Math.abs(marker.x - link.x) : 100;
    })
    .toBeLessThan(2);
  await page.locator('.tab-bar').getByRole('link', { name: '连战' }).click();
  await expect
    .poll(async () => {
      const marker = await indicator.boundingBox();
      const link = await active.boundingBox();
      return marker && link ? Math.abs(marker.x - link.x) : 100;
    })
    .toBeLessThan(2);
  await page.locator('.tab-bar').getByRole('link', { name: '我的' }).click();
  await expect
    .poll(async () => {
      const marker = await indicator.boundingBox();
      const link = await active.boundingBox();
      return marker && link ? Math.abs(marker.x - link.x) : 100;
    })
    .toBeLessThan(2);

  await page.goto(pages ? './#/settings?view=accounts' : '/settings?view=accounts');
  await page.getByLabel('Codeforces Handle').fill(`motion_tester_${testInfo.repeatEachIndex}`);
  await page.getByRole('button', { name: '绑定用户名' }).click();
  await expect(page.locator('.profile-chip')).toContainText(`motion_tester_${testInfo.repeatEachIndex}`);
  await expect(page.getByRole('button', { name: '绑定用户名' })).toBeEnabled();
  await page.getByRole('button', { name: '同步状态' }).click();
  await page.getByRole('button', { name: '开始首次同步' }).click();
  await expect(page.getByText('同步完成', { exact: true })).toBeVisible({ timeout: 20000 });
  await page.goto(pages ? './#/insights' : '/insights');
  const radar = page.locator('.mastery-radar');
  await expect(radar).toBeVisible();
  await expect
    .poll(async () =>
      radar.evaluate((svg) => {
        const score = Number(svg.getAttribute('data-target-scores')!.split(',')[0]);
        const topY = Number(
          svg.querySelector('.radar-value')!.getAttribute('points')!.split(' ')[0].split(',')[1],
        );
        return Math.abs(topY - (160 - score * 1.1));
      }),
    )
    .toBeLessThan(0.1);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(pages ? './#/' : '/');
  await page.locator('.tab-bar').getByRole('link', { name: '连战' }).click();
  await expect
    .poll(async () => {
      const marker = await indicator.boundingBox();
      const link = await active.boundingBox();
      return marker && link ? Math.abs(marker.x - link.x) : 100;
    })
    .toBeLessThan(2);
  await page.goto(pages ? './#/insights' : '/insights');
  await expect(radar).toBeVisible();
  const reduced = await radar.evaluate((svg) => {
    const score = Number(svg.getAttribute('data-target-scores')!.split(',')[0]);
    const topY = Number(
      svg.querySelector('.radar-value')!.getAttribute('points')!.split(' ')[0].split(',')[1],
    );
    return Math.abs(topY - (160 - score * 1.1));
  });
  expect(reduced).toBeLessThan(0.01);
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(pages ? './#/' : '/');
  await expect
    .poll(async () => {
      const marker = await indicator.boundingBox();
      const link = await active.boundingBox();
      return marker && link ? Math.abs(marker.x - link.x) : 100;
    })
    .toBeLessThan(2);
  for (const label of ['连战', '我的']) {
    await page.locator('.tab-bar').getByRole('link', { name: label }).click();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), {
        message: `${label} should fit the mobile viewport`,
      })
      .toBe(true);
  }
  await expect(page.locator('.page-scene')).toHaveCount(0);
  await page.locator('.tab-bar a').first().focus();
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)).not.toBe('none');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('entry and navigation are immediately interactive without blocking scenes', async ({ page }, info) => {
  let release = () => {};
  const opening = new Promise<void>((resolve) => {
    release = resolve;
  });
  if (info.project.name !== 'pages')
    await page.route('**/api/settings', async (route) => {
      await opening;
      await route.continue();
    });
  await page.goto(info.project.name === 'pages' ? './#/' : '/');
  await expect(page.locator('.opening-intro, .page-scene, .switch-surface__veil')).toHaveCount(0);
  await expect(page.locator('.app-shell')).not.toHaveAttribute('inert', '');
  // 阻塞期只有底部导航可点：先经常驻入口到数据中心（/insights），放行后内容渲染，
  // 再经两页共用的切换条进入训练统计。
  await page.locator('.tab-bar').getByRole('link', { name: '我的' }).click();
  await expect(page).toHaveURL(/my/);
  release();
  await page.goto(info.project.name === 'pages' ? './#/insights' : '/insights');
  await expect(page.getByRole('heading', { name: '数据中心', exact: true })).toBeFocused();
  await page.goto(route(info.project.name === 'pages', '/statistics'));
  await expect(page).toHaveURL(/statistics/);
  await expect(page.getByRole('heading', { name: '训练统计', exact: true })).toBeFocused();
  await page.getByRole('button', { name: '练习趋势', exact: true }).click();
  await expect(page).toHaveURL(/view=activity/);
  await page.getByRole('button', { name: '训练概览', exact: true }).click();
  await expect(page).toHaveURL(/view=overview/);
  await page.goBack();
  await expect(page.getByRole('button', { name: '练习趋势', exact: true })).toHaveClass(/active/);
  await page.reload();
  await expect(page.getByRole('button', { name: '练习趋势', exact: true })).toHaveClass(/active/);
  await expect(page.locator('.opening-intro, .page-scene, .switch-surface__veil')).toHaveCount(0);
});

test('slow or failed data remains local and does not block navigation', async ({ page }, info) => {
  test.skip(info.project.name === 'pages', 'Pages uses its browser database rather than the local API.');
  await page.setViewportSize({ width: 390, height: 844 });
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/statistics?source=all', async (route) => {
    await held;
    await route.fulfill({ status: 503, json: { error: '测试统计暂不可用' } });
  });
  await page.goto('/statistics');
  await expect(page.getByText('正在读取训练统计…')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.locator('.app-shell')).not.toHaveAttribute('inert', '');
  release();
  await expect(page.getByRole('alert').filter({ hasText: '测试统计暂不可用' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.goto('/knowledge');
  await expect(page.getByRole('heading', { name: '知识中心', exact: true })).toBeVisible();
  await expect(page.locator('.page-scene')).toHaveCount(0);
});
