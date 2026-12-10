import { test, expect } from '@playwright/test';
import { acceptConfirm } from './helpers/confirm';
import { Store } from '../../server/store';
import { mockCodeforces } from '../browser-fixture';

function fixture() {
  const s = new Store(':memory:');
  s.activate('astra_home');
  s.manualProblem('astra_home', {
    contestId: 9800,
    index: 'A',
    name: 'Agent 首页样例题',
    tags: ['math'],
    rating: 1100,
  });
  s.externalPut('ai', 'config', {
    baseUrl: 'https://astra.fixture/v1',
    apiKey: 'fixture',
    model: 'fixture',
  });
  const b = s.backup();
  s.close();
  return b;
}

/** 固定首页模式：必须在任何导航之前设置（Pages 的 hash 跳转不会重新加载文档）。 */
async function setHomeMode(page: import('@playwright/test').Page, mode: 'agent' | 'classic') {
  await page.addInitScript((value) => {
    try {
      window.localStorage.setItem('contest-review:home-mode', value);
    } catch {
      /* 隐私模式下不可写 */
    }
  }, mode);
}

async function restoreBackup(page: import('@playwright/test').Page, pages: boolean) {
  await page.goto(pages ? './#/settings?view=backup' : '/settings?view=backup');
  await page.getByLabel('选择备份文件').setInputFiles({
    name: 'agent-home.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(fixture())),
  });
  await page.getByRole('button', { name: '恢复此备份' }).click();
  await acceptConfirm(page);
  await expect(page.locator('.profile-chip')).toContainText('astra_home');
}

/** Pages 版由浏览器直连模型接口，需要拦截并回放固定回答。 */
async function mockModel(page: import('@playwright/test').Page) {
  await page.route('https://astra.fixture/v1/chat/completions', async (route) => {
    const request = route.request().postDataJSON();
    const final = request.messages.at(-1)?.role === 'tool';
    const tool = {
      id: 'snapshot',
      type: 'function',
      function: { name: 'learning_snapshot', arguments: '{}' },
    };
    if (request.stream) {
      const chunks = final
        ? [{ role: 'assistant', content: '星澪已查询真实学习记录。我们先讲直觉，再讲证明。' }]
        : [{ role: 'assistant', tool_calls: [{ ...tool, index: 0 }] }];
      const body =
        chunks
          .map((delta) => 'data: ' + JSON.stringify({
            id: 'chat-fixture',
            object: 'chat.completion.chunk',
            created: 1,
            model: 'fixture',
            choices: [{ index: 0, delta, finish_reason: null }],
          }) + '\n\n')
          .join('') +
        'data: ' + JSON.stringify({
          id: 'chat-fixture',
          object: 'chat.completion.chunk',
          created: 1,
          model: 'fixture',
          choices: [{ index: 0, delta: {}, finish_reason: final ? 'stop' : 'tool_calls' }],
        }) + '\n\ndata: [DONE]\n\n';
      await route.fulfill({
        contentType: 'text/event-stream',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body,
      });
    } else
      await route.fulfill({
        json: {
          id: 'chat-fixture',
          choices: [
            {
              index: 0,
              finish_reason: final ? 'stop' : 'tool_calls',
              message: final
                ? { role: 'assistant', content: '星澪已查询真实学习记录。我们先讲直觉，再讲证明。' }
                : { role: 'assistant', content: '', tool_calls: [tool] },
            },
          ],
        },
        headers: { 'Access-Control-Allow-Origin': '*' },
      });
  });
}

test('agent home shows real cards without waiting for the model, and degrades to the classic view', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (pages) {
    await mockCodeforces(page);
    await mockModel(page);
  }
  await setHomeMode(page, 'agent');
  await restoreBackup(page, pages);

  await page.goto(pages ? './#/' : '/');
  await expect(page.getByRole('heading', { name: '智能对话' })).toBeVisible();
  // 首屏卡片来自真实数据（直调工具），不依赖模型回复。
  await expect(page.locator('.agent-card').first()).toBeVisible();
  await expect(page.locator('.agent-card').first()).toContainText('今日题单');
  await page.screenshot({ path: info.outputPath('agent-home-desktop.png'), fullPage: true });
  // 快捷指令直调工具，产出错题库卡片。
  await page.getByRole('button', { name: '到期复习' }).click();
  await expect(page.locator('.agent-card').filter({ hasText: '错题库' }).first()).toBeVisible();
  // 与模型对话仍然可用。
  await page.getByLabel('发送给星澪的消息').fill('我的学习进度如何？');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect(page.locator('.astra-message.assistant').last()).toContainText('星澪已查询真实学习记录');
  await page.setViewportSize({ width: 390, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('agent-home-mobile.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('classic mode keeps the classic training view reachable', async ({ page }, info) => {
  const pages = info.project.name === 'pages';
  if (pages) await mockCodeforces(page);
  await setHomeMode(page, 'classic');
  await restoreBackup(page, pages);
  await page.goto(pages ? './#/' : '/');
  await expect(page.getByRole('heading', { name: '今日训练' })).toBeVisible();
  await expect(page.locator('.agent-degrade')).toContainText('经典模式');
});
