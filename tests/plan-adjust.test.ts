import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../server/store.js';
import { AgentService } from '../shared/agent-service.js';
import type { FetchLike } from '../shared/ai-review.js';
import type { AgentEvent, AgentRecord } from '../shared/agent-domain.js';
import { localDay } from '../shared/core-store.js';
import { emptyReview } from '../shared/domain.js';
import { addDaysToDateString, localNoon } from '../shared/home-calendar.js';
import { PlanAdjustService } from '../shared/plan-adjust-service.js';
import { ProgramService } from '../shared/program-service.js';
import { programNamespace } from '../shared/program-domain.js';
import { NOW, TODAY, seededStore, stableBackup, sub, catalogPool, TOMORROW } from './plan-fixture.js';

function todayStore() {
  const s = seededStore();
  s.combinedTrainingDay(NOW);
  return s;
}
function storedPlan(s: Store, date = TODAY) {
  return s.get<{ review: { key: string; kind: string }[]; newKeys: string[]; newReasons?: Record<string, string> }>(
    'daily_plans',
    'kaze',
    date,
  )!;
}

test('plan adjust preview is read-only; apply writes the daily plan and review date, and survives backup/restore', () => {
  const s = todayStore();
  try {
    const service = new PlanAdjustService(s, () => NOW);
    const before = storedPlan(s);
    assert.deepEqual(
      before.review.map((r) => r.key),
      ['2500:A', '2500:C', '2500:D'],
    );
    // 计划保存后 F 才到期：昨天的到期日汇入今天，且不在已保存题单的复习栏里。
    s.saveReview('kaze', '2500:F', {
      ...s.review('kaze', '2500:F'),
      nextReview: new Date(NOW.getTime() - 3600000).toISOString(),
    });
    const snapshot = stableBackup(s);

    const preview = service.preview({ date: 'today', includeDue: true });
    assert.equal(preview.date, TODAY);
    assert.deepEqual(
      preview.before.review.map((r) => r.key),
      ['2500:A', '2500:C', '2500:D'],
    );
    assert.deepEqual(
      preview.after.review.map((r) => [r.key, r.kind]),
      [
        ['2500:A', 'due'],
        ['2500:C', 'due'],
        ['2500:D', 'pending'],
        ['2500:F', 'due'],
      ],
    );
    assert.match(preview.summary, /排入到期复习 1 题/);
    assert.equal(preview.input.date, TODAY);
    assert.equal(preview.input.afterPlan.review.length, 4);
    assert.equal(stableBackup(s), snapshot, 'preview 不能写入任何数据');
    assert.deepEqual(storedPlan(s), before, 'preview 不能覆盖已保存题单');
    assert.equal(s.review('kaze', '2500:F').nextReview, new Date(NOW.getTime() - 3600000).toISOString());

    const applied = service.apply(preview.input);
    assert.equal(applied.date, TODAY);
    assert.match(applied.summary, /排入到期复习 1 题/);
    const after = storedPlan(s);
    assert.deepEqual(
      after.review.map((r) => r.key),
      ['2500:A', '2500:C', '2500:D', '2500:F'],
    );

    // v13 备份 → 恢复到全新库，写入的题单完整保留。
    const backup = s.backup();
    assert.equal(backup.version, 13);
    const restored = new Store(':memory:');
    try {
      restored.restore(backup);
      assert.equal(restored.active(), 'kaze');
      assert.deepEqual(storedPlan(restored), after);
    } finally {
      restored.close();
    }
  } finally {
    s.close();
  }
});

test('plan adjust supports explicit add/remove, review rescheduling and new-problem count changes', () => {
  const s = todayStore();
  try {
    const service = new PlanAdjustService(s, () => NOW);
    const before = storedPlan(s);

    // 1) 指定错题加入复习栏：reviewing 且到期日不同 → 同时把 nextReview 调到目标日中午。
    const addPreview = service.preview({ date: 'today', addReviewKeys: ['2500:G'] });
    assert.deepEqual(
      addPreview.after.review.map((r) => [r.key, r.kind]),
      [
        ['2500:A', 'due'],
        ['2500:C', 'due'],
        ['2500:D', 'pending'],
        ['2500:G', 'due'],
      ],
    );
    assert.deepEqual(addPreview.input.reviewUpdates, [
      { key: '2500:G', nextReview: localNoon(TODAY).toISOString() },
    ]);
    assert.equal(s.review('kaze', '2500:G').nextReview, new Date(`${TOMORROW}T12:00:00+08:00`).toISOString());
    service.apply(addPreview.input);
    assert.equal(s.review('kaze', '2500:G').nextReview, localNoon(TODAY).toISOString());
    assert.ok(storedPlan(s).review.some((r) => r.key === '2500:G'));

    // 2) 移除题目：复习栏与新知栏都能删。
    const removedNew = before.newKeys[0];
    const removePreview = service.preview({
      date: 'today',
      removeKeys: ['2500:D', removedNew],
    });
    assert.deepEqual(
      removePreview.after.review.map((r) => r.key),
      ['2500:A', '2500:C', '2500:G'],
    );
    assert.ok(!removePreview.after.newProblems.some((p) => p.key === removedNew));
    assert.equal(removePreview.after.newCount, before.newKeys.length - 1);
    service.apply(removePreview.input);
    assert.ok(!storedPlan(s).newKeys.includes(removedNew));
    assert.ok(!storedPlan(s).review.some((r) => r.key === '2500:D'));

    // 3) 指定新题必须来自公开题库。
    const catalogKeys = catalogPool().map((p) => `${p.contestId}:A`);
    const fresh = catalogKeys.find((key) => !storedPlan(s).newKeys.includes(key))!;
    const addNew = service.preview({ date: 'today', addNewKeys: [fresh] });
    assert.ok(addNew.after.newProblems.some((p) => p.key === fresh));
    assert.equal(addNew.after.newCount, storedPlan(s).newKeys.length + 1);
    service.apply(addNew.input);
    assert.ok(storedPlan(s).newKeys.includes(fresh));
    assert.match(storedPlan(s).newReasons?.[fresh] ?? '', /手动加入/);
    assert.throws(
      () => service.preview({ date: 'today', addNewKeys: ['9999:Z'] }),
      /不在公开题库中/,
    );

    // 4) 数量调整：moreNew / fewerNew / newCount。
    const countNow = storedPlan(s).newKeys.length;
    const more = service.preview({ date: 'today', moreNew: 2 });
    assert.equal(more.after.newCount, Math.min(10, countNow + 2));
    const fewer = service.preview({ date: 'today', fewerNew: 2 });
    assert.equal(fewer.after.newCount, countNow - 2);
    const exact = service.preview({ date: 'today', newCount: 3 });
    assert.equal(exact.after.newCount, 3);
    service.apply(exact.input);
    assert.equal(storedPlan(s).newKeys.length, 3);
    assert.equal(service.preview({ date: 'today', newCount: 9 }).after.newCount, 9);
  } finally {
    s.close();
  }
});

test('plan adjust rejects invalid inputs, stale dates and changed review state on apply', () => {
  const s = todayStore();
  try {
    const service = new PlanAdjustService(s, () => NOW);
    assert.throws(() => service.preview({ date: 'today' }), /没有指定要调整的内容/);
    assert.throws(() => service.preview({ date: '2026-12-16', removeKeys: ['2500:D'] }), /只能调整今天或未来 31 天/);
    assert.throws(() => service.preview({ date: '2027-01-18', removeKeys: ['2500:D'] }), /只能调整今天或未来 31 天/);
    assert.throws(
      () => service.preview({ date: 'today', moreNew: 1, fewerNew: 1 }),
      /不能同时指定 moreNew/,
    );
    assert.throws(
      () => service.preview({ date: 'today', newCount: 8, moreNew: 1 }),
      /不能和 moreNew \/ fewerNew 同时使用/,
    );
    assert.throws(
      () => service.preview({ date: 'today', addReviewKeys: ['2500:C'] }),
      /已在 .* 的复习栏中/,
    );
    const currentNew = storedPlan(s).newKeys.length;
    assert.throws(
      () => service.preview({ date: 'today', newCount: currentNew }),
      /无需调整/,
    );
    const mastered = seededStore();
    try {
      mastered.saveReview('kaze', '2500:A', {
        ...mastered.review('kaze', '2500:A'),
        status: 'mastered',
        nextReview: null,
      });
      assert.throws(
        () => new PlanAdjustService(mastered, () => NOW).preview({ date: 'today', addReviewKeys: ['2500:A'], newCount: 8 }),
        /已掌握或已忽略/,
      );
    } finally {
      mastered.close();
    }

    // 生成方案后日期已经过去：apply 必须拒绝，不能把题单写到过去。
    const preview = service.preview({ date: 'today', addReviewKeys: ['2500:G'] });
    const later = new PlanAdjustService(s, () => new Date(NOW.getTime() + 2 * 86400000));
    assert.throws(() => later.apply(preview.input), /计划日期已经过去/);

    // 生成方案后题目状态变化（被忽略/掌握）：apply 必须拒绝。
    const preview2 = service.preview({ date: 'today', addReviewKeys: ['2500:G'] });
    s.saveReview('kaze', '2500:G', { ...s.review('kaze', '2500:G'), ignored: true });
    assert.throws(() => service.apply(preview2.input), /状态已变化/);
  } finally {
    s.close();
  }
});

test('program preview is read-only and activate persists a confirmed program that survives backup', () => {
  const s = seededStore();
  try {
    const service = new ProgramService(s, () => NOW);
    const snapshot = stableBackup(s);
    const preview = service.previewGeneration({ duration: '7', focus: '数学', dailyCount: '6' });
    assert.equal(preview.before, null);
    assert.equal(preview.after.duration, 7);
    assert.equal(preview.after.dailyCount, 6);
    assert.deepEqual(preview.after.focus, ['数学']);
    assert.equal(preview.after.days.length, 7);
    assert.equal(preview.after.startDate, TODAY);
    assert.ok(preview.after.totalProblems > 0);
    assert.match(preview.summary, /生成 7 天训练计划/);
    assert.match(preview.summary, /主攻 数学/);
    assert.equal(preview.program.status, 'draft');
    // 预览不得写草稿或任何计划记录。
    assert.equal(stableBackup(s), snapshot);
    assert.deepEqual(s.externalAll(programNamespace('kaze', '')), []);
    assert.equal(s.activeProgram(), null);

    const state = service.activateProgram({ program: preview.program });
    assert.equal(state.active?.id, preview.program.id);
    assert.equal(state.active?.status, 'active');
    assert.ok((state.active?.baselineMastery?.length ?? 0) > 0);
    assert.equal(s.activeProgram()?.id, preview.program.id);
    assert.equal(s.externalAll(programNamespace('kaze', '')).length, 1);
    assert.throws(
      () => service.previewGeneration({ duration: '7', focus: '数学' }),
      /已有进行中的长期计划/,
    );
    assert.throws(() => service.activateProgram({ program: preview.program }), /已有进行中的长期计划/);
    assert.throws(
      () => service.previewGeneration({ duration: '7', focus: ['数学', '图与树', '字符串'] }),
      /最多选择两个领域/,
    );
    assert.throws(() => service.previewGeneration({ duration: '7', focus: ['量子力学'] }), /未识别的训练领域/);

    const restored = new Store(':memory:');
    try {
      restored.restore(s.backup());
      assert.equal(restored.activeProgram()?.id, preview.program.id);
      assert.equal(restored.activeProgram()?.status, 'active');
      assert.deepEqual(restored.activeProgram()?.focus, ['数学']);
    } finally {
      restored.close();
    }
  } finally {
    s.close();
  }
});

/* ---- AgentService：一句话 → 提案（不落库）→ 用户确认 → 落库 ---- */

interface AgentFixture {
  store: Store;
  service: AgentService;
  now: Date;
  today: string;
  tomorrow: string;
}

function agentFixture(action: string, input: unknown): AgentFixture {
  const now = new Date();
  now.setHours(12, 0, 0, 0);
  const today = localDay(now);
  const tomorrow = addDaysToDateString(today, 1);
  const store = new Store(':memory:');
  store.activate('astra');
  store.saveWeeklyGoal({ mode: 'focus', categories: ['数学'] }, now);
  const old = addDaysToDateString(today, -7);
  store.ingest('astra', [
    sub(1, 2500, 'A', 'WRONG_ANSWER', old),
    sub(2, 2500, 'B', 'WRONG_ANSWER', old),
    sub(3, 2500, 'C', 'WRONG_ANSWER', old),
    sub(4, 2500, 'D', 'WRONG_ANSWER', old),
  ]);
  store.saveReview('astra', '2500:A', {
    ...emptyReview(),
    status: 'reviewing',
    nextReview: new Date(now.getTime() - 3 * 86400000).toISOString(),
  });
  store.saveReview('astra', '2500:B', {
    ...emptyReview(),
    status: 'reviewing',
    nextReview: new Date(`${tomorrow}T12:00:00+08:00`).toISOString(),
  });
  store.saveReview('astra', '2500:C', {
    ...emptyReview(),
    status: 'reviewing',
    nextReview: now.toISOString(),
  });
  store.enrich('astra', [], [], catalogPool());
  store.combinedTrainingDay(now);
  store.externalPut('ai', 'config', {
    baseUrl: 'https://fixture.invalid/v1',
    apiKey: 'fixture',
    model: 'fixture',
  });
  const fetch: FetchLike = async (_, init) => {
    const body = JSON.parse((init as { body: string }).body);
    const last = body.messages.at(-1) as { role?: string } | undefined;
    const message =
      last?.role === 'tool'
        ? { role: 'assistant', content: '方案已生成，等待你确认。' }
        : {
            role: 'assistant',
            content: '',
            tool_calls: [
              {
                id: 'call-1',
                type: 'function',
                function: {
                  name: 'propose_change',
                  arguments: JSON.stringify({ action, input }),
                },
              },
            ],
          };
    return {
      ok: true,
      status: 200,
      json: async () => ({
        id: 'chat-fixture',
        object: 'chat.completion',
        created: 1,
        model: 'fixture',
        choices: [{ index: 0, finish_reason: 'stop', message }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }),
    };
  };
  return { store, service: new AgentService(store, fetch), now, today, tomorrow };
}

async function runAgent(f: AgentFixture, message: string) {
  const session = (await f.service.route('sessions', 'POST', { context: { kind: 'general' } })) as Extract<
    AgentRecord,
    { kind: 'session' }
  >;
  const events: AgentEvent[] = [];
  for await (const e of f.service.run({ sessionId: session.id, message, requestId: crypto.randomUUID() }))
    events.push(e);
  return events;
}
function latestProposal(f: AgentFixture) {
  const p = f.service.records().filter((r) => r.kind === 'proposal').at(-1);
  assert.ok(p && p.kind === 'proposal');
  return p;
}

test('agent plan proposal previews without writing, then applies once on approval and survives backup', async () => {
  const f = agentFixture('plan', { date: 'today', removeKeys: ['2500:D'], includeDue: false });
  try {
    const planBefore = f.store.get<{ review: { key: string }[]; newKeys: string[] }>(
      'daily_plans',
      'astra',
      f.today,
    )!;
    assert.ok(planBefore.review.some((r) => r.key === '2500:D'));
    const reviewsBefore = f.store.all('submissions', 'astra').length;

    const events = await runAgent(f, '把今天复习栏里的待复盘题去掉');
    assert.equal(events.at(-1)?.type, 'complete');
    const p = latestProposal(f);
    assert.equal(p.status, 'pending');
    assert.equal(p.action, 'plan');
    assert.match(p.preview, /修改前/);
    assert.match(p.preview, /修改后/);
    assert.match(p.preview, /说明/);
    assert.match(p.preview, /调整 /);
    // 提案阶段绝不写学习数据（只落待确认提案本身）。
    assert.deepEqual(f.store.get('daily_plans', 'astra', f.today), planBefore);
    assert.equal(f.store.all('submissions', 'astra').length, reviewsBefore);
    assert.equal(f.store.activeProgram(), null);

    const applied = await f.service.decide({ id: p.id, approve: true });
    assert.equal(applied.status, 'applied');
    assert.match(applied.result ?? '', /已写入/);
    const planAfter = f.store.get<{ review: { key: string }[] }>('daily_plans', 'astra', f.today)!;
    assert.ok(!planAfter.review.some((r) => r.key === '2500:D'));
    assert.equal(planAfter.review.length, planBefore.review.length - 1);
    // 重复确认不重复执行。
    const again = await f.service.decide({ id: p.id, approve: true });
    assert.equal(again.status, 'applied');
    assert.deepEqual(f.store.get('daily_plans', 'astra', f.today), planAfter);

    // 旧 v13 备份可还原本次写入。
    const restored = new Store(':memory:');
    try {
      restored.restore(f.store.backup());
      assert.deepEqual(restored.get('daily_plans', 'astra', f.today), planAfter);
    } finally {
      restored.close();
    }
  } finally {
    f.store.close();
  }
});

test('agent plan proposal expires when data changes and rejection leaves the plan untouched', async () => {
  const f = agentFixture('plan', { date: 'today', removeKeys: ['2500:D'] });
  try {
    const planBefore = f.store.get('daily_plans', 'astra', f.today);
    await runAgent(f, '去掉今天复习栏里的待复盘题');
    const first = latestProposal(f);
    // 提案之后数据变化：确认时必须失效。
    f.store.saveReview('astra', '2500:A', {
      ...f.store.review('astra', '2500:A'),
      rootCause: '用户刚刚改了笔记',
    });
    await assert.rejects(() => f.service.decide({ id: first.id, approve: true }), /数据已变化/);
    assert.equal(latestProposal(f).status, 'expired');
    assert.deepEqual(f.store.get('daily_plans', 'astra', f.today), planBefore);

    // 再生成一份并拒绝：不改题单。
    await runAgent(f, '去掉今天复习栏里的待复盘题');
    const second = latestProposal(f);
    const rejected = await f.service.decide({ id: second.id, approve: false });
    assert.equal(rejected.status, 'rejected');
    assert.deepEqual(f.store.get('daily_plans', 'astra', f.today), planBefore);
  } finally {
    f.store.close();
  }
});

test('agent program proposal previews a draft without persisting and activates only after approval', async () => {
  const f = agentFixture('program', { duration: 7, focus: ['数学'], dailyCount: 6 });
  try {
    const events = await runAgent(f, '按数学主攻排一份 7 天训练计划');
    assert.equal(events.at(-1)?.type, 'complete');
    const p = latestProposal(f);
    assert.equal(p.action, 'program');
    assert.equal(p.status, 'pending');
    assert.match(p.preview, /修改前/);
    assert.match(p.preview, /修改后/);
    assert.match(p.preview, /生成 7 天训练计划/);
    assert.equal(new ProgramService(f.store, () => f.now).draft(), null);
    assert.equal(new ProgramService(f.store, () => f.now).active(), null);
    assert.deepEqual(f.store.externalAll(programNamespace('astra', '')), []);

    const applied = await f.service.decide({ id: p.id, approve: true });
    assert.equal(applied.status, 'applied');
    assert.match(applied.result ?? '', /已启用/);
    const active = f.store.activeProgram();
    assert.ok(active);
    assert.equal(active!.status, 'active');
    assert.equal(active!.duration, 7);
    assert.equal(active!.dailyCount, 6);
    assert.deepEqual(active!.focus, ['数学']);

    const restored = new Store(':memory:');
    try {
      restored.restore(f.store.backup());
      assert.equal(restored.activeProgram()?.id, active!.id);
      assert.equal(restored.activeProgram()?.status, 'active');
    } finally {
      restored.close();
    }
  } finally {
    f.store.close();
  }
});

test('agent weekly proposal normalizes aliases and writes only after approval', async () => {
  const f = agentFixture('weekly', { categories: ['图论'] });
  try {
    const before = f.store.weeklyGoal();
    const events = await runAgent(f, '把这周目标换成图论');
    assert.equal(events.at(-1)?.type, 'complete');
    const p = latestProposal(f);
    assert.equal(p.action, 'weekly');
    assert.match(p.preview, /专注/);
    assert.match(p.preview, /图与树/);
    assert.deepEqual(f.store.weeklyGoal(), before);
    const applied = await f.service.decide({ id: p.id, approve: true });
    assert.equal(applied.status, 'applied');
    const goal = f.store.weeklyGoal();
    assert.equal(goal?.mode, 'focus');
    assert.deepEqual(goal?.categories, ['图与树']);
  } finally {
    f.store.close();
  }
});
