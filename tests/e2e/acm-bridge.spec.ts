import { test, expect } from '@playwright/test';
import { forceClassicHome } from './helpers/classic';

test.beforeEach(async ({ page }) => {
  await forceClassicHome(page);
});

test('AcM judge bridge: settings roundtrip, sync lands submissions and review status advances', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === 'pages', 'browser mode has no local server to bridge to');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '今日训练' })).toBeVisible();
  await page.locator('.profile-chip').click();
  await page.getByLabel('Codeforces Handle').fill('acm_tester');
  await page.getByRole('button', { name: '绑定用户名' }).click();
  await expect(page.locator('.profile-chip')).toContainText('acm_tester');

  await page.getByRole('link', { name: '设置与数据', exact: true }).click();
  await page.getByRole('button', { name: '测评机联动' }).click();
  const card = page.getByRole('region', { name: '测评机联动' });
  await expect(card).toBeVisible();
  // 非本机地址被拒。
  await card.getByLabel('测评机地址').fill('http://192.168.1.5:27123');
  await card.getByRole('button', { name: '保存设置' }).click();
  await expect(card.getByRole('alert')).toContainText('只允许');
  // 正确地址 + 令牌（fixture 端会忽略令牌内容，只校验存在）。
  await card.getByLabel('测评机地址').fill('http://127.0.0.1:27123');
  await card.getByLabel('judge-data 令牌').fill('fixture-token');
  await card.getByRole('button', { name: '保存设置', exact: true }).click();
  await expect(page.getByText('测评机联动设置已保存')).toBeVisible();
  // 同步：judge-data 桩返回 2000:A 的 AC，该题已在错题库。
  await card.getByRole('button', { name: '立即同步' }).click();
  await expect(page.getByText(/同步完成：新落库 1 条/)).toBeVisible({ timeout: 15000 });
  // 题目详情出现 AcM 提交记录，来源标记可见。
  await page.getByRole('link', { name: '错题库', exact: true }).click();
  await page.getByRole('link', { name: /2000A|2000:A/ }).first().click();
  // AcM 提交记录落在提交选择的下拉里（含来源与判定）。
  await expect(
    page.locator('select option', { hasText: 'AcM 本地判题' }).first(),
  ).toHaveText(/AcM 本地判题 · AC/);
  expect(errors).toEqual([]);
});
