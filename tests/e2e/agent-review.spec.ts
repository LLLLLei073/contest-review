import { test, expect } from '@playwright/test';
import { acceptConfirm } from './helpers/confirm';
import { Store } from '../../server/store';
import { mockCodeforces } from '../browser-fixture';

/** 复盘与数据中心的夹具：一场比赛 + 赛时提交 + 复盘笔记 + AI 配置。 */
function fixture() {
  const store = new Store(':memory:');
  store.activate('astra_review');
  const start = Math.floor(Date.now() / 1000) - 3 * 86400;
  store.put('contests', 'astra_review', '9600', {
    id: 9600,
    name: 'Phase Two Round',
    type: 'CF',
    phase: 'FINISHED',
    durationSeconds: 7200,
    startTimeSeconds: start,
    rating: {
      contestId: 9600,
      contestName: 'Phase Two Round',
      oldRating: 1200,
      newRating: 1241,
      rank: 4000,
      ratingUpdateTimeSeconds: start + 8100,
    },
  });
  store.ingest('astra_review', [
    {
      id: 1,
      contestId: 9600,
      creationTimeSeconds: start + 300,
      problem: { contestId: 9600, index: 'A', name: 'Alpha', rating: 1000, tags: ['dp'] },
      verdict: 'OK',
      programmingLanguage: 'C++',
      author: { participantType: 'CONTESTANT' },
    },
    {
      id: 2,
      contestId: 9600,
      creationTimeSeconds: start + 1200,
      problem: { contestId: 9600, index: 'B', name: 'Beta', rating: 1400, tags: ['dp'] },
      verdict: 'WRONG_ANSWER',
      programmingLanguage: 'C++',
      author: { participantType: 'CONTESTANT' },
    },
  ]);
  store.put('contest_reviews', 'astra_review', '9600', {
    timeAllocation: '前 20 分钟 A',
    mistakes: 'B 题贪心',
    improvements: '先读题',
  });
  store.externalPut('ai', 'config', {
    baseUrl: 'https://astra.fixture/v1',
    apiKey: 'fixture',
    model: 'fixture',
  });
  const backup = store.backup();
  store.close();
  return backup;
}

async function restore(page: import('@playwright/test').Page, pages: boolean) {
  await page.goto(pages ? './#/settings?view=backup' : '/settings?view=backup');
  await page.getByLabel('选择备份文件').setInputFiles({
    name: 'agent-review.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(fixture())),
  });
  await page.getByRole('button', { name: '恢复此备份' }).click();
  await acceptConfirm(page);
  await expect(page.locator('.profile-chip')).toContainText('astra_review');
}

test('contest review and data center pages carry agent cards with real records', async ({ page }, info) => {
  const pages = info.project.name === 'pages';
  if (pages) await mockCodeforces(page);
  await restore(page, pages);

  // 比赛复盘：Agent 视角卡片带真实比赛、Rating 变化与复盘笔记。
  await page.goto(pages ? './#/contests' : '/contests');
  const reviewCard = page.locator('.agent-view-panel .agent-card').first();
  await expect(reviewCard).toBeVisible();
  await expect(reviewCard).toContainText('比赛复盘');
  await expect(reviewCard).toContainText('Phase Two Round');
  await expect(reviewCard).toContainText('B 题贪心');
  await expect(reviewCard.locator('.metric').first()).toBeVisible();
  await reviewCard.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('agent-contest-review.png'), fullPage: false });

  // 数据中心：Agent 视角卡片带平台成绩与掌握度。
  await page.goto(pages ? './#/insights' : '/insights');
  const insightsCard = page.locator('.agent-view-panel .agent-card').first();
  await expect(insightsCard).toBeVisible();
  await expect(insightsCard).toContainText('数据中心');
  await expect(insightsCard).toContainText('astra_review');
  await expect(insightsCard.locator('.metric').first()).toBeVisible();

  // 窄屏下卡片不产生横向溢出。
  await page.setViewportSize({ width: 390, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await insightsCard.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('agent-insights-mobile.png'), fullPage: false });
});

test('home quick commands leave one tool trace line instead of dumping card data', async ({ page }, info) => {
  const pages = info.project.name === 'pages';
  if (pages) await mockCodeforces(page);
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem('contest-review:home-mode', 'agent');
    } catch {
      /* 隐私模式下不可写 */
    }
  });
  await restore(page, pages);
  await page.goto(pages ? './#/coach' : '/coach');
  await expect(page.getByRole('heading', { name: '想从哪里继续？' })).toBeVisible();

  // 工具调用改为通过 ⌘K 命令面板触发（与卡片 CTA 共用同一 runXxx()）。
  // 对话里只出现一行工具轨迹；数据在对应页面看。
  await page.keyboard.press('Control+k');
  await page.getByRole('option', { name: /^读取比赛复盘/ }).click();
  const reviewTrace = page.locator('.agent-trace').filter({ hasText: '比赛复盘' }).first();
  await expect(reviewTrace).toBeVisible();
  await expect(reviewTrace.getByRole('link', { name: '查看数据' })).toHaveAttribute('href', /contests/);
  await expect(page.locator('.astra-dialog .agent-card')).toHaveCount(0);

  await page.keyboard.press('Control+k');
  await page.getByRole('option', { name: /^读取训练数据/ }).click();
  await expect(page.locator('.agent-trace').filter({ hasText: '数据中心' }).first()).toBeVisible();

  // 月报：同样只留一行轨迹。
  await page.keyboard.press('Control+k');
  await page.getByRole('option', { name: /月度报告/ }).click();
  await expect(page.locator('.agent-trace').filter({ hasText: '月度报告' }).first()).toBeVisible();
  await page.screenshot({ path: info.outputPath('agent-tool-traces.png'), fullPage: false });
});
