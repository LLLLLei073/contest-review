import { localDay } from './core-store.js';
import type { ProblemRow } from './domain.js';

/** 错题库查询条件：服务端路由与 Agent 工具共用同一套口径。 */
export interface ProblemQuery {
  q?: string;
  source?: 'all' | 'cf' | 'atcoder' | 'luogu';
  tag?: string;
  reason?: string;
  status?: 'pending' | 'reviewing' | 'mastered';
  solved?: 'yes' | 'no';
  ignored?: 'yes' | 'no';
  min?: number;
  max?: number;
  contestId?: number;
  due?: 'yes';
}

/** 按条件筛选并排序错题；排序与既有 /problems 接口保持一致。 */
export function queryProblems(
  rows: ProblemRow[],
  query: ProblemQuery,
  now: Date = new Date(),
): ProblemRow[] {
  const today = localDay(now);
  const filtered = rows.filter(
    (p) =>
      (query.ignored === 'yes' ? p.review.ignored : !p.review.ignored) &&
      (query.source === 'all' || query.source === undefined
        ? true
        : (p.source ?? 'cf') === query.source) &&
      (!query.q ||
        `${p.name} ${p.contestId ?? ''}${p.index}`.toLowerCase().includes(query.q.toLowerCase())) &&
      (!query.tag || (p.source === 'atcoder' ? p.review.categories : p.tags).includes(query.tag)) &&
      (!query.reason || p.review.reasons.includes(query.reason)) &&
      (!query.status || p.review.status === query.status) &&
      (!query.solved || p.solved === (query.solved === 'yes')) &&
      (query.min === undefined || (p.rating !== null && p.rating >= query.min)) &&
      (query.max === undefined || (p.rating !== null && p.rating <= query.max)) &&
      (query.contestId === undefined || p.contestId === query.contestId) &&
      (!query.due ||
        (p.review.status === 'reviewing' &&
          !!p.review.nextReview &&
          localDay(new Date(p.review.nextReview)) <= today)),
  );
  return filtered.sort(
    (a, b) =>
      (a.review.nextReview || '9999').localeCompare(b.review.nextReview || '9999') ||
      b.failures - a.failures ||
      a.key.localeCompare(b.key),
  );
}
