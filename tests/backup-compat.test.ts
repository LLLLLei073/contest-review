import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Store } from '../server/store.js';
import { trainingContinuations } from '../shared/training-continuation.js';

const legacy = JSON.parse(
  readFileSync(new URL('./fixtures/legacy-v13-with-branches.json', import.meta.url), 'utf8'),
);

test('v13 backup with retired growth and battle branches restores losslessly', () => {
  const store = new Store(':memory:');
  try {
    store.restore(structuredClone(legacy));
    assert.equal(store.active(), 'design_seed');
    const backup = store.backup();
    assert.equal(backup.version, 13);
    const counts = Object.fromEntries(
      Object.entries(backup.tables).map(([name, rows]) => [name, (rows as unknown[]).length]),
    );
    assert.deepEqual(counts, {
      problems: 22,
      submissions: 13,
      reviews: 16,
      contests: 5,
      contest_reviews: 0,
      attempts: 0,
      jobs: 1,
      analysis_cache: 0,
      catalog_cache: 1,
      daily_plans: 1,
      training_meta: 1,
    });

    // 成长 schema 只保留校验：旧备份里的装备、提示与周任务快照仍完整读回。
    assert.deepEqual(store.externalGet('growth:design_seed:-', 'equipment'), {
      kind: 'equipment',
      appearance: 'orbit',
      palette: 'gold',
    });
    const notice = store.externalGet<{ kind: string; xp: number; achievements: string[] }>(
      'growth:design_seed:-',
      'notice',
    );
    assert.equal(notice?.kind, 'notice');
    assert.equal(notice?.xp, 35);
    assert.deepEqual(notice?.achievements, ['ac:1']);
    const weekly = store.externalGet<{ kind: string; week: string; goal: { week: string } }>(
      'growth:design_seed:-',
      'weekly:2026-12-07',
    );
    assert.equal(weekly?.kind, 'weekly');
    assert.equal(weekly?.goal.week, weekly?.week);

    // 连战数据可读回，但续接清单不再暴露 /battle 入口。
    const battle = store.externalGet<{ id: string; status: string; skillId: string }>(
      'battle:design_seed',
      '87aff36c-599e-4a95-8ab7-9c7caf82550f',
    );
    assert.equal(battle?.status, 'paused');
    assert.equal(battle?.skillId, 'dp');
    const continuations = trainingContinuations(store);
    assert.ok(continuations.some((row) => row.kind === 'workflow'));
    assert.ok(continuations.every((row) => row.kind === 'workflow'));
    assert.ok(continuations.every((row) => !row.href.includes('/battle')));

    // 同备份里的会话、规划与引导复盘不受清退影响。
    assert.ok(store.externalGet('agent:design_seed:-', 'f4c1e667-8777-4b6c-b168-4cc47641a919'));
    assert.ok(store.externalGet('planning:design_seed:-', 'preferences'));
    assert.ok(store.externalGet('planning:design_seed:-', '7d8b3603-692e-4f1d-8028-6d739b976067'));
    assert.ok(
      store.externalGet('review-workflow:design_seed:-', '570d57d5-bf36-4d63-a052-9d7fb4227ffb'),
    );

    // 恢复后的再导出仍包含全部旧命名空间，可再次完整恢复。
    const keys = backup.external!.map((row) => `${row.namespace}\0${row.key}`);
    for (const row of legacy.external) assert.ok(keys.includes(`${row.namespace}\0${row.key}`));
    const restoredAgain = new Store(':memory:');
    try {
      restoredAgain.restore(structuredClone(backup));
      assert.deepEqual(restoredAgain.externalGet('growth:design_seed:-', 'equipment'), {
        kind: 'equipment',
        appearance: 'orbit',
        palette: 'gold',
      });
      assert.equal(
        restoredAgain.externalGet<{ status: string }>(
          'battle:design_seed',
          '87aff36c-599e-4a95-8ab7-9c7caf82550f',
        )?.status,
        'paused',
      );
    } finally {
      restoredAgain.close();
    }
  } finally {
    store.close();
  }
});

test('retired growth schema still validates old backup rows and rejects malformed data atomically', () => {
  const store = new Store(':memory:');
  try {
    store.restore(structuredClone(legacy));
    const before = store.backup();
    const bad = structuredClone(legacy);
    const row = bad.external.find(
      (item: { namespace: string; key: string }) =>
        item.namespace === 'growth:design_seed:-' && item.key === 'equipment',
    );
    row.value.appearance = 'not-a-known-appearance';
    assert.throws(() => store.restore(bad));
    assert.equal(store.active(), 'design_seed');
    assert.deepEqual(store.backup().tables, before.tables);
    assert.deepEqual(store.externalGet('growth:design_seed:-', 'equipment'), {
      kind: 'equipment',
      appearance: 'orbit',
      palette: 'gold',
    });
  } finally {
    store.close();
  }
});
