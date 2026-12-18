import test from 'node:test';
import assert from 'node:assert/strict';
import {
  proposalChatText,
  proposalResultView,
  proposalView,
  type ProposalView,
} from '../shared/proposal-view.js';

/** 提案预览在库里的形状（服务端用 JSON.stringify(..., null, 2) 落库）。 */
function preview(action: string, before: unknown, after: unknown, note?: string): string {
  return JSON.stringify(
    { 操作: action, 修改前: before, 修改后: after, ...(note ? { 说明: note } : {}) },
    null,
    2,
  );
}

/** 卡片主视图里真正会显示给用户的文字。 */
function visibleText(view: ProposalView): string {
  const parts = [view.summary];
  for (const field of [...view.before, ...view.after]) {
    parts.push(field.label);
    if (field.value) parts.push(field.value);
    parts.push(...(field.items ?? []));
  }
  return parts.join('\n');
}

const JSON_SYMBOLS = /[{}[\]"]/;

const battlePreview = preview(
  'battle',
  null,
  {
    主题: '图与树',
    题量: 3,
    请求题量: 3,
    领域: '图与树',
    标签: null,
    补充今日新知: false,
    计时: true,
    来源: { 到期复习: 1, 待复盘错题: 2, 复习中错题: 1, 今日新知: 0 },
    题目: [
      { 名称: 'Tree Queries', 来源: 'Codeforces', 难度: 1500, 归类: '到期复习' },
      { 名称: 'Connected Components', 来源: 'Codeforces', 难度: 1400, 归类: '待复盘错题' },
    ],
  },
  '开启连战：图与树 · 3/3 题（到期复习 1、待复盘 2、复习中 1、今日新知 0）',
);

test('battle proposal renders as a readable plan without JSON symbols', () => {
  const view = proposalView('battle', battlePreview);
  assert.equal(view.title, '开启连战');
  assert.match(view.summary, /开启连战：图与树 · 3\/3 题/);
  assert.equal(view.before.length, 0);
  assert.equal(view.after.find((field) => field.label === '主题')?.value, '图与树');
  assert.equal(view.after.find((field) => field.label === '题量')?.value, '3');
  assert.equal(
    view.after.find((field) => field.label === '题目来源 · 到期复习')?.value,
    '1',
  );
  const problems = view.after.find((field) => field.label === '题目');
  assert.match(problems?.items?.[0] ?? '', /Tree Queries/);
  assert.match(problems?.items?.[0] ?? '', /到期复习/);
  assert.ok(!JSON_SYMBOLS.test(visibleText(view)), '主视图里不应出现 JSON 符号');
  assert.ok(view.raw.includes('"操作"'), '原始 JSON 仍然保留，供折叠展示');
});

test('weekly, plan and program proposals render field by field', () => {
  const weekly = proposalView(
    'weekly',
    preview(
      'weekly',
      { mode: 'balanced', categories: ['数学'] },
      { mode: 'focus', categories: ['图与树'] },
      '本周目标：专注 图与树',
    ),
  );
  assert.equal(weekly.title, '更新本周目标');
  assert.match(weekly.summary, /专注/);
  assert.equal(weekly.before.find((field) => field.label === '目标模式')?.value, '均衡');
  assert.equal(weekly.after.find((field) => field.label === '关注领域')?.value, '图与树');

  const plan = proposalView(
    'plan',
    preview(
      'plan',
      {
        date: '2026-12-18',
        review: [{ key: '2500:D', kind: 'pending', name: 'Tree Queries' }],
        newProblems: [{ key: '3000:A', name: 'Coin Combinations' }],
        newCount: 1,
      },
      {
        date: '2026-12-18',
        review: [],
        newProblems: [{ key: '3000:A', name: 'Coin Combinations' }],
        newCount: 1,
      },
      '调整 1 题：去掉待复盘的 Tree Queries',
    ),
  );
  assert.equal(plan.title, '调整每日题单');
  assert.match(plan.summary, /调整 1 题/);
  assert.match(plan.before.find((field) => field.label === '复习题')?.items?.[0] ?? '', /Tree Queries/);
  assert.match(plan.before.find((field) => field.label === '复习题')?.items?.[0] ?? '', /待复盘/);
  assert.ok(plan.changed);

  const program = proposalView(
    'program',
    preview(
      'program',
      null,
      {
        duration: 7,
        dailyCount: 6,
        focus: ['数学'],
        style: 'balanced',
        basis: '难度 1200',
        startDate: '2026-12-18',
        endDate: '2026-12-24',
        totalProblems: 30,
        days: [
          {
            index: 1,
            date: '2026-12-18',
            phase: 'warmup',
            phaseLabel: '热身日',
            theme: '恢复日',
            problemCount: 4,
            estimateMinutes: 60,
          },
        ],
        warnings: [],
      },
      '生成 7 天训练计划：数学主攻，每日 6 题',
    ),
  );
  assert.equal(program.title, '启用长期训练计划');
  assert.match(program.summary, /生成 7 天训练计划/);
  assert.equal(program.after.find((field) => field.label === '周期天数')?.value, '7');
  assert.equal(program.after.find((field) => field.label === '主攻领域')?.value, '数学');
  assert.equal(program.after.find((field) => field.label === '每日题量')?.value, '6');
  assert.match(program.after.find((field) => field.label === '每日安排')?.items?.[0] ?? '', /2026-12-18/);
  // 业务字段一律中文标签，不把 dailyCount / theme 这类英文键甩给用户。
  assert.ok(!visibleText(program).includes('dailyCount'));
  assert.ok(!visibleText(program).includes('theme'));
  assert.ok(!JSON_SYMBOLS.test(visibleText(program)), '主视图里不应出现 JSON 符号');
});

test('review, transfer, agent and delete proposals stay readable', () => {
  const review = proposalView(
    'review',
    preview(
      'review',
      {
        wrongIdea: '把区间复制次数直接取了平均值',
        rootCause: '边界条件',
        solution: '',
        reasons: ['边界条件'],
        status: 'pending',
        stage: 0,
      },
      {
        wrongIdea: '把区间复制次数直接取了平均值',
        rootCause: '边界条件：忽略了最大值所在区间',
        solution: '',
        reasons: ['边界条件'],
        status: 'pending',
        stage: 0,
      },
    ),
  );
  assert.equal(review.title, '保存复盘笔记');
  assert.match(review.summary, /共 1 处改动/);
  assert.match(review.summary, /问题根源/);
  assert.ok(review.changedFields.includes('问题根源'));

  const transfer = proposalView(
    'transfer',
    preview(
      'transfer',
      {
        date: '2026-12-18',
        review: [],
        newKeys: [],
        catalogReady: true,
        createdAt: '2026-12-18T09:00:00.000Z',
      },
      {
        date: '2026-12-19',
        review: [{ key: '2500:D', kind: 'due' }],
        newKeys: ['3000:A'],
        catalogReady: true,
        createdAt: '2026-12-19T09:00:00.000Z',
      },
    ),
  );
  assert.equal(transfer.title, '安排迁移任务');
  assert.equal(transfer.after.find((field) => field.label === '日期')?.value, '2026-12-19');
  assert.equal(transfer.after.find((field) => field.label === '新知题')?.value, '3000:A');
  assert.match(transfer.after.find((field) => field.label === '复习题')?.items?.[0] ?? '', /2500:D/);

  const agent = proposalView(
    'agent',
    preview('agent', { date: '2026-12-18', review: [], newKeys: [] }, { date: '2026-12-19', review: [], newKeys: [] }),
  );
  assert.equal(agent.title, '调整未来题单');
  assert.ok(agent.after.length > 0);

  const remove = proposalView(
    'delete',
    preview('delete', { kind: 'experience', title: '区间复制要点', text: '先找最大值' }, null),
  );
  assert.equal(remove.title, '删除学习记录');
  assert.equal(remove.before.find((field) => field.label === '标题')?.value, '区间复制要点');
  assert.equal(remove.after.length, 0);

  const card = proposalView(
    'card',
    preview(
      'card',
      {
        kind: 'card',
        title: '区间复制要点',
        content: '先用前缀和定位最大区间，再比较复制次数。',
        problemKey: '2500:D',
        confirmed: false,
      },
      { id: 'card-1', title: '区间复制要点', content: '先用前缀和定位最大区间，再比较复制次数。' },
    ),
  );
  assert.equal(card.title, '修改或确认经验卡');
  assert.equal(card.before.find((field) => field.label === '标题')?.value, '区间复制要点');
  assert.equal(card.before.find((field) => field.label === '内容')?.value.startsWith('先用前缀和'), true);
  assert.equal(card.after.find((field) => field.label === '编号')?.value, 'card-1');
  assert.ok(!JSON_SYMBOLS.test(visibleText(card)), '经验卡主视图里不应出现 JSON 符号');
});

test('用户自己写的复盘正文（含代码）原样保留，结构仍是中文标签', () => {
  const code = 'for (int i = 0; i < n; i++) {\n  sum += a[i];\n}';
  const review = proposalView(
    'review',
    preview(
      'review',
      { wrongIdea: '直接求平均', code: '', rootCause: '边界条件' },
      { wrongIdea: '直接求平均', code, rootCause: '边界条件' },
    ),
  );
  // 用户正文里的括号是正文内容，原样呈现（不做 JSON 化，也不截断）。
  assert.equal(review.after.find((field) => field.label === '代码')?.value, code);
  assert.equal(review.after.find((field) => field.label === '当时的思路')?.value, '直接求平均');
  // 结构层仍然是中文标签，不是原始 JSON。
  assert.ok(!review.after.some((field) => /[{}[\]"]/.test(field.label)));
  assert.ok(review.raw.includes('"操作"'), '原始 JSON 仍然保留');
});

test('unknown or broken previews degrade to one readable line', () => {
  const unknown = proposalView('battle', JSON.stringify({ 任意字段: { 更深: [1, 2, 3] } }));
  assert.equal(unknown.fallback, true);
  assert.equal(unknown.summary, '方案已生成，具体内容见下方原始数据。');
  assert.equal(unknown.before.length, 0);
  assert.equal(unknown.after.length, 0);
  assert.ok(!JSON_SYMBOLS.test(unknown.summary));

  const broken = proposalView('battle', 'not json at all');
  assert.equal(broken.fallback, true);
  assert.ok(!JSON_SYMBOLS.test(broken.summary));
  assert.equal(broken.raw, 'not json at all');
});

test('proposal results render as a summary with the battle entry', () => {
  const battle = proposalResultView(
    'battle',
    JSON.stringify({
      状态: '已创建',
      连战编号: 'session-1',
      入口: '/battle?session=session-1',
      主题: '图与树',
      题量: 3,
      账号: 'kaze · Codeforces',
      来源: { 到期复习: 1, 待复盘错题: 2, 复习中错题: 0, 今日新知: 0 },
      题目: ['Tree Queries'],
      说明: '开启连战：图与树 · 3/3 题',
    }),
  );
  assert.equal(battle.link?.href, '/battle?session=session-1');
  assert.equal(battle.link?.label, '进入这局连战');
  assert.match(battle.summary, /开启连战/);
  assert.ok(battle.fields.some((field) => field.label === '状态' && field.value === '已创建'));

  const plan = proposalResultView(
    'plan',
    JSON.stringify({ 状态: '已写入', 日期: '2026-12-18', 说明: '调整 1 题', 复习: ['2500:D'], 新知: [] }),
  );
  assert.equal(plan.link, undefined);
  assert.equal(plan.summary, '调整 1 题');
  assert.equal(plan.fields.find((field) => field.label === '复习题')?.value, '2500:D');

  const broken = proposalResultView('plan', '{oops');
  assert.equal(broken.fields.length, 0);
  assert.ok(!JSON_SYMBOLS.test(broken.summary));

  // 周目标结果没有「状态」字段：也要给出人话摘要，而不是回落成 JSON。
  const weekly = proposalResultView(
    'weekly',
    JSON.stringify({
      week: '2026-12-14',
      mode: 'focus',
      categories: ['图与树'],
      updatedAt: '2026-12-18T09:00:00.000Z',
    }),
  );
  assert.match(weekly.summary, /执行完成/);
  assert.match(weekly.summary, /专注/);
  assert.equal(weekly.fields.find((field) => field.label === '周次')?.value, '2026-12-14');
  assert.equal(weekly.fields.find((field) => field.label === '更新时间')?.value, '2026-12-18');
  const weeklyText = [
    weekly.summary,
    ...weekly.fields.flatMap((field) => [field.label, field.value, ...(field.items ?? [])]),
  ].join('\n');
  assert.ok(!JSON_SYMBOLS.test(weeklyText));
  assert.ok(!weeklyText.includes('updatedAt'));
});

test('chat proposal text is a plain sentence, never raw JSON', () => {
  const battle = proposalChatText('battle', battlePreview);
  assert.match(battle, /^方案已生成：/);
  assert.match(battle, /图与树/);
  assert.match(battle, /确认后才会创建并进入这一局/);
  assert.ok(!JSON_SYMBOLS.test(battle));

  const weekly = proposalChatText(
    'weekly',
    preview('weekly', { mode: 'balanced' }, { mode: 'focus', categories: ['图与树'] }, '本周目标：专注 图与树'),
  );
  assert.equal(weekly, '方案已生成：本周目标：专注 图与树。请核对修改前后内容，确认后才会写入。');

  const unknown = proposalChatText('battle', 'not json');
  assert.match(unknown, /方案已生成/);
  assert.ok(!JSON_SYMBOLS.test(unknown));
});
