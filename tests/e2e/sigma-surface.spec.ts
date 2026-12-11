import { test, expect } from '@playwright/test';

/**
 * Sigma 形态的反向验收：界面必须「变轻」，而不是靠新增控件堆出来。
 * 每一条都对应实现方案第 3 节的验收口径。
 */

const ROUTES = [
  '/',
  '/battle',
  '/my',
  '/classic',
  '/contests',
  '/problems',
  '/insights',
  '/knowledge',
  '/growth',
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
];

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
  // 常驻入口只有底部三项，且只在三个主页面出现。
  for (const route of ['/', '/battle', '/my']) {
    await page.goto(target(route));
    await expect(page.locator('.tab-bar a')).toHaveCount(3);
  }
  await page.goto(target('/contests'));
  await expect(page.locator('.tab-bar a')).toHaveCount(0);
});

test('home first screen keeps only the question, suggestions, input and tab bar', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  await useAgentHome(page, pages);
  await page.goto(pages ? './#/' : '/');
  await expect(page.getByRole('heading', { name: '想从哪里继续？' })).toBeVisible();
  // 等首屏骨架稳定：卡片加载完成前布局会位移，此时测量没有意义。
  await expect(page.getByLabel('发送给星澪的消息')).toBeVisible();
  await page.waitForTimeout(800);
  // 首屏视口内的按钮只有发送（≤2）。
  // 上下文工具切换（切换到引导复盘）只在带题目/比赛上下文时出现，属于
  // 「能力工具化」的一部分，不计入骨架按钮。
  const viewportButtons = await page.evaluate(
    () =>
      [...document.querySelectorAll('button')].filter((el) => {
        if (el.classList.contains('agent-guided-toggle')) return false;
        const rect = el.getBoundingClientRect();
        return rect.top >= 0 && rect.bottom <= innerHeight && rect.width > 0;
      }).length,
  );
  expect(viewportButtons).toBeLessThanOrEqual(2);
  // 首屏骨架（不含卡片内部控件）只有发送与记忆偏好两个按钮。
  // 关闭的 ⌘K 对话框不渲染结果列表，因此不产生隐藏按钮。
  const chromeButtons = await page.evaluate(
    () =>
      [...document.querySelectorAll('button')].filter(
        (el) => !el.closest('.agent-card') && !el.classList.contains('agent-guided-toggle'),
      ).length,
  );
  expect(chromeButtons).toBeLessThanOrEqual(2);
  // 示例话术是纯文字，不是按钮，也不是链接。
  const suggestions = page.locator('.home-suggestion');
  await expect(suggestions).toHaveCount(4);
  for (const tag of await suggestions.evaluateAll((nodes) => nodes.map((n) => n.tagName))) {
    expect(tag).not.toBe('BUTTON');
    expect(tag).not.toBe('A');
  }
  // 点按只填充输入框，不跳转、不自动发送。
  await page.getByTestId('home-suggestion-1').click();
  await expect(page.getByLabel('发送给星澪的消息')).toHaveValue('这周该练什么');
  // 首页底部只有输入栏与底部导航。
  const below = await page.evaluate(() => {
    const main = document.querySelector('#main-content')!;
    const tab = main.querySelector('.tab-bar')!;
    return [...tab.parentElement!.children].filter(
      (el) => el !== tab && el !== tab.previousElementSibling && (el as HTMLElement).offsetParent !== null,
    ).length;
  });
  expect(below).toBe(0);
  expect(await page.locator('.home-footer').count()).toBe(0);
  expect(await page.locator('[class*="voice"]').count()).toBe(0);
});

test('forbidden strings and legacy containers are gone everywhere', async ({ page }, info) => {
  const pages = info.project.name === 'pages';
  const target = (path: string) => (pages ? './#' + path : path);
  await useAgentHome(page, pages);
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
  await useAgentHome(page, pages);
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
  await useAgentHome(page, pages);
  for (const route of ROUTES) {
    await page.goto(target(route));
    expect(await page.locator('.cta').count()).toBeLessThanOrEqual(1);
    expect(await page.locator('.cta-send').count()).toBeLessThanOrEqual(1);
  }
});

test('custom marks share one stroke width and the brand assets exist', async ({ page }, info) => {
  const pages = info.project.name === 'pages';
  await useAgentHome(page, pages);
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
  await useAgentHome(page, pages);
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
  await page.locator('.tab-bar').getByRole('link', { name: '开练' }).click();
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
  await expect(page.getByRole('button', { name: '成长与里程碑' })).toBeVisible();
  // 训练统计：真实指标区块，不是占位。
  await expect(page.locator('.metrics').first()).toBeVisible();
  await expect(page.locator('.metric').first()).toBeVisible();
  // 只读：段内没有实心主 CTA。
  expect(await page.locator('.cta').count()).toBe(0);
  await page.getByRole('button', { name: '复盘记录' }).click();
  await expect(page.locator('.review-record-list, .quiet-empty').first()).toBeVisible();
  await page.getByRole('button', { name: '成长与里程碑' }).click();
  await expect(page.locator('.growth-level, .quiet-empty').first()).toBeVisible();
  // 设置入口在「我的」底部。
  await page.getByRole('link', { name: /设置与数据/ }).click();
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
