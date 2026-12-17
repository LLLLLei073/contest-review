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

/** 星澪教练页地址：M1 起从 `/` 迁到 `/coach`。 */
const coach = (pages: boolean) => (pages ? './#/coach' : '/coach');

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
    // 「慢速」：给「生成中用户上滚」留出时间窗。
    if (request.messages.some((m: { content?: string }) => m.content?.includes('慢速')))
      await new Promise((resolve) => setTimeout(resolve, 1200));
    const final = request.messages.at(-1)?.role === 'tool';
    // 「很慢」：工具跑完后停几秒再回话，给「生成中」留出一个确定的时间窗。
    if (final && request.messages.some((m: { content?: string }) => m.content?.includes('很慢')))
      await new Promise((resolve) => setTimeout(resolve, 4000));
    // 「交错」：模型先说一句，再调工具 —— 正文与轨迹必须同序出现。
    const interleaved = request.messages.some((m: { content?: string }) => m.content?.includes('交错'));
    // 「卡片」：调一个会产出卡片的只读工具（错题检索）。
    const card = request.messages.some((m: { content?: string }) => m.content?.includes('卡片'));
    const tool = {
      id: 'snapshot',
      type: 'function',
      function: { name: card ? 'problem_query' : 'learning_snapshot', arguments: '{}' },
    };
    if (request.stream) {
      const chunks = final
        ? [{ role: 'assistant', content: '星澪已查询真实学习记录。我们先讲直觉，再讲证明。' }]
        : interleaved
          ? [
              { role: 'assistant', content: '我先看一下你的学习记录。' },
              { role: 'assistant', tool_calls: [{ ...tool, index: 0 }] },
            ]
          : [{ role: 'assistant', tool_calls: [{ ...tool, index: 0 }] }];
      const body =
        chunks
          .map(
            (delta) =>
              'data: ' +
              JSON.stringify({
                id: 'chat-fixture',
                object: 'chat.completion.chunk',
                created: 1,
                model: 'fixture',
                choices: [{ index: 0, delta, finish_reason: null }],
              }) +
              '\n\n',
          )
          .join('') +
        'data: ' +
        JSON.stringify({
          id: 'chat-fixture',
          object: 'chat.completion.chunk',
          created: 1,
          model: 'fixture',
          choices: [{ index: 0, delta: {}, finish_reason: final ? 'stop' : 'tool_calls' }],
        }) +
        '\n\ndata: [DONE]\n\n';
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
                : {
                    role: 'assistant',
                    content: interleaved ? '我先看一下你的学习记录。' : '',
                    tool_calls: [tool],
                  },
            },
          ],
        },
        headers: { 'Access-Control-Allow-Origin': '*' },
      });
  });
}

/**
 * 模型连着两次请求同一个工具、同一组参数。
 *
 * 服务端会复用结果（不重复执行），但对话里也只该出现一条轨迹。
 */
async function mockRepeatingModel(page: import('@playwright/test').Page) {
  await page.route('https://astra.fixture/v1/chat/completions', async (route) => {
    const request = route.request().postDataJSON();
    const toolResults = request.messages.filter((m: { role: string }) => m.role === 'tool');
    const final = toolResults.length >= 2;
    const tool = {
      id: 'snapshot-' + toolResults.length,
      type: 'function',
      function: { name: 'learning_snapshot', arguments: '{}' },
    };
    if (request.stream) {
      const chunks = final
        ? [{ role: 'assistant', content: '星澪已查询真实学习记录。我们先讲直觉，再讲证明。' }]
        : [{ role: 'assistant', tool_calls: [{ ...tool, index: 0 }] }];
      const body =
        chunks
          .map(
            (delta) =>
              'data: ' +
              JSON.stringify({
                id: 'chat-fixture',
                object: 'chat.completion.chunk',
                created: 1,
                model: 'fixture',
                choices: [{ index: 0, delta, finish_reason: null }],
              }) +
              '\n\n',
          )
          .join('') +
        'data: ' +
        JSON.stringify({
          id: 'chat-fixture',
          object: 'chat.completion.chunk',
          created: 1,
          model: 'fixture',
          choices: [{ index: 0, delta: {}, finish_reason: final ? 'stop' : 'tool_calls' }],
        }) +
        '\n\ndata: [DONE]\n\n';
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

test('coach page shows real cards without waiting for the model and keeps the conversation', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (pages) {
    await mockCodeforces(page);
    await mockModel(page);
  }
  await restoreBackup(page, pages);

  await page.goto(coach(pages));
  await expect(page.getByRole('heading', { name: '想从哪里继续？' })).toBeVisible();
  // 首屏概况来自真实数据（直调工具），但对话里只留一行工具轨迹，不铺开卡片。
  const briefing = page.locator('.agent-trace').filter({ hasText: '今日概况' }).first();
  await expect(briefing).toBeVisible();
  const dataHref = await briefing.getByRole('link', { name: '查看数据' }).getAttribute('href');
  expect(dataHref).not.toMatch(/classic/);
  expect(dataHref).toMatch(pages ? /#\/$/ : /^\/$/);
  await expect(page.locator('.astra-dialog .agent-card')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('agent-home-desktop.png'), fullPage: true });
  // 示例话术是纯文字，点按只填充输入框，不直接触发工具。
  await page.getByTestId('home-suggestion-2').click();
  await expect(page.getByLabel('发送给星澪的消息')).toHaveValue('把到期的题排出来');
  // 与模型对话仍然可用。
  await page.getByLabel('发送给星澪的消息').fill('我的学习进度如何？');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect(page.locator('.astra-message.assistant').last()).toContainText('星澪已查询真实学习记录');
  await page.setViewportSize({ width: 390, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('agent-home-mobile.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('home always opens today training, classic redirects and companion keeps its query on /coach', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  if (pages) await mockCodeforces(page);
  await restoreBackup(page, pages);
  await page.goto(pages ? './#/' : '/');
  await expect(page.getByRole('heading', { name: '今日训练' })).toBeVisible();
  await expect(page.locator('.astra-composer')).toHaveCount(0);
  await expect(page.locator('.tab-bar a')).toHaveText(['今日', '错题', '我的']);
  await expect(page.locator('.growth-hero')).toHaveCount(0);
  await page.goto(pages ? './#/classic?view=plan' : '/classic?view=plan');
  await expect(page).toHaveURL(pages ? /#\/\?view=plan/ : /\/\?view=plan/);
  await expect(page.getByRole('heading', { name: '今日训练' })).toBeVisible();
  await page.goto(pages ? './#/companion?problemKey=9800%3AA' : '/companion?problemKey=9800%3AA');
  await expect(page).toHaveURL(pages ? /#\/coach\?problemKey=/ : /\/coach\?problemKey=/);
  await expect(page.getByRole('heading', { name: '想从哪里继续？' })).toBeVisible();
  await expect(page.locator('.astra-composer')).toHaveCount(1);
});

test('tool traces read in call order and never repeat the same call twice', async ({ page }, info) => {
  const pages = info.project.name === 'pages';
  if (pages) {
    await mockCodeforces(page);
    await mockRepeatingModel(page);
  }
  await restoreBackup(page, pages);
  await page.goto(coach(pages));
  await expect(page.getByRole('heading', { name: '想从哪里继续？' })).toBeVisible();

  // 「重复调用」标记让夹具模型连着两次请求同一个工具、同一组参数。
  await page.getByLabel('发送给星澪的消息').fill('这周该练什么？重复调用');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect(page.locator('.astra-message.assistant').last()).toContainText('星澪已查询真实学习记录');

  // 同一工具同一参数被模型请求了两次：对话里只该出现一条轨迹。
  const traces = page.locator('.astra-message.assistant').last().locator('.agent-trace');
  await expect(traces.filter({ hasText: '学习概况' })).toHaveCount(1);

  // 工具轨迹出现在正文之前，而不是被压在回答下方。
  const order = await page.evaluate(() => {
    const message = document.querySelector('.astra-message.assistant:last-of-type');
    if (!message) return null;
    const children = Array.from(message.children);
    const traceIndex = children.findIndex((c) => c.classList.contains('agent-trace'));
    const textIndex = children.findIndex((c) => c.classList.contains('markdown'));
    return { traceIndex, textIndex };
  });
  expect(order).not.toBeNull();
  expect(order!.traceIndex).toBeGreaterThanOrEqual(0);
  expect(order!.traceIndex).toBeLessThan(order!.textIndex);
});

test('body text and tool traces interleave in the order they really happened', async ({ page }, info) => {
  const pages = info.project.name === 'pages';
  if (pages) {
    await mockCodeforces(page);
    await mockModel(page);
  }
  await restoreBackup(page, pages);
  await page.goto(coach(pages));
  await expect(page.getByRole('heading', { name: '想从哪里继续？' })).toBeVisible();

  // 「交错」：模型先说一句，再调工具，最后给结论。
  await page.getByLabel('发送给星澪的消息').fill('交错 这周该练什么？');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect(page.locator('.astra-message.assistant').last()).toContainText('星澪已查询真实学习记录');

  // 三段必须按真实发生顺序排：正文 → 工具轨迹 → 正文（轨迹不能堆在正文下方）。
  const kinds = await page.evaluate(() => {
    const message = document.querySelector('.astra-message.assistant:last-of-type');
    if (!message) return null;
    return Array.from(message.children)
      .filter((c) => c.classList.contains('markdown') || c.classList.contains('agent-trace'))
      .map((c) => (c.classList.contains('agent-trace') ? 'tool' : 'text'));
  });
  expect(kinds).toEqual(['text', 'tool', 'text']);

  // 用户气泡显示的是用户自己的话：不能被那一轮的助手内容顶替（runId 相同，内容不同）。
  await expect(page.locator('.astra-message.user').last()).toContainText('交错 这周该练什么？');
  await expect(page.locator('.astra-message.user')).toHaveCount(1);
  await expect(page.locator('.astra-message.user .agent-trace')).toHaveCount(0);
  // 同一次调用在整段对话里只出现一条轨迹。
  await expect(page.locator('.astra-message.assistant .agent-trace')).toHaveCount(1);
});

test('a tool that produces a card is shown once while the answer is still generating', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  if (pages) {
    await mockCodeforces(page);
    await mockModel(page);
  }
  await restoreBackup(page, pages);
  await page.goto(coach(pages));
  await expect(page.getByRole('heading', { name: '想从哪里继续？' })).toBeVisible();

  // 「卡片」：模型调一个会产出卡片的只读工具；「很慢」把回答拖后，留出生成中的时间窗。
  await page.getByLabel('发送给星澪的消息').fill('很慢 卡片 这周该练什么？');
  await page.getByRole('button', { name: '发送', exact: true }).click();

  // 生成中：这条工具已经在「生成中的轨迹」里出现过一次，
  // 不能再作为卡片单独成行 —— 否则同一批工具会显示两遍。
  await expect(page.locator('.agent-traces-live .agent-trace')).toHaveCount(1);
  // 在页面里连续采样：同一时刻最多只该有一条轨迹。
  // （不断言「某一刻为 0」：DOM 重建的瞬间会短暂为 0，那种断言会漏判。）
  const maxTraces = await page.evaluate(async () => {
    let max = 0;
    const started = Date.now();
    while (Date.now() - started < 2000) {
      max = Math.max(max, document.querySelectorAll('.astra-log .agent-trace').length);
      await new Promise((r) => setTimeout(r, 50));
    }
    return max;
  });
  expect(maxTraces).toBe(1);

  // 本轮结束：轨迹由助手消息接手，仍然只有一条。
  await expect(page.locator('.astra-message.assistant').last()).toContainText('星澪已查询真实学习记录');
  await expect(page.locator('.astra-message.assistant .agent-trace')).toHaveCount(1);
  await expect(page.locator('.agent-trace-standalone')).toHaveCount(0);
});

test('the conversation follows new output to the bottom', async ({ page }, info) => {
  const pages = info.project.name === 'pages';
  if (pages) {
    await mockCodeforces(page);
    await mockModel(page);
  }
  await restoreBackup(page, pages);
  await page.goto(coach(pages));
  await expect(page.getByRole('heading', { name: '想从哪里继续？' })).toBeVisible();

  // 视口压矮一点，让对话区真的能滚动。
  await page.setViewportSize({ width: 1440, height: 420 });
  // 多聊几句，让内容溢出滚动容器。
  for (const text of ['我的学习进度如何？', '这周该练什么？', '看看这个月的变化？']) {
    await page.getByLabel('发送给星澪的消息').fill(text);
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect(page.locator('.astra-message.assistant').last()).toContainText('星澪已查询真实学习记录');
  }

  // 视口跟着输出走到了底部：新内容不会落在看不见的地方。
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const log = document.querySelector('.astra-log');
        if (!log) return Number.MAX_SAFE_INTEGER;
        return log.scrollHeight - log.scrollTop - log.clientHeight;
      }),
    )
    .toBeLessThan(80);
});

/**
 * 用户在生成中上滚：视口不该被拽回底部。
 *
 * 必须等「这一轮的新输出真的开始长了」再上滚 —— 上一轮的助手消息里已经有同样的
 * 文案，先断言它会立刻通过，测的就不是生成过程了。
 */
async function scrollUpDuringGeneration(page: import('@playwright/test').Page) {
  const before = await page.locator('.astra-message.assistant').count();
  await page.getByLabel('发送给星澪的消息').fill('慢速 我的学习进度如何？');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  // 新一轮落地：助手消息多了一条。
  await expect
    .poll(() => page.locator('.astra-message.assistant').count(), { timeout: 30000 })
    .toBeGreaterThan(before);
  // 用户主动上滚到顶。
  await page.evaluate(() => {
    const log = document.querySelector('.astra-log');
    if (log) log.scrollTop = 0;
  });
  // 继续采样：输出还在增长，视口也不能被拽回底部。
  const tops = await page.evaluate(async () => {
    const log = document.querySelector('.astra-log');
    const seen: number[] = [];
    for (let i = 0; i < 12; i++) {
      seen.push(Math.round(log?.scrollTop ?? -1));
      await new Promise((r) => setTimeout(r, 200));
    }
    return seen;
  });
  return Math.max(...tops);
}

test('a view the user scrolled up is not dragged back to the bottom', async ({ page }, info) => {
  const pages = info.project.name === 'pages';
  if (pages) {
    await mockCodeforces(page);
    await mockModel(page);
  }
  await restoreBackup(page, pages);
  await page.goto(coach(pages));
  await expect(page.getByRole('heading', { name: '想从哪里继续？' })).toBeVisible();

  // 视口压矮一点，让对话区真的能滚动。
  await page.setViewportSize({ width: 1440, height: 420 });
  for (const text of ['我的学习进度如何？', '这周该练什么？', '看看这个月的变化？']) {
    await page.getByLabel('发送给星澪的消息').fill(text);
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect(page.locator('.astra-message.assistant').last()).toContainText('星澪已查询真实学习记录');
  }

  const stayedUp = await scrollUpDuringGeneration(page);
  expect(stayedUp).toBeLessThan(80);
});

test('a scrolled-up view is respected even when the chat area renders after mount', async ({
  page,
}, info) => {
  // 默认首页模式是 auto：要先探测状态才决定用对话视图，对话区晚于组件挂载出现。
  // 滚动监听若只在挂载时挂一次就会整个漏掉，用户上滚会被拽回底部（线上真缺陷）。
  const pages = info.project.name === 'pages';
  if (pages) {
    await mockCodeforces(page);
    await mockModel(page);
  }
  await restoreBackup(page, pages);
  await page.goto(coach(pages));
  await expect(page.getByRole('heading', { name: '想从哪里继续？' })).toBeVisible();

  await page.setViewportSize({ width: 1440, height: 420 });
  for (const text of ['我的学习进度如何？', '这周该练什么？', '看看这个月的变化？']) {
    await page.getByLabel('发送给星澪的消息').fill(text);
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect(page.locator('.astra-message.assistant').last()).toContainText('星澪已查询真实学习记录');
  }

  const stayedUp = await scrollUpDuringGeneration(page);
  expect(stayedUp).toBeLessThan(80);
});

test('conversation history is reachable, named by the first message and survives a reload', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  if (pages) {
    await mockCodeforces(page);
    await mockModel(page);
  }
  await restoreBackup(page, pages);
  await page.goto(coach(pages));
  await expect(page.getByRole('heading', { name: '想从哪里继续？' })).toBeVisible();

  // 聊一句，产生一段可回溯的对话。
  await page.getByLabel('发送给星澪的消息').fill('我的学习进度如何？');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect(page.locator('.astra-message.assistant').last()).toContainText('星澪已查询真实学习记录');
  // 工具轨迹随回答一起落在对话里：只点出调用了什么。
  await expect(page.locator('.agent-trace').filter({ hasText: '学习概况' }).first()).toBeVisible();

  // 历史抽屉：按首条消息命名，能翻回这段对话。
  await page.getByRole('button', { name: '历史对话', exact: true }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText('我的学习进度如何');
  await expect(drawer.locator('.session-item')).toHaveCount(1);
  await drawer.getByRole('button', { name: '关闭历史对话' }).click();

  // 刷新后回到同一段对话：消息与工具轨迹都落库了。
  await page.reload();
  await expect(page.locator('.astra-message.assistant').last()).toContainText('星澪已查询真实学习记录');
  await expect(page.locator('.agent-trace').filter({ hasText: '学习概况' }).first()).toBeVisible();
});
