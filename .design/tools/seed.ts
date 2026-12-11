// 生成视觉探索用的确定性种子数据（备份 JSON）。
// 用法：npx tsx .design/tools/seed.ts
// 产物：.design/fixtures/seed-backup.json —— capture.mjs --seed 用它恢复数据。
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Store } from '../../server/store';
import { fixtureInput, submission } from '../../tests/analysis-fixtures';
import type { CFContest, CFRating } from '../../shared/domain';

const HANDLE = 'design_seed';
const store = new Store(':memory:');
store.activate(HANDLE);

// 1) 主比赛：复用分析夹具（带 rating 变化与提交记录）。
const data = fixtureInput();
store.ingest(HANDLE, data.submissions);
store.enrich(
  HANDLE,
  data.contests,
  data.contests.flatMap((c) => (c.rating ? [c.rating] : [])),
  data.problems,
);

// 2) 第二场比赛：留几道未 AC 题，让补题清单与错题页有内容。
const second: CFContest & { rating: CFRating } = {
  id: 9100,
  name: 'Seed Round #9100',
  type: 'CF',
  phase: 'FINISHED',
  frozen: false,
  startTimeSeconds: 1732000000,
  durationSeconds: 5400,
  rating: {
    contestId: 9100,
    contestName: 'Seed Round #9100',
    rank: 240,
    oldRating: 1410,
    newRating: 1445,
    ratingUpdateTimeSeconds: 1732006000,
  },
};
const secondProblems = ['A', 'B', 'C', 'D'].map((index, position) => ({
  contestId: 9100,
  index,
  name: 'Seed Problem ' + index,
  rating: 1200 + position * 100,
  tags: ['greedy', 'math'],
}));
store.enrich(HANDLE, [second], [second.rating], secondProblems);
store.ingest(HANDLE, [
  submission(92001, 600, 'OK', 'A', 'CONTESTANT', second.startTimeSeconds!, 9100),
  submission(92002, 1500, 'WRONG_ANSWER', 'B', 'CONTESTANT', second.startTimeSeconds!, 9100),
  submission(92003, 2400, 'OK', 'C', 'CONTESTANT', second.startTimeSeconds!, 9100),
  submission(92004, 3200, 'TIME_LIMIT_EXCEEDED', 'D', 'CONTESTANT', second.startTimeSeconds!, 9100),
]);

// 3) 手动题目：让错题页与统计有足够样本。
for (let i = 0; i < 12; i++)
  store.manualProblem(HANDLE, {
    contestId: 9700 + i,
    index: 'A',
    name: `Seed manual problem ${i}`,
    rating: 1100 + (i % 5) * 100,
    tags: [['binary search', 'dp', 'graph', 'math', 'greedy'][i % 5]],
  });

// 4) 训练目标与近期提交检查时间。
store.saveWeeklyGoal({ mode: 'focus', categories: ['搜索与技巧'] });
store.markRecentChecked(HANDLE);

// 5) 一条已完成的同步任务，让「同步状态」有内容。
store.put('jobs', HANDLE, 'seed-full', {
  id: 'seed-full',
  handle: HANDLE,
  mode: 'full',
  status: 'completed',
  processed: 9,
  cursor: 1,
  message: 'seed',
  startedAt: '2026-09-19T00:00:00.000Z',
});

const backup = store.backup();
store.close();

const file = resolve('.design/fixtures/seed-backup.json');
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, JSON.stringify(backup), 'utf8');
console.log(`已写入 ${file}（${(JSON.stringify(backup).length / 1024).toFixed(1)} KB）`);
