import { Store } from '../server/store.js';
import { emptyReview, type CFSubmission } from '../shared/domain.js';

export const NOW = new Date('2026-12-17T12:00:00+08:00');
export const TODAY = '2026-12-17';
export const TOMORROW = '2026-12-18';

export function sub(
  id: number,
  contestId: number,
  index: string,
  verdict: string,
  day: string,
  rating = 1200,
  tags = ['math'],
): CFSubmission {
  return {
    id,
    contestId,
    creationTimeSeconds: Math.floor(new Date(`${day}T10:00:00+08:00`).getTime() / 1000),
    problem: { contestId, index, name: `Task ${contestId}${index}`, rating, tags },
    verdict,
    programmingLanguage: 'GNU C++20',
    author: { participantType: 'PRACTICE' },
  };
}

export function catalogPool(count = 50): CFSubmission['problem'][] {
  return Array.from({ length: count }, (_, i) => ({
    contestId: 2100 + i,
    index: 'A',
    name: `Catalog ${i}`,
    rating: 1000 + (i % 5) * 100,
    tags: [i % 4 === 3 ? 'dp' : 'math'],
  }));
}

/** 固定日期、固定基线数据的训练库：错题 A–G（A 逾期、C 今天到期、B/F/G 明天到期、D 待复盘、E 忽略）+ 公开题库。 */
export function seededStore(now = NOW) {
  const s = new Store(':memory:');
  s.activate('kaze');
  s.saveWeeklyGoal({ mode: 'focus', categories: ['数学'] }, now);
  s.ingest('kaze', [
    sub(1, 2500, 'A', 'WRONG_ANSWER', '2026-12-10'),
    sub(2, 2500, 'B', 'WRONG_ANSWER', '2026-12-10'),
    sub(3, 2500, 'C', 'WRONG_ANSWER', '2026-12-10'),
    sub(4, 2500, 'D', 'WRONG_ANSWER', '2026-12-10'),
    sub(5, 2500, 'E', 'WRONG_ANSWER', '2026-12-10'),
    sub(6, 2500, 'F', 'WRONG_ANSWER', '2026-12-10'),
    sub(7, 2500, 'G', 'WRONG_ANSWER', '2026-12-10'),
  ]);
  s.saveReview('kaze', '2500:A', {
    ...emptyReview(),
    status: 'reviewing',
    nextReview: new Date(now.getTime() - 3 * 86400000).toISOString(),
  });
  s.saveReview('kaze', '2500:B', {
    ...emptyReview(),
    status: 'reviewing',
    nextReview: new Date(`${TOMORROW}T12:00:00+08:00`).toISOString(),
  });
  s.saveReview('kaze', '2500:C', {
    ...emptyReview(),
    status: 'reviewing',
    nextReview: new Date(now.getTime()).toISOString(),
  });
  // D 保持 pending（待复盘）；E 忽略；F/G 明天到期。
  s.saveReview('kaze', '2500:E', { ...emptyReview(), ignored: true });
  s.saveReview('kaze', '2500:F', {
    ...emptyReview(),
    status: 'reviewing',
    nextReview: new Date(`${TOMORROW}T12:00:00+08:00`).toISOString(),
  });
  s.saveReview('kaze', '2500:G', {
    ...emptyReview(),
    status: 'reviewing',
    nextReview: new Date(`${TOMORROW}T12:00:00+08:00`).toISOString(),
  });
  s.enrich('kaze', [], [], catalogPool());
  return s;
}

/** 去掉导出时间戳的备份指纹：用于断言「只读、不落库」。 */
export function stableBackup(store: Store) {
  const { exportedAt: _ignored, ...rest } = store.backup();
  return JSON.stringify(rest);
}
