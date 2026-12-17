import { test, expect, type Page } from '@playwright/test';
import { prepare, target } from './helpers/knowledge';

async function switchAccount(page: Page, pages: boolean, handle: string) {
  await page.goto(target(pages, '/settings?view=accounts&platform=cf'));
  await page.getByRole('button', { name: handle, exact: true }).click();
  await expect(page.locator('.profile-chip')).toContainText(handle);
  await page.goto(target(pages, '/knowledge'));
  await expect(page.getByLabel('搜索知识与经验')).toBeVisible();
}

test('bookmarks and deliberate reading survive reload and remain account scoped', async ({ page }, info) => {
  const pages = info.project.name === 'pages';
  await prepare(page, pages);
  const article = page.getByRole('article', { name: '知识正文' });
  const favorites = page.getByRole('navigation', { name: '收藏知识', exact: true });
  const recent = page.getByRole('navigation', { name: '最近阅读', exact: true });
  const directory = page.getByRole('navigation', { name: '知识目录', exact: true });

  await directory.locator('a[href*="card=binary-search"]').click();
  await article.getByRole('button', { name: '收藏知识', exact: true }).click();
  await expect(article.getByRole('button', { name: '取消收藏', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(favorites.getByRole('link', { name: '二分答案', exact: true })).toBeVisible();
  await expect(recent.getByRole('link')).toHaveCount(1);
  await page.getByLabel('搜索知识与经验').fill('dp');
  await expect(article.getByRole('heading', { name: '动态规划', exact: true })).toBeVisible();
  await expect(recent.getByRole('link')).toHaveCount(1);
  await expect(recent.getByRole('link', { name: '动态规划', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '清空筛选', exact: true }).click();
  await directory.locator('a[href*="card=two-pointers"]').click();
  await expect(recent.getByRole('link')).toHaveCount(2);
  await expect(recent.getByRole('link').first()).toContainText('双指针');
  await page.reload();
  await expect(favorites.getByRole('link', { name: '二分答案', exact: true })).toBeVisible();
  await expect(recent.getByRole('link').first()).toContainText('双指针');

  await switchAccount(page, pages, 'knowledge_other');
  await expect(favorites.getByRole('link')).toHaveCount(0);
  await expect(recent.getByRole('link')).toHaveCount(0);
  await switchAccount(page, pages, 'knowledge_reader');
  await expect(favorites.getByRole('link', { name: '二分答案', exact: true })).toBeVisible();
  await expect(recent.getByRole('link')).toHaveCount(2);
  await favorites.getByRole('link', { name: '二分答案', exact: true }).click();
  await article.getByRole('button', { name: '取消收藏', exact: true }).click();
  await page.reload();
  await expect(favorites.getByRole('link')).toHaveCount(0);
  await expect(article.getByRole('button', { name: '收藏知识', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    .toBe(true);
  await page.screenshot({ path: info.outputPath('knowledge-shelf-mobile.png'), fullPage: true });
});

test('skill tree renders a prerequisite DAG and links back from the reader', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  await prepare(page, pages);
  await page.goto(target(pages, '/knowledge?card=binary-search'));
  await page
    .getByRole('article', { name: '知识正文' })
    .getByRole('link', { name: '在技能树中查看关联', exact: true })
    .click();
  // 知识点节点式 DAG：7 个拓扑层级、40 张节点卡，根层只有实现与模拟。
  await expect(page.locator('.skill-level-row')).toHaveCount(7);
  await expect(page.locator('.skill-node-card')).toHaveCount(40);
  const rootRow = page.locator('.skill-level-row').first();
  await expect(rootRow).toContainText('实现与模拟');
  await expect(rootRow.locator('.skill-node-card')).toHaveCount(1);
  // fixture 无独立完成证据：根节点不锁，其余 39 个节点锁定；连战入口已移除。
  await expect(rootRow.locator('.skill-node-card').first()).not.toHaveClass(/locked/);
  await expect(page.locator('.skill-node-card.locked')).toHaveCount(39);
  const bsCard = page
    .locator('.skill-node-card')
    .filter({ has: page.locator('.skill-node-main').getByText('二分答案') });
  await expect(bsCard).toHaveCount(1);
  await expect(bsCard).toHaveClass(/locked/);
  await expect(bsCard.getByRole('link', { name: /连战/ })).toHaveCount(0);
  // 节点卡上直接列出前置（先序）与后续（后序）chips；动态规划前置 3 项。
  await expect(bsCard.locator('.skill-rel-chip', { hasText: '实现与模拟' })).toBeVisible();
  const dpCard = page
    .locator('.skill-node-card')
    .filter({ has: page.locator('.skill-node-main').getByText('动态规划') });
  await expect(
    dpCard.locator('.skill-node-rel', { hasText: '前置' }).locator('.skill-rel-chip'),
  ).toHaveCount(3);
  // 展开详情：BKT 证据不足时给出预计时长；模板区提供提交入口，可跳回阅读。
  await rootRow.getByRole('button', { name: /实现与模拟/ }).click();
  const detail = rootRow.locator('.skill-node-detail');
  await expect(detail).toContainText('证据不足');
  await expect(detail).toContainText('预计还需');
  await expect(detail.locator('.skill-node-templates').getByText('＋ 提交模板')).toBeVisible();
  await expect(detail.getByRole('link', { name: '阅读 实现与模拟', exact: true })).toHaveAttribute(
    'href',
    /card=simulation/,
  );
  await expect(detail.getByRole('link', { name: /连战/ })).toHaveCount(0);
  await expect(detail.locator('a[href*="/battle"]')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    .toBe(true);
  await page.screenshot({ path: info.outputPath('knowledge-skill-tree-mobile.png'), fullPage: true });
});

test('submitting a user template stores it, feeds retrieval and shows on the skill tree', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  await prepare(page, pages);
  const article = page.getByRole('article', { name: '知识正文' });
  if (pages) {
    // browser 模式的 AI 走真实网络：拦截 chat/completions，模拟审核端点
    // （内容带 REJECT_ME 驳回，与 fixture-server 的 learningReply 同规则）。
    await page.route('**/chat/completions', async (route) => {
      const body = JSON.parse(String(route.request().postData() ?? '{}'));
      const input = JSON.parse(body.messages?.[1]?.content ?? '{}');
      const reply =
        String(input.content ?? '').includes('REJECT_ME')
          ? {
              verdict: 'rejected',
              explanation: '审核未通过：当前内容还不是一个可复用的模板。',
              problems: ['正文中包含占位标记 REJECT_ME，没有可编译的模板代码。'],
              suggestions: ['替换为该知识点的标准模板代码，并补一句适用条件与复杂度说明。'],
            }
          : {
              verdict: 'approved',
              explanation: '审核通过：模板实现与所关联知识点一致，可直接复用。',
              problems: [],
              suggestions: [],
            };
      await route.fulfill({ json: { choices: [{ message: { content: JSON.stringify(reply) } }] } });
    });
  }
  await page.goto(target(pages, '/knowledge?card=dsu'));
  await expect(article.getByRole('heading', { name: '并查集', exact: true })).toBeVisible();
  await article.getByRole('button', { name: '提交我的模板', exact: true }).click();
  const editor = page.locator('#template-editor');
  const list = page.getByRole('region', { name: '我的沉淀' });
  await expect(editor).toBeVisible();
  await editor.getByLabel('标题', { exact: true }).fill('并查集路径压缩模板');
  await editor.getByLabel('语言（可选）', { exact: true }).fill('cpp');
  // 第一版带占位标记：AI 审核驳回，编辑器保持打开并展示修改建议。
  await editor
    .getByLabel(/模板内容/)
    .fill('REJECT_ME 这里还没写模板');
  await editor
    .locator('label')
    .filter({ hasText: '申请入库：AI 审核通过后用于检索与智能体问答' })
    .locator('input')
    .check();
  await editor.getByRole('button', { name: '保存模板', exact: true }).click();
  const reviewBlock = editor.locator('.template-review');
  await expect(reviewBlock).toContainText('上次提交未通过 AI 审核');
  await expect(reviewBlock).toContainText('审核未通过：当前内容还不是一个可复用的模板。');
  await expect(reviewBlock).toContainText('替换为该知识点的标准模板代码');
  await expect(list).toContainText('审核未通过');
  // 按建议修正内容后重新申请（驳回会重置勾选）：AI 审核通过，模板入库。
  await editor.getByLabel(/模板内容/).fill('```cpp\nint find(int x) { return f[x] == x ? x : f[x] = find(f[x]); }\n```');
  await editor
    .locator('label')
    .filter({ hasText: '申请入库：AI 审核通过后用于检索与智能体问答' })
    .locator('input')
    .check();
  await editor.getByRole('button', { name: '保存模板', exact: true }).click();
  await expect(editor).toHaveCount(0);
  // 个人模板库列表出现；问星澪入口就位，连战入口已移除；文章内模板区可展开并渲染代码。
  await expect(list).toContainText('已入库');
  const approvedArticle = list
    .locator('article')
    .filter({ has: page.getByRole('heading', { name: '并查集路径压缩模板' }) });
  await expect(approvedArticle.getByRole('link', { name: '开连战', exact: true })).toHaveCount(0);
  await expect(approvedArticle.locator('a[href*="/battle"]')).toHaveCount(0);
  await expect(approvedArticle.getByRole('link', { name: '问星澪', exact: true })).toHaveAttribute(
    'href',
    /\?skill=dsu/,
  );
  const block = article.locator('.knowledge-templates');
  await expect(block).toContainText('并查集路径压缩模板');
  await block.locator('details').first().locator('summary').click();
  await expect(block.locator('details .markdown')).toContainText('find(int x)');
  // 检索资料命中个人模板并标注来源。
  await page.getByLabel('搜索知识与经验').fill('路径压缩');
  await page.getByRole('button', { name: '检索资料', exact: true }).click();
  const results = page.getByRole('region', { name: '检索结果' });
  await expect(results).toContainText('并查集路径压缩模板');
  await expect(results).toContainText('个人模板');
  // 技能树节点详情列出该模板并提供提交入口。
  await page.goto(target(pages, '/knowledge?view=tree'));
  const dsuCard = page
    .locator('.skill-node-card')
    .filter({ has: page.locator('.skill-node-main').getByText('并查集', { exact: true }) });
  await expect(dsuCard).toHaveCount(1);
  await dsuCard.getByRole('button', { name: /并查集/ }).click();
  const detail = dsuCard.locator('.skill-node-detail');
  await expect(detail).toContainText('我的模板（1）');
  await expect(detail).toContainText('并查集路径压缩模板');
  // 复盘页联动：题目知识点相关的已入库模板就近展示在复盘笔记上方。
  await page.goto(target(pages, '/knowledge?card=binary-search'));
  await article.getByRole('button', { name: '提交我的模板', exact: true }).click();
  await editor.getByLabel('标题', { exact: true }).fill('二分上下界模板');
  await editor
    .getByLabel(/模板内容/)
    .fill('```cpp\nwhile (lo < hi) { int mid = (lo + hi + 1) / 2; if (check(mid)) lo = mid; else hi = mid - 1; }\n```');
  await editor
    .locator('label')
    .filter({ hasText: '申请入库：AI 审核通过后用于检索与智能体问答' })
    .locator('input')
    .check();
  await editor.getByRole('button', { name: '保存模板', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await page.goto(target(pages, '/problems/8100:A'));
  const strip = page.getByLabel('相关模板');
  await expect(strip).toContainText('二分上下界模板');
  await expect(strip.getByRole('link', { name: '模板库 →', exact: true })).toBeVisible();
  // 账号隔离：其他账号不可见（「我的沉淀」切到模板页签核对）。
  await switchAccount(page, pages, 'knowledge_other');
  await page.getByRole('tablist', { name: '沉淀类型' }).getByRole('button', { name: '模板' }).click();
  await expect(page.getByRole('region', { name: '我的沉淀' })).toContainText('还没有模板');
  await switchAccount(page, pages, 'knowledge_reader');
  await page.getByRole('tablist', { name: '沉淀类型' }).getByRole('button', { name: '模板' }).click();
  await expect(page.getByRole('region', { name: '我的沉淀' })).toContainText('并查集路径压缩模板');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    .toBe(true);
  await page.screenshot({ path: info.outputPath('knowledge-template-mobile.png'), fullPage: true });
});

test('experience edits survive refresh, stay private to the account and clear after saving or cancelling', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  const cards = await prepare(page, pages);
  const editor = page.locator('#experience-editor');
  const pending = page.getByRole('region', { name: '待保存编辑', exact: true });
  await page.goto(target(pages, '/knowledge?experience=' + cards.boundary));
  await editor.getByLabel('标题', { exact: true }).fill('边界笔记 · 等待保存');
  await editor.getByLabel('经验内容', { exact: true }).fill('这份编辑需要在刷新和账号切换后仍能找回。');
  await expect(editor.getByText('编辑已暂存在本浏览器，刷新后可继续。', { exact: true })).toBeVisible();
  await page.reload();
  await expect(editor.getByLabel('标题', { exact: true })).toHaveValue('边界笔记 · 等待保存');
  await expect(editor.getByLabel('经验内容', { exact: true })).toHaveValue(
    '这份编辑需要在刷新和账号切换后仍能找回。',
  );
  await editor.getByRole('button', { name: '保留草稿并关闭', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(page).not.toHaveURL(/experience=/);
  await expect(
    pending.getByRole('button', { name: '继续编辑：边界笔记 · 等待保存', exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(editor).toHaveCount(0);
  await expect(
    pending.getByRole('button', { name: '继续编辑：边界笔记 · 等待保存', exact: true }),
  ).toBeVisible();

  await switchAccount(page, pages, 'knowledge_other');
  await expect(pending).toHaveCount(0);
  await expect(page.getByText('边界笔记 · 等待保存', { exact: true })).toHaveCount(0);
  await switchAccount(page, pages, 'knowledge_reader');
  await pending.getByRole('button', { name: '继续编辑：边界笔记 · 等待保存', exact: true }).click();
  await expect(editor.getByLabel('标题', { exact: true })).toHaveValue('边界笔记 · 等待保存');
  await editor.getByRole('button', { name: '保存经验卡', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(page).not.toHaveURL(/experience=/);
  await expect(pending).toHaveCount(0);
  await expect(
    page
      .locator('.knowledge-experiences article')
      .getByRole('heading', { name: '边界笔记 · 等待保存', exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(editor).toHaveCount(0);
  await expect(pending).toHaveCount(0);

  await page.goto(target(pages, '/knowledge?experience=' + cards.boundary));
  await editor.getByLabel('标题', { exact: true }).fill('这一份编辑应被取消');
  await editor.getByRole('button', { name: '取消编辑', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(page).not.toHaveURL(/experience=/);
  await page.reload();
  await expect(editor).toHaveCount(0);
  await expect(pending).toHaveCount(0);
  await page.goto(target(pages, '/knowledge?experience=' + cards.boundary));
  await expect(editor.getByLabel('标题', { exact: true })).toHaveValue('边界笔记 · 等待保存');
});

test('stale experience must be reconfirmed and edited cards do not offer a failing refresh', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  const cards = await prepare(page, pages);
  const experiences = page.locator('.knowledge-experiences article');
  await expect(experiences.first().getByRole('button', { name: '刷新草稿', exact: true })).toBeDisabled();
  await page.goto(target(pages, '/knowledge?experience=' + cards.stale));
  const editor = page.locator('#experience-editor');
  const confirmation = editor.getByLabel('我已核对内容及关联知识点，允许用于检索', { exact: true });
  await expect(confirmation).not.toBeChecked();
  await editor.getByRole('button', { name: '保存经验卡', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const stale = experiences.filter({ has: page.getByRole('heading', { name: '旧匹配笔记', exact: true }) });
  await expect(stale.locator('.tag')).toHaveText('草稿');
  await page.getByLabel('搜索知识与经验').fill('strings');
  await page.getByRole('button', { name: '检索资料', exact: true }).click();
  await expect(page.getByRole('region', { name: '检索结果' })).not.toContainText('旧匹配笔记');
  await stale.getByRole('button', { name: '编辑与确认', exact: true }).click();
  await confirmation.check();
  await editor.getByRole('button', { name: '保存经验卡', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(stale.locator('.tag')).toHaveText('已确认');
  await page.getByRole('button', { name: '检索资料', exact: true }).click();
  await expect(page.getByRole('region', { name: '检索结果' })).toContainText('旧匹配笔记');
});

test('a restored local edit requires review when the saved experience has changed', async ({
  page,
}, info) => {
  test.skip(info.project.name === 'pages', 'This simulates another client updating the shared HTTP store.');
  const cards = await prepare(page, false);
  await page.goto('/knowledge?experience=' + cards.boundary);
  const editor = page.locator('#experience-editor');
  await editor.getByLabel('标题', { exact: true }).fill('本地未保存版本');
  await expect(editor.getByText('编辑已暂存在本浏览器，刷新后可继续。', { exact: true })).toBeVisible();
  const state = await (await page.request.get('/api/learning/state')).json();
  const saved = state.records.find((record: { id: string }) => record.id === cards.boundary);
  const response = await page.request.post('/api/learning/card', {
    headers: { 'X-Review-App': '1' },
    data: { ...saved, title: '另一个窗口已保存版本' },
  });
  expect(response.ok()).toBe(true);
  await page.reload();
  await expect(editor.getByLabel('标题', { exact: true })).toHaveValue('本地未保存版本');
  await expect(
    editor.getByText('这张卡的已保存版本发生变化。你的本地编辑已保留，请对照后再保存。', { exact: true }),
  ).toBeVisible();
  await expect(editor.getByRole('button', { name: '保存经验卡', exact: true })).toBeDisabled();
  await editor.getByText('查看当前已保存版本', { exact: true }).click();
  await expect(editor.getByText('另一个窗口已保存版本', { exact: true })).toBeVisible();
  await editor.getByLabel('我已对照当前版本，保存本地编辑', { exact: true }).check();
  await expect(editor.getByRole('button', { name: '保存经验卡', exact: true })).toBeEnabled();
  await editor.getByRole('button', { name: '保存经验卡', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(
    page
      .locator('.knowledge-experiences article')
      .getByRole('heading', { name: '本地未保存版本', exact: true }),
  ).toBeVisible();
});

test('unavailable browser storage preserves current editing and still allows an explicit save', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  const cards = await prepare(page, pages);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('Storage is unavailable for this test', 'SecurityError');
      },
    });
  });
  await page.goto(target(pages, '/knowledge?card=binary-search&experience=' + cards.boundary));
  // pages 版是 hash 路由：若已在同一路径下，goto 只改 hash、不重载文档，
  // addInitScript 不会生效，需要显式 reload 让 localStorage 禁用脚本注入。
  await page.reload();
  const article = page.getByRole('article', { name: '知识正文' });
  await article.getByRole('button', { name: '收藏知识', exact: true }).click();
  await expect(page.getByRole('region', { name: '我的知识书架' })).toContainText(
    '浏览器暂时无法保存阅读记录',
  );
  await expect(article.getByRole('button', { name: '取消收藏', exact: true })).toBeVisible();
  const editor = page.locator('#experience-editor');
  await editor.getByLabel('标题', { exact: true }).fill('存储不可用时手动保存');
  await expect(
    page.getByText('本地暂存失败，编辑仍保留在本页；请保存经验卡后再离开或刷新。', { exact: true }),
  ).toBeVisible();
  await expect(editor.getByLabel('标题', { exact: true })).toHaveValue('存储不可用时手动保存');
  await editor.getByRole('button', { name: '保存经验卡', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await page.reload();
  await expect(
    page
      .locator('.knowledge-experiences article')
      .getByRole('heading', { name: '存储不可用时手动保存', exact: true }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});
