import { test, expect } from '@playwright/test';

/**
 * 离线壳与版本自检。
 *
 * 用户曾经以为「改动没生效」，实际是浏览器还停在旧壳里。这里覆盖两件事：
 * 页面发现自己不是最新版时给出提示；新壳装上后会把旧壳的缓存清掉。
 */
test('a stale shell reports the new build instead of pretending nothing changed', async ({ page }) => {
  // 服务器上的版本号与页面自带的不一致：模拟一次「刚发布完」。
  await page.route('**/version.json', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ id: 'a-newer-build', builtAt: new Date().toISOString() }),
    }),
  );
  await page.goto('./#/');
  await expect(page.getByText('有新版可用')).toBeVisible();
  // 提示给的是一条能立刻刷新的路，而不是让用户自己猜。
  await expect(page.getByRole('button', { name: '刷新', exact: true })).toBeVisible();
});

test('the same build stays quiet and never shows an update banner', async ({ page }) => {
  await page.goto('./#/');
  // 真实 version.json 与本次构建同号：没有新版就不该出现任何提示。
  await expect(page.getByText('有新版可用')).toHaveCount(0);
});

test('a new shell clears the caches left by the old one', async ({ page }) => {
  await page.goto('./#/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // 造一个旧壳留下的缓存（历史命名同样以 contest-review- 开头）。
  await page.evaluate(async () => {
    const cache = await caches.open('contest-review-legacy-shell');
    await cache.put('/legacy-index.html', new Response('old shell'));
  });
  expect(await page.evaluate(() => caches.keys())).toContain('contest-review-legacy-shell');
  // 重新装一次壳：activate 会清掉所有同前缀的旧缓存。
  await page.evaluate(async () => {
    const registrations = await navigator.serviceWorker.getRegistrations();
    for (const registration of registrations) await registration.unregister();
  });
  await page.reload();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller)
      await new Promise<void>((resolve) =>
        navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }),
      );
  });
  await expect
    .poll(async () => page.evaluate(() => caches.keys()), { timeout: 15000 })
    .not.toContain('contest-review-legacy-shell');
  // 当前版本的缓存仍在：离线能力没有被误伤。
  expect(await page.evaluate(() => caches.keys())).toContain(
    await page.evaluate(async () => {
      const response = await fetch('./version.json', { cache: 'no-store' });
      return (await response.json()).cache;
    }),
  );
});

test('the offline fallback never serves the index.html an old shell left behind', async ({
  page,
  context,
}) => {
  await page.goto('./#/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // 旧壳留下的孤儿缓存里有一份旧的首页，键名和当前这代一样。
  // 断网回落如果用全局 caches.match，就会把这份旧首页端给用户。
  await page.evaluate(async () => {
    const base = new URL('./', location.href).pathname;
    const orphan = await caches.open('contest-review-legacy-home');
    await orphan.put(base + 'index.html', new Response('<!doctype html><body>OLD SHELL MARKER</body>'));
    // 当前这代缓存里移除同名首页，让「谁被端出来」这件事只有一个可能。
    const current = await caches.open((await (await fetch('./version.json')).json()).cache);
    await current.delete(base + 'index.html');
  });
  await context.setOffline(true);
  try {
    await page.reload().catch(() => {});
  } finally {
    await context.setOffline(false);
  }
  // 无论回落成什么样，旧壳的首页都不该被端出来。
  await expect(page.locator('body')).not.toContainText('OLD SHELL MARKER');
});
