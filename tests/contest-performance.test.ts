import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contestPerformance, calibrateBand } from '../shared/contest-performance';
import type { CFContest, CFRating, CFSubmission } from '../shared/domain';

const now = new Date('2026-12-01T04:00:00Z');
const day = 86400;
function ratedContest(
  id: number,
  updateAtSeconds: number,
  oldRating = 1200,
  newRating = 1241,
  startTimeSeconds = updateAtSeconds - 8100,
  durationSeconds = 7200,
): CFContest & { rating: CFRating } {
  return {
    id,
    name: `Round ${id}`,
    type: 'CF',
    phase: 'FINISHED',
    durationSeconds,
    startTimeSeconds,
    rating: { contestId: id, contestName: `Round ${id}`, oldRating, newRating, rank: 4000, ratingUpdateTimeSeconds: updateAtSeconds },
  };
}
function sub(
  id: number,
  contest: CFContest,
  index: string,
  verdict: string | undefined,
  offsetSeconds: number,
  rating?: number,
  tags: string[] = ['dp'],
  participantType = 'CONTESTANT',
): CFSubmission {
  return {
    id,
    contestId: contest.id,
    creationTimeSeconds: contest.startTimeSeconds! + offsetSeconds,
    problem: { contestId: contest.id, index, name: `${index} problem`, rating, tags },
    verdict,
    programmingLanguage: 'C++',
    author: { participantType },
  };
}
const emptyBand = { minimum: 1200, maximum: 1500, preferred: 1300, basis: 'CF 官方 Rating 1200' };

test('window keeps at most 8 newest rated contests and drops out-of-window ones', () => {
  const recentAt = Math.floor(now.getTime() / 1000) - 10 * day;
  const contests = Array.from({ length: 10 }, (_, i) => ratedContest(9000 + i, recentAt - i * day));
  contests.push(ratedContest(8000, recentAt - 95 * day));
  const performance = contestPerformance(contests, [], now);
  assert.equal(performance.sampledContests, 8);
  // 这些比赛没有赛时提交,不产生场次明细,只进趋势历史。
  assert.equal(performance.contests.length, 0);
  assert.equal(performance.ratingTrend.history[0].contestId, 9007);
  assert.equal(performance.ratingTrend.end, 1241);
});

test('no rated contests yields a neutral profile that must not shift plans', () => {
  const performance = contestPerformance([], [], now);
  assert.equal(performance.sampledContests, 0);
  assert.deepEqual(performance.adjustments, { bandShift: 0, upsolveKeys: [], styleHint: 'balanced' });
  assert.deepEqual(calibrateBand(emptyBand, performance), emptyBand);
  assert.equal(calibrateBand(emptyBand, null).basis, emptyBand.basis);
});

test('in-contest timeline separates solved, frontier and practice noise; same day recomputation is stable', () => {
  const contest = ratedContest(9100, Math.floor(now.getTime() / 1000) - 5 * day);
  const submissions = [
    sub(1, contest, 'A', 'WRONG_ANSWER', 300, 800),
    sub(2, contest, 'A', 'OK', 600, 800),
    sub(3, contest, 'B', 'OK', 2400, 1500),
    sub(4, contest, 'D', 'WRONG_ANSWER', 3600, 1800),
    sub(5, contest, 'D', 'TIME_LIMIT_EXCEEDED', 5400, 1800),
    // 练习与虚拟赛提交不算赛时表现。
    sub(6, contest, 'D', 'OK', 3 * day, 1800, ['dp'], 'PRACTICE'),
    sub(7, contest, 'C', 'OK', 1200, 1400, ['dp'], 'VIRTUAL'),
  ];
  const performance = contestPerformance([contest], submissions, now);
  const row = performance.contests[0];
  assert.equal(row.solvedCount, 2);
  assert.equal(row.attemptedCount, 3);
  assert.equal(row.failures, 3);
  assert.equal(row.firstACMinutes, 10);
  assert.deepEqual(row.frontier, [
    { index: 'D', name: 'D problem', rating: 1800, tags: ['dp'], attempts: 2, failures: 2 },
  ]);
  assert.deepEqual(performance.frontier.map((f) => f.key), ['9100:D']);
  assert.equal(performance.anchor.inContestMax, 1500);
  assert.equal(performance.ratingTrend.delta, 41);
  assert.equal(performance.speed.bands[0].label, '第 1 题');
  assert.equal(performance.speed.bands[0].medianMinutes, 10);
  assert.equal(performance.speed.bands[1].medianMinutes, 40);
  assert.equal(performance.adjustments.bandShift, 100);
  assert.deepEqual(performance.adjustments.upsolveKeys, ['9100:D']);
  assert.equal(performance.signals.some((s) => s.id === 'frontier-open'), true);
  assert.equal(
    JSON.stringify(contestPerformance([contest], submissions, new Date('2026-12-01T15:00:00Z'))),
    JSON.stringify(performance),
  );
});

test('anchor shifts band by in-contest frontier and upsolve queue respects the difficulty cap', () => {
  const recent = Math.floor(now.getTime() / 1000) - 5 * day;
  const weak = ratedContest(9200, recent, 1400, 1300);
  const weakSubs = [sub(1, weak, 'A', 'OK', 600, 900)];
  const weakProfile = contestPerformance([weak], weakSubs, now);
  assert.equal(weakProfile.anchor.inContestMax, 900);
  assert.equal(weakProfile.adjustments.bandShift, -100);
  const shifted = calibrateBand(emptyBand, weakProfile);
  assert.equal(shifted.minimum, emptyBand.minimum);
  assert.equal(shifted.maximum, 1400);
  assert.equal(shifted.preferred, 1200);
  assert.match(shifted.basis, /赛时校准 -100/);

  const strong = ratedContest(9201, recent, 1200, 1300);
  const strongSubs = [
    sub(1, strong, 'A', 'OK', 600, 1600),
    sub(2, strong, 'B', 'WRONG_ANSWER', 3000, 1900),
    sub(3, strong, 'C', 'WRONG_ANSWER', 3600, 2400),
  ];
  const strongProfile = contestPerformance([strong], strongSubs, now);
  assert.equal(strongProfile.adjustments.bandShift, 100);
  // 前沿题超出锚点 +300 的部分不进入补题队列，近期的 2600 优先于 2400。
  assert.deepEqual(strongProfile.adjustments.upsolveKeys, ['9201:B']);
  assert.equal(calibrateBand(emptyBand, strongProfile).preferred, 1400);
});

test('penalty and trend signals reflect failure density and the last three contests', () => {
  const recent = Math.floor(now.getTime() / 1000) - 5 * day;
  const messy = ratedContest(9300, recent, 1200, 1150);
  const messySubs = [
    sub(1, messy, 'A', 'OK', 600, 800),
    sub(2, messy, 'B', 'WRONG_ANSWER', 900, 1400),
    sub(3, messy, 'B', 'WRONG_ANSWER', 1500, 1400),
    sub(4, messy, 'B', 'WRONG_ANSWER', 2100, 1400),
    sub(5, messy, 'B', 'OK', 2700, 1400),
    sub(6, messy, 'C', 'OK', 3300, 1200),
  ];
  const profile = contestPerformance([messy], messySubs, now);
  assert.equal(profile.accuracy.failuresPerAc, 1);
  assert.deepEqual(profile.accuracy.worst, [{ contestId: 9300, index: 'B', failures: 3 }]);
  assert.equal(profile.signals.some((s) => s.id === 'penalty'), true);

  const declines = [0, 1, 2].map((i) => ratedContest(9400 + i, recent - i * 10 * day, 1300 - i * 40, 1300 - (i + 1) * 40));
  const declining = contestPerformance(declines, [], now);
  assert.equal(declining.ratingTrend.direction, 'down');
  assert.equal(declining.adjustments.styleHint, 'steady');
  assert.equal(declining.signals.some((s) => s.id === 'trend-down'), true);
  assert.equal(declining.signals.some((s) => s.id === 'frontier-open'), false);

  const rising = ratedContest(9500, recent, 1200, 1320);
  const upProfile = contestPerformance([rising], [], now);
  assert.equal(upProfile.ratingTrend.direction, 'up');
  assert.equal(upProfile.adjustments.styleHint, 'sprint');
});
