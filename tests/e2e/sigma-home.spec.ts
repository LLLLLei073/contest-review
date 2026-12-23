import { test, expect, type Page } from '@playwright/test';
import { acceptConfirm } from './helpers/confirm';
import { Store } from '../../server/store';
import { localDay } from '../../shared/core-store';
import { emptyReview } from '../../shared/domain';
import { ProgramService } from '../../shared/program-service';
import { dailyPlanSchema } from '../../shared/training';
import { mockCodeforces } from '../browser-fixture';

/**
 * Sigma 形态首页（M4）：标题与进度、七天周条、复盘正文、可展开的今日小结卡、
 * 快捷 chip 与底部输入框都从真实训练数据派生，AI 未配置时同样可用。
 */

interface FixtureOptions {
  ai?: boolean;
  program?: boolean;
}

function homeFixture({ ai = true, program = false }: FixtureOptions = {}) {
  const now = new Date();
  const noon = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  const today = localDay(noon);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12);
  const old = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7, 12);
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 12);
  const handle = 'm4_sigma';
  const s = new Store(':memory:');
  s.activate(handle);
  s.saveWeeklyGoal({ mode: 'focus', categories: ['数学'] }, noon);
  s.ingest(
    handle,
    ['A', 'B', 'C', 'D'].map((index, i) => ({
      id: 7000 + i,
      contestId: 2500,
      creationTimeSeconds: Math.floor(old.getTime() / 1000) + i,
      problem: { contestId: 2500, index, name: `Task 2500${index}`, rating: 1200, tags: ['math'] },
      verdict: 'WRONG_ANSWER' as const,
      programmingLanguage: 'GNU C++20',
      author: { participantType: 'PRACTICE' },
    })),
  );
  s.saveReview(handle, '2500:A', {
    ...emptyReview(),
    status: 'reviewing',
    nextReview: new Date(noon.getTime() - 3 * 86400000).toISOString(),
    reasons: ['边界条件'],
  });
  s.saveReview(handle, '2500:B', {
    ...emptyReview(),
    status: 'reviewing',
    nextReview: tomorrow.toISOString(),
  });
  s.saveReview(handle, '2500:C', {
    ...emptyReview(),
    status: 'reviewing',
    nextReview: noon.toISOString(),
  });
  s.enrich(
    handle,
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
  // 昨天排了 2 题、AC 1 题 → 上次完成率 50%，让「较上次」有真实对比。
  s.put(
    'daily_plans',
    handle,
    localDay(yesterday),
    dailyPlanSchema.parse({
      date: localDay(yesterday),
      review: [],
      newKeys: ['2100:A', '2101:A'],
      newReasons: {},
      newShortage: null,
      catalogReady: true,
      createdAt: yesterday.toISOString(),
    }),
  );
  s.ingest(handle, [
    {
      id: 7008,
      contestId: 2100,
      creationTimeSeconds: Math.floor(yesterday.getTime() / 1000),
      problem: { contestId: 2100, index: 'A', name: 'Catalog 0', rating: 1000, tags: ['math'] },
      verdict: 'OK',
      programmingLanguage: 'GNU C++20',
      author: { participantType: 'PRACTICE' },
    },
  ]);
  s.combinedTrainingDay(noon);
  const plan = s.get<{ newKeys: string[] }>('daily_plans', handle, today);
  if (plan?.newKeys.length) {
    const [contestId, index] = plan.newKeys[0].split(':');
    s.ingest(handle, [
      {
        id: 7009,
        contestId: Number(contestId),
        creationTimeSeconds: Math.floor(noon.getTime() / 1000) + 60,
        problem: { contestId: Number(contestId), index, name: 'Catalog 0', rating: 1000, tags: ['math'] },
        verdict: 'OK',
        programmingLanguage: 'GNU C++20',
        author: { participantType: 'PRACTICE' },
      },
    ]);
  }
  s.attempt(handle, '2500:A', { result: 'hint', minutes: 18, note: '' }, noon);
  if (program) {
    const service = new ProgramService(s, () => noon);
    const generated = service.generate({ duration: 7, dailyCount: 6, focus: ['数学'] });
    if (!generated.draft) throw new Error('训练计划草稿生成失败');
    service.activateProgram({ program: generated.draft });
  }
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

async function restoreBackup(page: Page, pages: boolean, backup: unknown, handle = 'm4_sigma') {
  await page.goto(pages ? './#/settings?view=backup' : '/settings?view=backup');
  await page.getByLabel('选择备份文件').setInputFiles({
    name: 'sigma-home.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await page.getByRole('button', { name: '恢复此备份' }).click();
  await acceptConfirm(page);
  await expect(page.getByText('备份恢复完成')).toBeVisible();
  await expect(page.locator('.profile-chip')).toContainText(handle);
}

const home = (pages: boolean) => (pages ? './#/' : '/');

test('home renders headline, week strip, briefing, expandable today card and chips from real data', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (pages) await mockCodeforces(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await restoreBackup(page, pages, homeFixture());
  await page.goto(home(pages));

  // 顶部标题与进度：无长期计划时退化为「日常训练养成」，进度按本周目标完成率算。
  await expect(page.getByRole('heading', { level: 1, name: /^日常训练养成 · 连续第 \d+ 天$/ })).toBeVisible();
  const progress = page.getByTestId('home-progress');
  await expect(progress).toBeVisible();
  await expect(progress).toContainText('%');
  await expect(progress).toContainText('本周目标');
  await expect(progress).toHaveAttribute('title', '本周目标完成度');
  await expect(progress).toHaveAttribute('aria-label', /本周目标完成度 \d+%，打开日历与活动/);

  // 七天周条：今天高亮，过去/未来都有真实徽标，点击任意一天打开日历并定位到该日。
  const week = page.locator('.week-strip .week-day');
  await expect(week).toHaveCount(7);
  const todayCell = page.locator('.week-strip .week-day.is-today');
  await expect(todayCell).toHaveCount(1);
  await expect(todayCell).toHaveAttribute('aria-current', 'date');
  await expect(todayCell).toContainText('今');
  await expect(todayCell).toContainText(/\d+\/\d+ 题/);
  await page.locator('.week-strip .week-day:not(.is-today)').first().click();
  const dialog = page.getByRole('dialog', { name: '日历与活动' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '关闭日历' }).click();
  await expect(dialog).toHaveCount(0);

  // 智能体复盘正文：三段数据 + 引导语。
  const briefing = page.getByTestId('home-briefing');
  await expect(briefing).toBeVisible();
  await expect(briefing).toContainText(/今天计划 \d+ 题/);
  await expect(briefing).toContainText(/\d+%/);
  await expect(briefing).toContainText('边界条件');
  await expect(briefing).toContainText('点击下方查看');

  // 今日训练小结卡：环形进度、较上次、预览与展开后的明细。
  const card = page.getByTestId('today-summary-card');
  await expect(card).toBeVisible();
  await expect(card.getByRole('img', { name: /今日完成率 \d+%/ })).toBeVisible();
  await expect(card).toContainText(/较上次 (↗|↘|持|首次)/);
  const expand = card.getByRole('button', { name: '展开今日训练小结' });
  await expect(expand).toHaveAttribute('aria-expanded', 'false');
  await expand.click();
  await expect(card.getByRole('button', { name: '收起今日训练小结' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  const details = card.locator('#today-summary-details');
  await expect(details).toBeVisible();
  for (const section of ['今日题单', '重做结果', '错因分布', '下一步建议']) {
    await expect(details.getByRole('heading', { name: section, exact: true })).toBeVisible();
  }
  await expect(details).toContainText('Task 2500A');
  await card.getByRole('button', { name: '收起今日训练小结' }).click();
  await expect(details).toHaveCount(0);

  // 快捷 chip：两个跳转入口 + 「调整计划」填充输入框。
  await expect(page.getByRole('link', { name: /月度报告/ })).toHaveAttribute('href', /\/statistics\?view=monthly$/);
  await expect(page.getByRole('link', { name: /导入比赛数据/ })).toHaveAttribute('href', /\/settings\?view=sync$/);
  const textarea = page.getByLabel('发送给星澪的消息');
  await expect(textarea).toHaveAttribute('placeholder', '给回解发消息');
  await expect(page.getByRole('button', { name: '发送', exact: true })).toBeDisabled();
  await page.getByTestId('chip-adjust-plan').click();
  await expect(textarea).toHaveValue('把本周目标改成图论专项');
  await expect(textarea).toBeFocused();
  await expect(page.getByRole('button', { name: '发送', exact: true })).toBeEnabled();
  expect(errors).toEqual([]);
});

test('home follows the active program headline and stays usable when AI is not configured', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  if (pages) await mockCodeforces(page);
  await restoreBackup(page, pages, homeFixture({ ai: false, program: true }));
  await page.goto(home(pages));

  await expect(page.getByRole('heading', { level: 1, name: '数学训练计划 · 第 1 天' })).toBeVisible();
  const progress = page.getByTestId('home-progress');
  await expect(progress).toContainText('计划进度');
  await expect(progress).toHaveAttribute('title', '当前计划完成度');
  await expect(progress).toHaveAttribute('aria-label', /当前计划完成度 \d+%，打开日历与活动/);

  // AI 未配置：降级提示仍在，但总览、周条、小结卡与 chips 全部可用。
  await expect(page.locator('.home-degrade')).toContainText('还没有配置 AI 接口');
  await expect(page.locator('.astra-composer')).toHaveCount(0);
  await expect(page.locator('.home-suggestions')).toHaveCount(0);
  await expect(page.getByTestId('home-briefing')).toContainText('第 1/7 天');
  await expect(page.locator('.week-strip .week-day')).toHaveCount(7);
  await expect(page.getByTestId('today-summary-card')).toBeVisible();
  await expect(page.locator('.home-chips .home-chip')).toHaveCount(3);
  await expect(page.getByTestId('chip-adjust-plan')).toHaveAttribute('href', /\/today\?view=plan$/);
  await expect(page.getByRole('link', { name: /月度报告/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /导入比赛数据/ })).toBeVisible();
});

test('mobile week strip scrolls horizontally, keeps today in view and keeps the card expander on screen', async ({
  page,
}, info) => {
  const pages = info.project.name === 'pages';
  if (pages) await mockCodeforces(page);
  await restoreBackup(page, pages, homeFixture({ ai: false }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(home(pages));
  await expect(page.getByTestId('today-summary-card')).toBeVisible();
  await expect(page.locator('.week-strip .week-day')).toHaveCount(7);

  const metrics = await page.evaluate(() => {
    const track = document.querySelector<HTMLElement>('.week-strip__track')!;
    const days = [...document.querySelectorAll<HTMLElement>('.week-day')];
    const today = document.querySelector<HTMLElement>('.week-day.is-today');
    const log = document.querySelector<HTMLElement>('.astra-log')!;
    const expand = document.querySelector<HTMLElement>('.summary-card__expand')!;
    const headline = document.querySelector<HTMLElement>('.home-headline')!;
    const t = track.getBoundingClientRect();
    const d = today?.getBoundingClientRect();
    const l = log.getBoundingClientRect();
    const e = expand.getBoundingClientRect();
    const h = headline.getBoundingClientRect();
    // 断言与「今天是周几」无关：
    // 旧写法要求 scrollLeft 变大，而周日时「今天」就是本周最后一天，
    // 居中之后已经在尽头，scrollLeft 不再变化，必然误报。
    // 这里只验证横条本身可滚、以及两端日期在滚到对应端点时完整可见。
    const maxScrollLeft = track.scrollWidth - track.clientWidth;
    track.scrollLeft = track.scrollWidth;
    const after = track.scrollLeft;
    const lastRect = days[days.length - 1]?.getBoundingClientRect();
    const lastInViewAtEnd = !!lastRect && lastRect.left >= t.left - 1 && lastRect.right <= t.right + 1;
    track.scrollLeft = 0;
    const firstRect = days[0]?.getBoundingClientRect();
    const firstInViewAtStart = !!firstRect && firstRect.left >= t.left - 1 && firstRect.right <= t.right + 1;
    return {
      scrollable: maxScrollLeft > 0,
      reachedEnd: after >= maxScrollLeft - 1,
      pageOverflow: document.documentElement.scrollWidth - innerWidth,
      todayInView: !!d && d.left >= t.left - 1 && d.right <= t.right + 1,
      firstInViewAtStart,
      lastInViewAtEnd,
      logAtTop: log.scrollTop === 0,
      expandInLog: e.top >= l.top - 1 && e.bottom <= l.bottom + 1,
      headlineHeight: h.height,
      headlineLine: parseFloat(getComputedStyle(headline).lineHeight),
      headlineWidth: h.width,
    };
  });
  expect(metrics.scrollable).toBe(true);
  expect(metrics.reachedEnd).toBe(true);
  expect(metrics.pageOverflow).toBeLessThanOrEqual(1);
  expect(metrics.todayInView).toBe(true);
  expect(metrics.firstInViewAtStart).toBe(true);
  expect(metrics.lastInViewAtEnd).toBe(true);
  expect(metrics.logAtTop).toBe(true);
  expect(metrics.expandInLog).toBe(true);
  // 移动端标题保持单行，不把卡片挤出首屏。
  expect(metrics.headlineHeight).toBeLessThanOrEqual(metrics.headlineLine * 1.4);
  expect(metrics.headlineWidth).toBeGreaterThan(0);
});
