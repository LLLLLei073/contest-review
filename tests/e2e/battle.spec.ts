import { test, expect, type Page } from '@playwright/test';
import { Store } from '../../server/store';
import { localDay } from '../../shared/core-store';
import { emptyReview } from '../../shared/domain';
import { acceptConfirm } from './helpers/confirm';
import { mockCodeforces } from '../browser-fixture';

function battleFixture() {
  const now = new Date();
  const noon = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  const old = localDay(new Date(noon.getTime() - 7 * 86400000));
  const s = new Store(':memory:');
  s.activate('battle_e2e');
  s.saveWeeklyGoal({ mode: 'focus', categories: ['图与树'] }, noon);
  const rows = [
    { index: 'A', tags: ['graphs'], name: 'Graph Due A' },
    { index: 'B', tags: ['trees'], name: 'Graph Due B' },
    { index: 'C', tags: ['graphs'], name: 'Graph Pending C' },
    { index: 'D', tags: ['trees'], name: 'Graph Pending D' },
    { index: 'E', tags: ['math'], name: 'Math Pending E' },
    { index: 'F', tags: ['math'], name: 'Math Pending F' },
  ];
  s.ingest(
    'battle_e2e',
    rows.map((row, i) => ({
      id: 9100 + i,
      contestId: 2600,
      creationTimeSeconds: Math.floor(new Date(`${old}T10:00:00+08:00`).getTime() / 1000) + i,
      problem: {
        contestId: 2600,
        index: row.index,
        name: row.name,
        rating: 1200,
        tags: row.tags,
      },
      verdict: 'WRONG_ANSWER',
      programmingLanguage: 'GNU C++20',
      author: { participantType: 'PRACTICE' },
    })),
  );
  const due = new Date(noon.getTime() - 86400000).toISOString();
  s.saveReview('battle_e2e', '2600:A', {
    ...emptyReview(),
    status: 'reviewing',
    nextReview: due,
    wrongIdea: '忘了判连通性',
    rootCause: '边界条件',
  });
  s.saveReview('battle_e2e', '2600:B', {
    ...emptyReview(),
    status: 'reviewing',
    nextReview: due,
  });
  s.externalPut('ai', 'config', {
    baseUrl: 'https://astra.fixture/v1',
    apiKey: 'fixture',
    model: 'fixture',
  });
  const backup = s.backup();
  s.close();
  return backup;
}

async function restore(page: Page, pages: boolean, backup: unknown) {
  await page.goto(pages ? './#/settings?view=backup' : '/settings?view=backup');
  await page.getByLabel('选择备份文件').setInputFiles({
    name: 'battle.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await page.getByRole('button', { name: '恢复此备份' }).click();
  await acceptConfirm(page);
  await expect(page.getByText(/恢复成功|备份恢复完成/).first()).toBeVisible();
  await expect(page.locator('.profile-chip')).toContainText('battle_e2e');
}

/** Pages 版由浏览器直连模型接口：只回放连战提案，不访问网络。 */
async function mockBattleModel(page: Page) {
  await page.route('https://astra.fixture/v1/chat/completions', async (route) => {
    const request = route.request().postDataJSON();
    const final = request.messages.at(-1)?.role === 'tool';
    const tool = {
      id: 'battle-call',
      type: 'function',
      function: {
        name: 'propose_change',
        arguments: JSON.stringify({
          action: 'battle',
          input: { count: 3, domain: '图论', includeNew: false },
        }),
      },
    };
    if (request.stream) {
      const chunks = final
        ? [{ role: 'assistant', content: '已生成连战方案，等待你确认。' }]
        : [{ role: 'assistant', content: '', tool_calls: [{ ...tool, index: 0 }] }];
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
                ? { role: 'assistant', content: '已生成连战方案，等待你确认。' }
                : { role: 'assistant', content: '', tool_calls: [tool] },
            },
          ],
        },
        headers: { 'Access-Control-Allow-Origin': '*' },
      });
  });
}

test('battle runs from lobby to result on mobile, saves the share card and flows into the home summary', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  if (pages) await mockCodeforces(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await restore(page, pages, battleFixture());
  const url = (path: string) => (pages ? './#' + path : path);

  await page.goto(url('/battle'));
  await expect(page.getByRole('heading', { name: '连战', exact: true, level: 1 })).toBeVisible();
  const setup = page.getByRole('region', { name: '连战选局' });
  await expect(setup).toBeVisible();
  await expect(setup.getByRole('heading', { name: '选一局' })).toBeVisible();
  await setup.getByRole('group', { name: '题量' }).getByRole('button', { name: '3 题' }).click();
  await expect(setup).toContainText('可用 6 题 · 将出 3 题');
  await setup.getByLabel('筛选领域').selectOption('图与树');
  await expect(setup).toContainText('可用 4 题 · 将出 3 题');
  await expect(setup.locator('.battle-preview__list li')).toHaveCount(3);
  await expect(setup).toContainText('到期复习 2');
  await expect(setup).toContainText('待复盘错题 2');

  await setup.getByRole('button', { name: '开始连战（3 题）' }).click();
  const question = page.getByTestId('battle-question');
  await expect(question).toBeVisible();
  await expect(page).toHaveURL(/\/battle\?session=/);
  await expect(question).toContainText('第 1 / 3 题');
  await expect(question).toContainText('到期复习');

  // 第 1 题：独立做对 → 反馈给出复习回流与已有复盘讲解。
  await question.getByRole('radio', { name: /独立做对/ }).click();
  await question.getByRole('button', { name: '提交作答' }).click();
  const feedback = page.getByTestId('battle-feedback');
  await expect(feedback).toBeVisible();
  await expect(feedback).toContainText('独立做对');
  await expect(feedback).toContainText('已推进复习计划');
  await expect(feedback).toContainText('简要讲解');
  await expect(feedback).toContainText('忘了判连通性');
  await feedback.getByRole('button', { name: /下一题/ }).click();

  // 第 2 题：借助提示 + 错因 chip。
  await expect(question).toContainText('第 2 / 3 题');
  await question.getByRole('radio', { name: /借助提示/ }).click();
  await question.getByRole('button', { name: '边界遗漏' }).click();
  await question.getByRole('button', { name: '提交作答' }).click();
  await expect(feedback).toContainText('借助提示完成');
  await expect(feedback).toContainText('记录错因：边界遗漏');
  await feedback.getByRole('button', { name: /下一题/ }).click();

  // 第 3 题：没做出来 + 错因 chip，答完自动进入结算。
  await expect(question).toContainText('第 3 / 3 题');
  await question.getByRole('radio', { name: /没做出来/ }).click();
  await question.getByRole('button', { name: '思路缺失' }).click();
  await question.getByRole('button', { name: '提交作答' }).click();
  const result = page.getByTestId('battle-result-card');
  await expect(result).toBeVisible();
  await expect(result).toContainText('连战结算');
  await expect(result).toContainText('图与树');
  await expect(result).toContainText('正确率 67%');
  await expect(result).toContainText('得分');
  await expect(result).toContainText('150');
  await expect(result).toContainText('涉及知识点');
  const details = page.getByRole('region', { name: '本轮题目明细' });
  await expect(details).toContainText('Graph Due A');
  await expect(details).toContainText('没做出来');

  // 保存分享卡：真实触发 PNG 下载。
  const downloadPromise = page.waitForEvent('download');
  await result.getByRole('button', { name: '保存结算卡' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^连战结算-.*\.png$/);
  await expect(page.getByText('结算卡已保存为图片').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  // 首页小结卡的「今日连战」同步计入。
  await page.goto(url('/'));
  await expect(page.getByRole('heading', { name: '想从哪里继续？' })).toBeVisible();
  const card = page.getByTestId('today-summary-card');
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: '展开今日训练小结' }).click();
  const battleSection = card.getByRole('region', { name: '今日连战' });
  await expect(battleSection).toBeVisible();
  await expect(battleSection).toContainText('1 场 · 完成 3/3 题 · 得分 150');
  const battleLink = battleSection.locator('.tsc-battles__link');
  await expect(battleLink).toContainText('图与树');
  await expect(battleLink).toContainText('3/3 题');
  await expect(battleLink).toHaveAttribute('href', /\/battle\?session=/);

  // 「我的」页保留错题库二级入口；移动端无需键盘即可到达。
  await page.goto(url('/my'));
  await expect(page.locator('.my-links').getByRole('link', { name: '错题库 →' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('agent battle proposal previews without writing, then confirms and enters the new session', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  if (pages) {
    await mockCodeforces(page);
    await mockBattleModel(page);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await restore(page, pages, battleFixture());
  const url = (path: string) => (pages ? './#' + path : path);

  await page.goto(url('/'));
  await expect(page.getByRole('heading', { name: '想从哪里继续？' })).toBeVisible();
  await page.getByLabel('发送给星澪的消息').fill('开一局图论连战');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  const proposal = page.locator('.astra-proposal').filter({ hasText: '开启连战' }).last();
  await expect(proposal).toBeVisible();
  await expect(proposal).toContainText('待确认');
  const proposalView = proposal.getByTestId('proposal-view');
  await expect(proposalView).toContainText('图与树');
  await expect(proposalView).toContainText('到期复习');
  await expect(proposalView).toContainText('题目来源');
  // 主视图只出人话：没有 JSON 符号，原始数据默认折叠。
  await expect(proposalView).not.toContainText('{');
  await expect(proposal.getByTestId('proposal-raw').locator('pre').first()).toBeHidden();
  // 确认前不创建、不进入连战。
  await expect(page.getByTestId('battle-question')).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);

  await proposal.getByRole('button', { name: '确认并开战' }).click();
  await expect(page).toHaveURL(/\/battle\?session=/);
  await expect(page.getByRole('heading', { name: '连战', exact: true, level: 1 })).toBeVisible();
  const question = page.getByTestId('battle-question');
  await expect(question).toBeVisible();
  await expect(question).toContainText('第 1 / 3 题');
  await expect(page.getByRole('region', { name: '连战进度' })).toContainText('0/3');
  expect(errors).toEqual([]);
});
