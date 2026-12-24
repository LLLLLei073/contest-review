import { test, expect, type Page } from '@playwright/test';
import { acceptConfirm } from './helpers/confirm';
import { Store } from '../../server/store';
import { localDay } from '../../shared/core-store';
import { emptyReview } from '../../shared/domain';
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

/** 星澪对话首页：M2 起回到 `/`，旧 `/coach` 保留重定向。 */
const home = (pages: boolean) => (pages ? './#/' : '/');

/**
 * 动态日期夹具（与真实时钟对齐）：今天题单含 3 道复习（2 到期 + 1 待复盘）、
 * 明天到期复习、本周数学目标、50 题公开题库。`ai` 为 true 时带 AI 配置。
 */
function trainingFixture(ai: boolean) {
  const now = new Date();
  const noon = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  const old = localDay(new Date(noon.getTime() - 7 * 86400000));
  const tomorrowDate = new Date(noon.getTime() + 86400000);
  const s = new Store(':memory:');
  s.activate('kaze');
  s.saveWeeklyGoal({ mode: 'focus', categories: ['数学'] }, noon);
  const submissions = ['A', 'B', 'C', 'D'].map((index, i) => ({
    id: 7000 + i,
    contestId: 2500,
    creationTimeSeconds: Math.floor(new Date(`${old}T10:00:00+08:00`).getTime() / 1000) + i,
    problem: { contestId: 2500, index, name: `Task 2500${index}`, rating: 1200, tags: ['math'] },
    verdict: 'WRONG_ANSWER',
    programmingLanguage: 'GNU C++20',
    author: { participantType: 'PRACTICE' },
  }));
  s.ingest('kaze', submissions);
  s.saveReview('kaze', '2500:A', {
    ...emptyReview(),
    status: 'reviewing',
    nextReview: new Date(noon.getTime() - 3 * 86400000).toISOString(),
  });
  s.saveReview('kaze', '2500:B', {
    ...emptyReview(),
    status: 'reviewing',
    nextReview: new Date(tomorrowDate.getTime()).toISOString(),
  });
  s.saveReview('kaze', '2500:C', {
    ...emptyReview(),
    status: 'reviewing',
    nextReview: noon.toISOString(),
  });
  s.enrich(
    'kaze',
    [],
    [],
    Array.from({ length: 50 }, (_, i) => ({
      contestId: 2100 + i,
      index: 'A',
      name: `Catalog ${i}`,
      rating: 1000 + (i % 5) * 100,
      tags: [i % 4 === 3 ? 'dp' : 'math'],
    })),
  );
  s.combinedTrainingDay(noon);
  if (ai)
    s.externalPut('ai', 'config', {
      baseUrl: 'https://astra.fixture/v1',
      apiKey: 'fixture',
      model: 'fixture',
    });
  const backup = s.backup();
  s.close();
  return backup;
}

async function restoreBackup(page: Page, pages: boolean, backup: unknown = fixture(), handle = 'astra_home') {
  await page.goto(pages ? './#/settings?view=backup' : '/settings?view=backup');
  await page.getByLabel('选择备份文件').setInputFiles({
    name: 'agent-home.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await page.getByRole('button', { name: '恢复此备份' }).click();
  await acceptConfirm(page);
  // 同一账号连续恢复时 profile-chip 原本就匹配：必须等恢复完成提示，避免带着上一轮数据离开。
  await expect(page.getByText('备份恢复完成')).toBeVisible();
  await expect(page.locator('.profile-chip')).toContainText(handle);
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
    // 计划类写操作：模型只能通过 propose_change 生成待确认方案。
    const userText =
      request.messages
        .filter((m: { role?: string }) => m.role === 'user')
        .map((m: { content?: string }) => String(m.content ?? ''))
        .at(-1) ?? '';
    const planChange = userText.includes('调题单');
    const weeklyChange = userText.includes('换图论');
    const programChange = userText.includes('七天计划');
    const battleChange = userText.includes('连战');
    const proposeArgs = battleChange
      ? { action: 'battle', input: { count: 3, domain: '图论', includeNew: false } }
      : planChange
        ? { action: 'plan', input: { date: 'today', removeKeys: ['2500:D'] } }
        : programChange
          ? { action: 'program', input: { duration: 7, focus: ['数学'], dailyCount: 6 } }
          : weeklyChange
            ? { action: 'weekly', input: { categories: ['图论'] } }
            : { action: 'review', input: { problemKey: '9800:A', patch: { rootCause: '星澪帮助确认边界' } } };
    const change = planChange || weeklyChange || programChange || battleChange;
    const tool = {
      id: 'snapshot',
      type: 'function',
      function: {
        name: card ? 'problem_query' : change ? 'propose_change' : 'learning_snapshot',
        arguments: card ? '{}' : change ? JSON.stringify(proposeArgs) : '{}',
      },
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

  await page.goto(home(pages));
  await expect(page.locator('.home-welcome')).toContainText('欢迎');
  // 空态只有这一句：首屏概况不自动铺开，也没有卡片。
  await expect(page.locator('.agent-trace')).toHaveCount(0);
  await expect(page.locator('.astra-dialog .agent-card')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('agent-home-desktop.png'), fullPage: true });
  // 与模型对话仍然可用；概况由智能体自己调工具取回，仍然来自真实数据。
  await page.getByLabel('发送给星澪的消息').fill('我的学习进度如何？');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect(page.locator('.astra-message.assistant').last()).toContainText('星澪已查询真实学习记录');
  const briefing = page.locator('.agent-trace').filter({ hasText: '学习概况' }).first();
  await expect(briefing).toBeVisible();
  const dataHref = await briefing.getByRole('link', { name: '查看数据' }).getAttribute('href');
  expect(dataHref).not.toMatch(/classic/);
  expect(dataHref).toMatch(pages ? /#\/statistics$/ : /^\/statistics$/);
  await expect(page.locator('.astra-dialog .agent-card')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('agent-home-mobile.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('home is the agent console with calendar, classic goes to today training and legacy chat links keep their query', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  if (pages) await mockCodeforces(page);
  await restoreBackup(page, pages);
  await page.goto(home(pages));
  await expect(page.locator('.home-welcome')).toContainText('欢迎');
  await expect(page.locator('.astra-composer')).toHaveCount(1);
  await expect(page.getByTestId('home-calendar-trigger')).toBeVisible();
  // 今日概览已从首页撤下：状态行、行动块都不再渲染。
  await expect(page.locator('.home-today-bar')).toHaveCount(0);
  await expect(page.locator('.home-lead')).toHaveCount(0);
  await expect(page.locator('.tab-bar a')).toHaveText(['今日', '连战', '我的']);
  await expect(page.locator('.growth-hero')).toHaveCount(0);

  // 旧首页整体迁到 /today：/classic 与旧子视图参数都落到今日训练工作台。
  await page.goto(pages ? './#/classic?view=plan' : '/classic?view=plan');
  await expect(page).toHaveURL(/\/today\?view=plan/);
  await expect(page.getByRole('heading', { name: '今日训练' })).toBeVisible();
  await page.goto(pages ? './#/?view=plan' : '/?view=plan');
  await expect(page).toHaveURL(/\/today\?view=plan/);
  await expect(page.getByRole('heading', { name: '今日训练' })).toBeVisible();

  // 旧对话深链保留 query 并汇入首页。
  for (const legacy of ['/companion', '/coach']) {
    await page.goto(pages ? `./#${legacy}?problemKey=9800%3AA` : `${legacy}?problemKey=9800%3AA`);
    await expect(page).toHaveURL(/\/\?problemKey=9800/);
    await expect(page.locator('.home-welcome')).toContainText('欢迎');
    await expect(page.locator('.astra-composer')).toHaveCount(1);
  }
});

test('unconfigured AI degrades on home while the calendar, today plan and entries still work', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  if (pages) await mockCodeforces(page);
  await restoreBackup(page, pages, trainingFixture(false), 'kaze');
  await page.goto(home(pages));
  await expect(page.locator('.home-welcome')).toContainText('欢迎');
  const degrade = page.locator('.home-degrade');
  await expect(degrade).toContainText('还没有配置 AI 接口');
  await expect(degrade.getByRole('link', { name: '配置 AI 接口' })).toHaveAttribute(
    'href',
    /\/settings\?view=ai/,
  );
  await expect(degrade.getByRole('link', { name: '去今日训练' })).toHaveAttribute('href', /\/today$/);
  // 未配置 AI 时不出现输入框；今日概览（状态行、行动块）也不在首页。
  await expect(page.locator('.astra-composer')).toHaveCount(0);
  await expect(page.locator('.home-suggestions')).toHaveCount(0);
  await expect(page.locator('.home-shortcuts')).toHaveCount(0);
  await expect(page.locator('.home-today-bar')).toHaveCount(0);

  // 日历不依赖 AI：打开即可看到今天题单、到期复习与本周目标。
  const trigger = page.getByTestId('home-calendar-trigger');
  await expect(trigger).toHaveAttribute('aria-label', /日历与活动/);
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: '日历与活动' });
  await expect(dialog).toBeVisible();
  const now = new Date();
  await expect(dialog.locator('.hc-month-nav h2')).toHaveText(`${now.getFullYear()} 年 ${now.getMonth() + 1} 月`);
  const day = dialog.locator('.hc-day');
  await expect(day).toContainText('当日题单');
  await expect(day).toContainText('Task 2500D');
  await expect(day).toContainText('待复盘');
  await expect(day).toContainText('到期复习');
  await expect(day).toContainText('逾期');
  const weekly = dialog.locator('.hc-card').filter({ hasText: '本周目标' });
  await expect(weekly).toContainText('专注 · 数学');
  await expect(dialog.locator('.hc-card').filter({ hasText: '长期训练计划' })).toContainText(
    '尚未开启长期训练计划',
  );

  // 无安排的日期给出空态与入口。
  await dialog.locator('.hc-cell[aria-label*="无安排"]').first().click();
  await expect(dialog.locator('.hc-empty')).toContainText('这一天没有排定训练或活动');
  await expect(dialog.locator('.hc-empty').getByRole('link', { name: '去今日训练 →' })).toHaveAttribute(
    'href',
    /\/today$/,
  );

  // 切月与回到今天。
  await dialog.getByRole('button', { name: '下个月' }).click();
  const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  await expect(dialog.locator('.hc-month-nav h2')).toHaveText(
    `${nextMonth.getFullYear()} 年 ${nextMonth.getMonth() + 1} 月`,
  );
  await dialog.getByRole('button', { name: '回到今天' }).click();
  await expect(dialog.locator('.hc-month-nav h2')).toHaveText(`${now.getFullYear()} 年 ${now.getMonth() + 1} 月`);

  // Esc 关闭并恢复焦点。
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('agent plan, weekly goal and program proposals preview first, then update home and calendar after confirmation', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  if (pages) {
    await mockCodeforces(page);
    await mockModel(page);
  }
  await restoreBackup(page, pages, trainingFixture(true), 'kaze');
  await page.goto(home(pages));
  await expect(page.locator('.home-welcome')).toContainText('欢迎');
  await expect(page.locator('.astra-composer')).toHaveCount(1);
  // M6：今日状态行已从首页撤下，今日安排改由日历面板呈现。
  await expect(page.locator('.home-today-bar')).toHaveCount(0);
  const trigger = page.getByTestId('home-calendar-trigger');
  const dialog = page.getByRole('dialog', { name: '日历与活动' });
  await trigger.click();
  await expect(dialog.locator('.hc-day')).toContainText('Task 2500D');
  await dialog.getByRole('button', { name: '关闭日历' }).click();
  await expect(dialog).toHaveCount(0);

  const send = async (text: string) => {
    await page.getByLabel('发送给星澪的消息').fill(text);
    await page.getByRole('button', { name: '发送', exact: true }).click();
  };
  const confirmLatest = async (label: string, preview: RegExp) => {
    const card = page.locator('.astra-proposal').last();
    await expect(card).toContainText(label);
    // 提案卡主视图是人话结构：中文标签 + 前后对照，不出现 JSON 原文。
    const view = card.getByTestId('proposal-view');
    await expect(view).toContainText(preview);
    await expect(view).not.toContainText('{');
    await expect(card.getByTestId('proposal-raw').locator('pre').first()).toBeHidden();
    await expect(card).toContainText('待确认');
    await card.getByRole('button', { name: '确认执行', exact: true }).click();
    await expect(card).toContainText('已执行');
    // 已执行态同样是人话摘要。
    await expect(card.getByTestId('proposal-result')).toContainText(/已写入|已启用|已创建|执行完成/);
    await expect(card.getByTestId('proposal-result')).not.toContainText('{');
  };

  // 1) 调整今日题单：提案先只预览，题单数量不变；确认后才落库并刷新首页与日历。
  await send('调题单：把今天题单里的待复盘题去掉');
  const planCard = page.locator('.astra-proposal').last();
  await expect(planCard).toContainText('调整每日题单');
  const planView = planCard.getByTestId('proposal-view');
  await expect(planView).toContainText('修改前');
  await expect(planView).toContainText('修改后');
  await expect(planView).toContainText('Task 2500D');
  // 确认前只预览：今日题单还没动，日历里仍在。
  await trigger.click();
  await expect(dialog.locator('.hc-day')).toContainText('Task 2500D');
  await dialog.getByRole('button', { name: '关闭日历' }).click();
  await confirmLatest('调整每日题单', /修改后/);
  // 确认后题单才变。
  await trigger.click();
  await expect(dialog.locator('.hc-day')).not.toContainText('Task 2500D');
  await expect(dialog.locator('.hc-day')).toContainText('Task 2500C');
  await dialog.getByRole('button', { name: '关闭日历' }).click();
  await expect(dialog).toHaveCount(0);

  // 2) 修改本周目标：别名归一为正式领域名，确认后日历概览更新。
  await send('换图论：把这周目标改成图论');
  const weeklyCard = page.locator('.astra-proposal').last();
  const weeklyView = weeklyCard.getByTestId('proposal-view');
  await expect(weeklyView).toContainText('图与树');
  await expect(weeklyView).toContainText('专注');
  await expect(dialog).toHaveCount(0);
  await confirmLatest('更新本周目标', /专注/);
  await trigger.click();
  await expect(dialog.locator('.hc-card').filter({ hasText: '本周目标' })).toContainText('专注 · 图与树');
  await dialog.getByRole('button', { name: '关闭日历' }).click();

  // 3) 启用 7 天长期训练计划：确认前不落草稿/计划，确认后首页出现计划日并进入日历。
  await send('七天计划：帮我排一份 7 天训练计划');
  const programCard = page.locator('.astra-proposal').last();
  await expect(programCard.getByTestId('proposal-view')).toContainText('生成 7 天训练计划');
  await confirmLatest('启用长期训练计划', /生成 7 天训练计划/);
  await trigger.click();
  await expect(dialog.locator('.hc-day__program')).toContainText('第 1/7 天');
  await expect(dialog.locator('.hc-card').filter({ hasText: '长期训练计划' })).toContainText('7 天 · 每日 6 题');
  await expect(dialog.locator('.hc-day')).toContainText('长期计划 ·');
  await expect(dialog.locator('.hc-day')).toContainText('第 1/7 天');
  await dialog.getByRole('button', { name: '关闭日历' }).click();
});

test('tool traces read in call order and never repeat the same call twice', async ({ page }, info) => {
  const pages = info.project.name === 'pages';
  if (pages) {
    await mockCodeforces(page);
    await mockRepeatingModel(page);
  }
  await restoreBackup(page, pages);
  await page.goto(home(pages));
  await expect(page.locator('.home-welcome')).toContainText('欢迎');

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
  await page.goto(home(pages));
  await expect(page.locator('.home-welcome')).toContainText('欢迎');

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
  await page.goto(home(pages));
  await expect(page.locator('.home-welcome')).toContainText('欢迎');
  // 空态不铺开首屏概况：对话区此时只有这一句欢迎，采样期内不会有别的轨迹干扰。
  await expect(page.locator('.astra-log .agent-trace')).toHaveCount(0);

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
  await page.goto(home(pages));
  await expect(page.locator('.home-welcome')).toContainText('欢迎');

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
 * M6：进入首页直接定位到最新一条消息；窄屏固定头部吸在顶端，内容从它下面滑过。
 */
test('home opens at the latest message and keeps the fixed header on screen', async ({ page }, info) => {
  const pages = info.project.name === 'pages';
  if (pages) {
    await mockCodeforces(page);
    await mockModel(page);
  }
  await restoreBackup(page, pages);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(home(pages));
  await expect(page.locator('.home-welcome')).toContainText('欢迎');

  // 聊两句，把对话撑到首屏之外。
  for (const text of ['我的学习进度如何？', '这周该练什么？']) {
    await page.getByLabel('发送给星澪的消息').fill(text);
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect(page.locator('.astra-message.assistant').last()).toContainText('星澪已查询真实学习记录');
  }

  // 重新进入（有对话）：直接停在最新一条消息上。
  await page.reload();
  await expect(page.locator('.astra-message.assistant').last()).toContainText('星澪已查询真实学习记录');
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const el = document.scrollingElement;
        if (!el) return Number.MAX_SAFE_INTEGER;
        return el.scrollHeight - el.scrollTop - el.clientHeight;
      }),
    )
    .toBeLessThan(120);

  // 固定头部：内容滚走时它仍贴在视口顶端，不被顶走。
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  const header = await page.evaluate(() => {
    const el = document.querySelector('.home-header');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { top: Math.round(r.top), height: Math.round(r.height) };
  });
  expect(header).not.toBeNull();
  expect(header?.top).toBe(0);
  expect(header?.height).toBeLessThanOrEqual(150);

  // 桌面：对话区自己滚，进入同样停在最新一条。
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await expect(page.locator('.astra-message.assistant').last()).toContainText('星澪已查询真实学习记录');
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const log = document.querySelector('.astra-log');
        if (!log) return Number.MAX_SAFE_INTEGER;
        return log.scrollHeight - log.scrollTop - log.clientHeight;
      }),
    )
    .toBeLessThan(120);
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
  await page.goto(home(pages));
  await expect(page.locator('.home-welcome')).toContainText('欢迎');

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
  await page.goto(home(pages));
  await expect(page.locator('.home-welcome')).toContainText('欢迎');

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
  await page.goto(home(pages));
  await expect(page.locator('.home-welcome')).toContainText('欢迎');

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
