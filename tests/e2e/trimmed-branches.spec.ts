import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { acceptConfirm } from './helpers/confirm';

const legacy = JSON.parse(
  readFileSync(new URL('../fixtures/legacy-v13-with-branches.json', import.meta.url), 'utf8'),
);

test('retired growth branch leaves no entry, battle returns as the second tab and v13 backups still restore', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  const target = (path: string) => (pages ? './#' + path : path);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  // 含旧成长/连战数据的 v13 备份仍可完整恢复。
  await page.goto(target('/settings?view=backup'));
  await page.getByLabel('选择备份文件').setInputFiles({
    name: 'legacy-v13-with-branches.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(legacy)),
  });
  await page.getByRole('button', { name: '恢复此备份' }).click();
  await acceptConfirm(page);
  await expect(page.getByText(/恢复成功|备份恢复完成/).first()).toBeVisible();
  await expect(page.locator('.profile-chip')).toContainText('design_seed');

  // 设置页不再显示等级/经验，也不再把连战列入备份说明。
  const settingsText = await page.locator('body').innerText();
  expect(settingsText).not.toContain('Lv.');
  expect(settingsText).not.toContain('EXP');
  expect(settingsText).not.toContain('成长');
  expect(settingsText).not.toContain('连战');

  // 我的：只剩训练统计 / 复盘记录两段；错题库可从内容区直达，不再依赖底部 Tab。
  await page.goto(target('/my'));
  await expect(page.getByRole('heading', { name: '我的', exact: true })).toBeVisible();
  await expect(page.locator('.my-tabs button')).toHaveText(['训练统计', '复盘记录']);
  await expect(page.getByRole('button', { name: '成长与里程碑' })).toHaveCount(0);
  const myLinks = page.locator('.my-links');
  await expect(myLinks.getByRole('link', { name: '错题库 →' })).toHaveAttribute('href', /\/problems$/);
  await expect(myLinks.locator('a[href*="/growth"], a[href*="/battle"]')).toHaveCount(0);
  await expect(page.locator('a[href*="/growth"]')).toHaveCount(0);
  await expect(page.locator('.tab-bar a')).toHaveText(['今日', '连战', '我的']);

  // 统计页：连战记录 tab 已移除，旧 view=battles 深链回落到训练概览。
  await page.goto(target('/statistics?view=battles'));
  await expect(page.getByRole('heading', { name: '训练统计', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '连战记录', exact: true })).toHaveCount(0);
  await expect(
    page.getByRole('navigation', { name: '训练统计内容' }).getByRole('button'),
  ).toHaveText(['训练概览', '月度报告', '练习趋势', '学情诊断']);

  // 数据中心：连战摘要不再出现。
  await page.goto(target('/insights'));
  await expect(page.getByText('正在汇总各平台数据…')).toBeHidden();
  await expect(page.getByRole('heading', { name: '连战摘要' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: '查看连战训练记录' })).toHaveCount(0);

  // 知识中心：正文、技能树与模板都不再出现连战入口。
  await page.goto(target('/knowledge?card=binary-search'));
  const article = page.getByRole('article', { name: '知识正文' });
  await expect(article.getByRole('heading', { name: '二分答案', exact: true })).toBeVisible();
  await expect(article.getByRole('link', { name: /连战/ })).toHaveCount(0);
  await page.goto(target('/knowledge?view=tree'));
  await expect(page.locator('.skill-node-card')).toHaveCount(40);
  await expect(page.locator('a[href*="/battle"]')).toHaveCount(0);
  await expect(page.locator('a[href*="/growth"]')).toHaveCount(0);

  // 今日训练：旧计划入口也不带连战链接。
  await page.goto(target('/today?view=plan'));
  await expect(page.getByRole('heading', { name: '今日训练', exact: true })).toBeVisible();
  await expect(page.locator('a[href*="/battle"], a[href*="/growth"]')).toHaveCount(0);

  // 成长支线在主页面无残留；连战只在今日首页与我的页以底部 Tab 形式出现。
  for (const route of [
    '/',
    '/today',
    '/problems',
    '/contests',
    '/insights',
    '/statistics',
    '/knowledge',
    '/my',
    '/settings',
  ]) {
    await page.goto(target(route));
    await expect(page.locator('main h1').first()).toBeVisible();
    expect(await page.locator('a[href*="/growth"]').count()).toBe(0);
    const text = await page.locator('body').innerText();
    expect(text).not.toContain('成长');
    expect(text).not.toContain('知识点连战');
    expect(text).not.toContain('连战记录');
    if (route !== '/' && route !== '/my') expect(text).not.toContain('连战');
  }

  // 旧地址 /growth 仍回落首页；/battle 已恢复为连战入口（旧 ?skill= 参数被忽略）。
  await page.goto(target('/growth'));
  await expect(page).not.toHaveURL(/growth/);
  await expect(page.getByRole('heading', { name: '想从哪里继续？' })).toBeVisible();
  await page.goto(target('/battle?skill=dp'));
  await expect(page).toHaveURL(/\/battle/);
  await expect(page.getByRole('heading', { name: '连战', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: '连战选局' })).toBeVisible();
  // 移动端从连战页可直接进入错题库。
  await page.getByRole('link', { name: '错题库', exact: true }).click();
  await expect(page).toHaveURL(/\/problems$/);
  await expect(page.getByRole('heading', { name: /^错题库/ })).toBeVisible();

  // ⌘K 重新列出连战入口，并保留错题库直达。
  await page.goto(target('/'));
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('combobox', { name: '搜索页面、题目与知识点' })).toBeVisible();
  await expect(page.getByRole('option', { name: /连战/ })).toBeVisible();
  await page.getByRole('combobox', { name: '搜索页面、题目与知识点' }).fill('错题库');
  await expect(page.getByRole('option', { name: /错题库/ })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});
