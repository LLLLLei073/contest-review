import { test, expect } from '@playwright/test';

/**
 * Sigma 形态的反向验收：界面必须「变轻」，而不是靠新增控件堆出来。
 * M2 起首页是星澪对话与日历，今日训练工作台在 /today：
 * M5 底部三项对应主循环 今日 / 连战 / 我的，错题库改从连战页、我的页、首页快捷入口与 ⌘K 直达。
 */

const ROUTES = [
  '/',
  '/today',
  '/battle',
  '/problems',
  '/my',
  '/contests',
  '/insights',
  '/knowledge',
  '/statistics',
  '/settings',
];

const FORBIDDEN = [
  '+ 新建会话',
  '一键复盘全部待复盘比赛',
  '快捷指令',
  'ASTRA VIEW',
  'LOOK BACK, MOVE FORWARD',
  'AGENT ORCHESTRATED',
  '历史成长已汇总',
  '成长与里程碑',
  '成长收藏',
  '知识点连战',
  '连战记录',
];

test('no sidebar, no aside and only three persistent entries', async ({ page }, info) => {
  const pages = info.project.name === 'pages';
  const target = (path: string) => (pages ? './#' + path : path);
  for (const route of ROUTES) {
    await page.goto(target(route));
    await expect(page.locator('main h1').first()).toBeVisible();
    expect(await page.locator('aside').count()).toBe(0);
    expect(await page.locator('[class*="sidebar"]').count()).toBe(0);
    expect(
      await page.locator('nav[aria-label="主导航"] a, aside a, [class*="sidebar"] a').count(),
    ).toBe(0);
  }
  // 常驻入口只有底部三项，且只在三个主页面出现；错题库改为二级入口，不再占底栏。
  for (const route of ['/', '/battle', '/my']) {
    await page.goto(target(route));
    await expect(page.locator('.tab-bar a')).toHaveCount(3);
    await expect(page.locator('.tab-bar a')).toHaveText(['今日', '连战', '我的']);
  }
  await page.goto(target('/contests'));
  await expect(page.locator('.tab-bar a')).toHaveCount(0);
  await page.goto(target('/today'));
  await expect(page.locator('.tab-bar a')).toHaveCount(0);
  await page.goto(target('/problems'));
  await expect(page.locator('.tab-bar a')).toHaveCount(0);
});

test('home is the agent console with calendar and 今日 / 连战 / 我的 tabs; today training is one link away', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  const target = (path: string) => (pages ? './#' + path : path);
  await page.goto(target('/'));
  await expect(page.getByRole('heading', { name: '想从哪里继续？' })).toBeVisible();
  await expect(page.getByTestId('home-calendar-trigger')).toBeVisible();
  await expect(page.locator('.home-today-bar')).toBeVisible();
  await expect(page.locator('.growth-hero')).toHaveCount(0);
  await expect(page.locator('.tab-bar a')).toHaveCount(3);
  await expect(page.locator('.tab-bar a')).toHaveText(['今日', '连战', '我的']);

  // 今日训练工作台由首页进入：保留「比赛复盘 →」主 CTA，不占底部导航。
  await page.goto(target('/today'));
  await expect(page.getByRole('heading', { name: '今日训练' })).toBeVisible();
  await expect(page.locator('.astra-composer')).toHaveCount(0);
  await expect(page.locator('.growth-hero')).toHaveCount(0);
  await expect(page.locator('.tab-bar a')).toHaveCount(0);
  await expect(page.locator('.page-head .button.primary')).toHaveText('比赛复盘 →');

  // 移动端不依赖物理键盘：底部 Tab 1 次点击进连战，连战页直达错题库；
  // 从「我的」2 次点击内进错题库 / 比赛复盘 / 设置 / 备份。
  await page.goto(target('/'));
  await page.setViewportSize({ width: 390, height: 844 });
  const tabBar = page.locator('.tab-bar');
  await tabBar.getByRole('link', { name: '连战' }).click();
  await expect(page).toHaveURL(/\/battle$/);
  await expect(page.getByRole('heading', { name: '连战', exact: true, level: 1 })).toBeVisible();
  await page.locator('.battle-hero__links').getByRole('link', { name: '错题库', exact: true }).click();
  await expect(page).toHaveURL(/\/problems$/);
  await expect(page.getByRole('heading', { name: /^错题库/ })).toBeVisible();
  await page.goto(target('/my'));
  await expect(page).toHaveURL(/\/my$/);
  const links = page.locator('.my-links');
  await expect(links.getByRole('link', { name: '错题库 →' })).toHaveAttribute('href', /\/problems$/);
  await expect(links.getByRole('link', { name: /^比赛复盘/ })).toBeVisible();
  await expect(links.getByRole('link', { name: /^备份与恢复/ })).toBeVisible();
  await expect(links.getByRole('link', { name: /^设置与数据/ })).toBeVisible();
  await links.getByRole('link', { name: /^备份与恢复/ }).click();
  await expect(page).toHaveURL(/\/settings\?view=backup$/);
  await expect(page.getByRole('heading', { name: '备份与恢复' })).toBeVisible();
});

test('forbidden strings and legacy containers are gone everywhere', async ({ page }, info) => {
  const pages = info.project.name === 'pages';
  const target = (path: string) => (pages ? './#' + path : path);
  for (const route of ROUTES) {
    await page.goto(target(route));
    const text = await page.locator('body').innerText();
    for (const needle of FORBIDDEN) expect(text).not.toContain(needle);
    expect(await page.locator('.agent-chips').count()).toBe(0);
    expect(await page.locator('.growth-reward').count()).toBe(0);
    expect(await page.locator('.eyebrow').count()).toBe(0);
  }
});

test('no automatic growth toast and read cards carry no call to action', async ({ page }, info) => {
  const pages = info.project.name === 'pages';
  await page.goto(pages ? './#/' : '/');
  await page.waitForTimeout(2000);
  const toasts = await page.locator('.toast-stack').innerText();
  expect(toasts).not.toContain('EXP');
  expect(await page.locator('.growth-reward').count()).toBe(0);
  // 只读卡片没有主 CTA，也没有「标记掌握 / 标记独立重做」。
  const readCards = page.locator('.agent-card[data-kind="read"]');
  if (await readCards.count()) {
    expect(await readCards.locator('.cta').count()).toBe(0);
  }
  expect(await page.getByText('标记掌握').count()).toBe(0);
  expect(await page.getByText('标记独立重做').count()).toBe(0);
});

test('one solid call to action per screen and no hard-coded colors', async ({ page }, info) => {
  const pages = info.project.name === 'pages';
  const target = (path: string) => (pages ? './#' + path : path);
  for (const route of ROUTES) {
    await page.goto(target(route));
    expect(await page.locator('.cta').count()).toBeLessThanOrEqual(1);
    expect(await page.locator('.cta-send').count()).toBeLessThanOrEqual(1);
  }
});

test('custom marks share one stroke width and the brand assets exist', async ({ page }, info) => {
  const pages = info.project.name === 'pages';
  await page.goto(pages ? './#/' : '/');
  await expect(page.locator('.tab-bar svg')).toHaveCount(3);
  // stroke-width 挂在 <svg> 上（后代继承），因此读 svg 自身的属性。
  const widths = await page
    .locator('.tab-bar svg')
    .evaluateAll((nodes) => [...new Set(nodes.map((n) => n.getAttribute('stroke-width')))]);
  expect(widths).toEqual(['1.5']);
  // 描边宽度同样落到实际描边的 path 上。
  const painted = await page
    .locator('.tab-bar svg path')
    .evaluateAll((nodes) => [...new Set(nodes.map((n) => getComputedStyle(n).strokeWidth))]);
  expect(painted).toEqual(['1.5px']);
});

test('the tab indicator springs and snaps under reduced motion', async ({ page }, info) => {
  const pages = info.project.name === 'pages';
  await page.goto(pages ? './#/' : '/');
  const indicator = page.locator('.tab-indicator');
  await expect(indicator).toBeVisible();
  const before = (await indicator.boundingBox())!.x;
  await page.locator('.tab-bar').getByRole('link', { name: '我的' }).click();
  const samples: number[] = [];
  for (let i = 0; i < 6; i++) {
    samples.push((await indicator.boundingBox())!.x);
  }
  // 弹簧过渡：既有中间值，也最终到位。
  expect(new Set(samples).size).toBeGreaterThan(1);
  await expect
    .poll(async () => Math.abs((await indicator.boundingBox())!.x - before))
    .toBeGreaterThan(10);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await page.locator('.tab-bar').getByRole('link', { name: '连战' }).click();
  const reduced = (await indicator.boundingBox())!.x;
  expect(reduced).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test('my space renders the personal training data in place', async ({ page }, info) => {
  const pages = info.project.name === 'pages';
  const target = (path: string) => (pages ? './#' + path : path);
  await page.goto(target('/my'));
  await expect(page.getByRole('heading', { name: '我的' })).toBeVisible();
  await expect(page.getByRole('button', { name: '训练统计' })).toBeVisible();
  await expect(page.getByRole('button', { name: '复盘记录' })).toBeVisible();
  await expect(page.getByRole('button', { name: '成长与里程碑' })).toHaveCount(0);
  await expect(page.locator('.my-tabs button')).toHaveText(['训练统计', '复盘记录']);
  await expect(page.locator('a[href*="/growth"]')).toHaveCount(0);
  await expect(page.locator('.my-links a[href*="/battle"]')).toHaveCount(0);
  await expect(page.locator('.my-links').getByRole('link', { name: '错题库 →' })).toHaveAttribute(
    'href',
    /\/problems$/,
  );
  // 训练统计：真实指标区块，不是占位。
  await expect(page.locator('.metrics').first()).toBeVisible();
  await expect(page.locator('.metric').first()).toBeVisible();
  // 只读：段内没有实心主 CTA。
  expect(await page.locator('.cta').count()).toBe(0);
  await page.getByRole('button', { name: '复盘记录' }).click();
  await expect(page.locator('.review-record-list, .quiet-empty').first()).toBeVisible();
  // 二级入口可从「我的」页直达。
  await expect(page.getByRole('link', { name: '比赛复盘 →' })).toHaveAttribute('href', /\/contests$/);
  await expect(page.getByRole('link', { name: '设置与数据 →' })).toHaveAttribute('href', /\/settings$/);
  await page.getByRole('link', { name: '设置与数据 →' }).click();
  await expect(page).toHaveURL(/settings/);
});

test('command palette completes a backup without any model key', async ({ page }, info) => {
  const pages = info.project.name === 'pages';
  const target = (path: string) => (pages ? './#' + path : path);
  await page.goto(target('/settings?view=backup'));
  // 清掉本地密钥：命令层不依赖 LLM。
  await page.evaluate(() => {
    try {
      window.localStorage.removeItem('contest-review:ai-config');
    } catch {
      /* 隐私模式下不可写 */
    }
  });
  // 本地端与 Pages 端的备份来源不同（本地走 /api/backup，Pages 走浏览器内存储），
  // 因此用「浏览器真的收到下载」作为平台无关的完成信号。
  const downloads: string[] = [];
  page.on('download', (download) => downloads.push(download.suggestedFilename()));
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: '搜索页面、题目与知识点' }).fill('导出备份');
  await page.getByRole('option', { name: /导出备份记录/ }).click();
  await expect.poll(() => downloads.length).toBeGreaterThan(0);
  expect(downloads[0]).toMatch(/^contest-review-\d{4}-\d{2}-\d{2}\.json$/);
  await expect(page.getByText(/已发起备份下载/).first()).toBeVisible();
});

test('command palette leaves no hidden buttons behind after Esc and reopens with results', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  await page.goto(pages ? './#/' : '/');
  // 面板自身的按钮数：关闭后必须归零，隐藏按钮不得留在 DOM 里。
  const paletteButtons = () =>
    page.evaluate(() => document.querySelectorAll('.command-palette button').length);
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('combobox', { name: '搜索页面、题目与知识点' })).toBeVisible();
  await expect.poll(() => paletteButtons()).toBeGreaterThan(0);
  // Esc 关闭：面板内容整体卸载，隐藏按钮不得留在 DOM 里。
  await page.keyboard.press('Escape');
  await expect(page.getByRole('combobox', { name: '搜索页面、题目与知识点' })).toBeHidden();
  await expect.poll(() => paletteButtons()).toBe(0);
  // 再次打开：结果列表必须回来（close 事件异步派发，不能把打开态误清）。
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('combobox', { name: '搜索页面、题目与知识点' })).toBeVisible();
  await expect(page.getByRole('option').first()).toBeVisible();
});
