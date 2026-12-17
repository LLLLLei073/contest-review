import { test, expect } from '@playwright/test';

/**
 * 底部三段导航的适配口径。
 * 这些断言锁的是「导航条与视口、内容、指示条三者的几何关系」，
 * 不是像素快照：换主题、换字体、换安全区都不应让它们失效。
 *
 * 用例按「一次加载 + 连续改视口」组织：浏览器套件在 Windows 上对套接字数量敏感，
 * 每个用例只开一个上下文、能靠改视口覆盖的就不重复加载。
 */

const WIDTHS = [1440, 900, 390];

test('the tab bar stays flush with the viewport bottom and the indicator follows the active tab', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  const target = pages ? './#/' : '/';
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(target);
  await expect(page.locator('.tab-bar')).toBeVisible();
  await expect(page.locator('.tab-bar a')).toHaveCount(3);
  await expect(page.locator('.tab-bar a')).toHaveText(['今日', '错题', '我的']);
  const indicator = page.locator('.tab-indicator');
  await expect(indicator).toBeVisible();

  // 宽屏收成一段：分组不散开，也不无限拉宽。
  const group = (await page.locator('.tab-bar__group').boundingBox())!;
  expect(group.width).toBeLessThanOrEqual(560);
  expect(Math.abs(group.x - (1440 - (group.x + group.width)))).toBeLessThanOrEqual(2);
  // 三项均分在分组内。
  for (const item of await page.locator('.tab-bar a').evaluateAll((nodes) =>
    nodes.map((n) => {
      const r = n.getBoundingClientRect();
      return { left: r.left, right: r.right };
    }),
  )) {
    expect(item.left).toBeGreaterThanOrEqual(group.x - 1);
    expect(item.right).toBeLessThanOrEqual(group.x + group.width + 1);
  }

  for (const width of WIDTHS) {
    const height = width === 390 ? 844 : 1000;
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(200);
    const bar = (await page.locator('.tab-bar').boundingBox())!;
    // 贴底：底边与视口底边重合，不留悬空缝隙。
    expect(Math.abs(bar.y + bar.height - height)).toBeLessThanOrEqual(1);
    // 通栏：整条宽度铺满视口，内容列不会被导航条切成半屏。
    expect(Math.abs(bar.width - width)).toBeLessThanOrEqual(1);
    // 高度稳定在 63px 上下（安全区另算），不随内容伸缩。
    expect(bar.height).toBeGreaterThanOrEqual(56);
    expect(bar.height).toBeLessThanOrEqual(72);
    // 指示条始终落在激活项上：缩放后坐标必须跟着重算。
    await expect
      .poll(async () => {
        const i = (await indicator.boundingBox())!;
        const a = (await page.locator('.tab-bar a.active').boundingBox())!;
        return Math.max(Math.abs(i.x - a.x), Math.abs(i.width - a.width));
      })
      .toBeLessThan(2);
  }
});

test('page content and toasts stay clear of the tab bar', async ({ page }, info) => {
  const pages = info.project.name === 'pages';
  const target = pages ? './#/' : '/';
  for (const [width, height] of [
    [390, 844],
    [1440, 1000],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto(target);
    await expect(page.getByRole('heading', { name: '想从哪里继续？' })).toBeVisible();
    const bar = (await page.locator('.tab-bar').boundingBox())!;
    const spacing = await page.evaluate(() => {
      const ws = document.querySelector('.workspace')!;
      const stack = document.querySelector('.toast-stack')!;
      const barEl = document.querySelector('.tab-bar')!;
      return {
        workspacePadding: parseFloat(getComputedStyle(ws).paddingBottom),
        toastBottom: parseFloat(getComputedStyle(stack).bottom),
        barHeight: barEl.getBoundingClientRect().height,
      };
    });
    // 内容区底部为底部导航留出空间，最后一段正文不会被盖住。
    expect(spacing.workspacePadding).toBeGreaterThanOrEqual(spacing.barHeight);
    // 通知不能压在导航条上：偏移量至少等于导航条高度。
    expect(spacing.toastBottom).toBeGreaterThanOrEqual(spacing.barHeight);
    expect(bar.y + bar.height).toBeLessThanOrEqual(height + 1);
  }
});

test('detail pages keep no dead space and no tab bar', async ({ page }, info) => {
  const pages = info.project.name === 'pages';
  const target = (path: string) => (pages ? './#' + path : path);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(target('/settings?view=accounts'));
  await expect(page.locator('main h1').first()).toBeVisible();
  // 详情页没有底部导航。
  await expect(page.locator('.tab-bar')).toHaveCount(0);
  // 旧底栏预留（112px）不得残留：内容区底部只保留正常内边距。
  const padding = await page.evaluate(() => {
    const ws = document.querySelector('.workspace');
    return ws ? parseFloat(getComputedStyle(ws).paddingBottom) : -1;
  });
  expect(padding).toBeGreaterThanOrEqual(0);
  expect(padding).toBeLessThanOrEqual(16);
  // 今日训练是二级工作台：保留轻量页头，不占底部导航。
  await page.goto(target('/today'));
  await expect(page.locator('.tab-bar')).toHaveCount(0);
});
