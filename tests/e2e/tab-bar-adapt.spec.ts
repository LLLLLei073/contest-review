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

/** 固定对话模式首页，保证首页断言不受 AI 配置影响。 */
async function useAgentHome(page: import('@playwright/test').Page, pages: boolean) {
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem('contest-review:home-mode', 'agent');
    } catch {
      /* 隐私模式下不可写 */
    }
  });
  return pages ? './#/' : '/';
}

test('the tab bar stays flush with the viewport bottom and the indicator follows the active tab', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  const target = await useAgentHome(page, pages);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(target);
  await expect(page.locator('.tab-bar')).toBeVisible();
  await expect(page.locator('.tab-bar a')).toHaveCount(3);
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

test('the composer is never covered by the tab bar and toasts stay above it', async ({ page }, info) => {
  const pages = info.project.name === 'pages';
  const target = await useAgentHome(page, pages);
  for (const [width, height] of [
    [390, 844],
    [1440, 1000],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto(target);
    const composer = page.locator('.astra-composer');
    await expect(composer).toBeVisible();
    const box = (await composer.boundingBox())!;
    const bar = (await page.locator('.tab-bar').boundingBox())!;
    // 输入栏完整落在视口内，且底边不越过导航条顶边。
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(height + 1);
    expect(box.y + box.height).toBeLessThanOrEqual(bar.y + 1);
    // 通知不能压在导航条上：偏移量至少等于导航条高度。
    const offsets = await page.evaluate(() => {
      const stack = document.querySelector('.toast-stack')!;
      const barEl = document.querySelector('.tab-bar')!;
      return {
        bottom: parseFloat(getComputedStyle(stack).bottom),
        barHeight: barEl.getBoundingClientRect().height,
      };
    });
    expect(offsets.bottom).toBeGreaterThanOrEqual(offsets.barHeight);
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
});
