import { test } from 'node:test';
import assert from 'node:assert/strict';
import { difficultyTiers, knowledgeCards, knowledgeFor } from '../shared/knowledge.js';

test('knowledge catalog: unique ids, non-empty tags and valid difficulty tiers', () => {
  const ids = knowledgeCards.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, '知识点 id 必须唯一');
  for (const card of knowledgeCards) {
    assert.ok(card.tags.length, `${card.id} 缺少 CF 标签（连战与归因都依赖标签）`);
    assert.ok(card.title, `${card.id} 缺少标题`);
    assert.ok(card.aliases.length, `${card.id} 缺少别名`);
    assert.ok(
      difficultyTiers.some((t) => t.level === card.difficulty),
      `${card.id} 难度档位 ${card.difficulty} 不在 difficultyTiers 内`,
    );
    for (const pre of card.prerequisites)
      assert.ok(ids.includes(pre), `${card.id} 的先修 ${pre} 不存在`);
  }
  // 五档难度都应被使用，避免档位形同虚设。
  assert.deepEqual(
    [...new Set(knowledgeCards.map((c) => c.difficulty))].sort(),
    [1, 2, 3, 4, 5],
    '五档难度都应至少覆盖一个知识点',
  );
  assert.equal(difficultyTiers.length, 5);
  assert.deepEqual(
    difficultyTiers.map((t) => t.name),
    ['入门', '基础', '进阶', '高级', '专家'],
  );
});

test('knowledgeFor attributes a problem to exactly one card by maximal tag overlap', () => {
  // 单标签命中：dp → 动态规划。
  assert.deepEqual(knowledgeFor(['dp']), ['dp']);
  // 无命中：返回空。
  assert.deepEqual(knowledgeFor(['not-a-real-tag']), []);
  assert.deepEqual(knowledgeFor([]), []);
  // 最大重叠优先：dp+trees 归 树形 DP（重叠 2），胜过 dp 卡与树卡（各 1）。
  assert.deepEqual(knowledgeFor(['dp', 'trees']), ['tree-dp']);
  // bitmasks+dp 归 状压与位运算。
  assert.deepEqual(knowledgeFor(['bitmasks', 'dp']), ['bitmask']);
  // 平局先比专度（标签更少的卡优先），再取卡数组序：graphs 各卡重叠 1，
  // 图遍历进阶/最小生成树/强连通都是单标签，取数组序最前的图遍历进阶。
  assert.deepEqual(knowledgeFor(['graphs']), ['graph-traversal']);
  // math+binary search 平局：二分答案（1 标签）比数论（2 标签）更专，归属二分。
  assert.deepEqual(knowledgeFor(['math', 'binary search']), ['binary-search']);
});
