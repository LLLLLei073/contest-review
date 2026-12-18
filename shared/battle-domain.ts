import { z } from 'zod';
import { catalogSchema } from './training.js';
import { knowledgeCards } from './knowledge.js';
import { problemSchema, type CFSubmission } from './domain.js';

export const BATTLE_RULE_VERSION = 'battle-1';
export const BATTLE_CHALLENGE_VERSION = 'battle-2';
// 自定义主题连战：AI 把任意主题映射为 CF 标签组合，skillId 仍指向最近的
// 知识卡以保持奖励归因链路（掌握度/BKT/学习转移）完全复用。
export const battleCustomSchema = z.object({
  theme: z.string().trim().min(1).max(60),
  tags: z.array(z.string().min(1).max(50)).min(1).max(6),
});
export type BattleCustom = z.infer<typeof battleCustomSchema>;
export const battleItemSchema = z.object({
  id: z.string().uuid(),
  problem: catalogSchema.shape.problems.element,
  issuedAt: z.string().datetime(),
  closedAt: z.string().datetime().nullable(),
  outcome: z.enum(['current', 'accepted', 'skipped', 'failed']),
  submissionId: z.number().int().positive().nullable(),
  acceptedAt: z.string().datetime().nullable(),
  evaluation: z.enum(['independent', 'hint', 'failed']).nullable(),
  evaluatedAt: z.string().datetime().nullable(),
});
export const battleSessionSchema = z
  .object({
    id: z.string().uuid(),
    handle: z.string().min(1),
    skillId: z.string().refine((id) => knowledgeCards.some((c) => c.id === id)),
    ruleVersion: z.literal(BATTLE_RULE_VERSION),
    revision: z.number().int().nonnegative(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    status: z.enum(['active', 'paused', 'ended']),
    exhausted: z.boolean(),
    minimum: z.number().int().min(800).max(4000),
    maximum: z.number().int().min(800).max(4000),
    preferred: z.number().int().min(800).max(4000),
    items: z.array(battleItemSchema).max(20000),
    operations: z.array(z.string().uuid()).max(20000),
    custom: battleCustomSchema.nullable().optional(),
  })
  .refine((s) => s.minimum <= s.preferred && s.preferred <= s.maximum, '难度区间无效');
export type BattleSession = z.infer<typeof battleSessionSchema>;
export type BattleItem = z.infer<typeof battleItemSchema>;

/**
 * 单人连战（battle-2）：一局固定题量，按真实错题/复习/今日新知识别，
 * 逐题自评并回流错题本复习曲线。旧的 battle-1 继续保留读取与恢复，不再开局。
 */
export const battleChallengeItemSchema = z.object({
  id: z.string().uuid(),
  problem: problemSchema,
  origin: z.enum(['due', 'pending', 'review', 'new']),
  result: z.enum(['independent', 'hint', 'failed']).nullable(),
  reason: z.string().trim().min(1).max(80).nullable(),
  elapsedSeconds: z.number().int().nonnegative().nullable(),
  answeredAt: z.string().datetime().nullable(),
});
export type BattleChallengeItem = z.infer<typeof battleChallengeItemSchema>;
export const battleChallengeSessionSchema = z.object({
  id: z.string().uuid(),
  handle: z.string().min(1),
  ruleVersion: z.literal(BATTLE_CHALLENGE_VERSION),
  revision: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  status: z.enum(['active', 'ended']),
  endedAt: z.string().datetime().nullable(),
  theme: z.string().trim().min(1).max(60),
  domain: z.string().trim().min(1).max(40).nullable(),
  tag: z.string().trim().min(1).max(60).nullable(),
  includeNew: z.boolean(),
  timerEnabled: z.boolean(),
  requestedCount: z.number().int().min(1).max(10),
  items: z.array(battleChallengeItemSchema).min(1).max(100),
  operations: z.array(z.string().uuid()).max(2000),
  origin: z.enum(['manual', 'agent']),
});
export type BattleChallengeSession = z.infer<typeof battleChallengeSessionSchema>;
export const battleStoredSchema = z.union([battleSessionSchema, battleChallengeSessionSchema]);
export type BattleStored = z.infer<typeof battleStoredSchema>;
export function isChallengeSession(session: BattleStored): session is BattleChallengeSession {
  return session.ruleVersion === BATTLE_CHALLENGE_VERSION;
}

export const battleResultLabels = {
  independent: '独立做对',
  hint: '借助提示',
  failed: '没做出来',
} as const;
export const battleOriginLabels = {
  due: '到期复习',
  pending: '待复盘错题',
  review: '复习中错题',
  new: '今日新知',
} as const;
export type BattleOrigin = keyof typeof battleOriginLabels;
export type BattleResult = keyof typeof battleResultLabels;
export interface BattleStats {
  total: number;
  answered: number;
  independent: number;
  hint: number;
  failed: number;
  unanswered: number;
  /** 作答题目中「独立做对 + 借助提示」的占比；未作答不计入分母。 */
  accuracy: number;
  independentRate: number;
  score: number;
  maxStreak: number;
  currentStreak: number;
  durationSeconds: number;
  answeredSeconds: number;
  averageSeconds: number;
}
/** 连战计分：独立做对 100 分并叠加连对加成（每连对 +20，封顶 +80）；借助提示 50 分；没做出来 0 分。 */
export function battleStats(session: BattleChallengeSession, now = new Date()): BattleStats {
  let streak = 0,
    maxStreak = 0,
    score = 0,
    answered = 0,
    independent = 0,
    hint = 0,
    failed = 0,
    answeredSeconds = 0;
  for (const item of session.items) {
    if (item.result === null) continue;
    answered++;
    answeredSeconds += item.elapsedSeconds ?? 0;
    if (item.result === 'independent') {
      independent++;
      streak++;
      maxStreak = Math.max(maxStreak, streak);
      score += 100 + Math.min(streak - 1, 4) * 20;
    } else if (item.result === 'hint') {
      hint++;
      streak = 0;
      score += 50;
    } else {
      failed++;
      streak = 0;
    }
  }
  const end = session.endedAt ? Date.parse(session.endedAt) : now.getTime();
  const durationSeconds = Math.max(0, Math.round((end - Date.parse(session.createdAt)) / 1000));
  const solved = independent + hint;
  return {
    total: session.items.length,
    answered,
    independent,
    hint,
    failed,
    unanswered: session.items.length - answered,
    accuracy: answered ? Math.round((solved / answered) * 100) : 0,
    independentRate: answered ? Math.round((independent / answered) * 100) : 0,
    score,
    maxStreak,
    currentStreak: streak,
    durationSeconds,
    answeredSeconds,
    averageSeconds: answered ? Math.round(answeredSeconds / answered) : 0,
  };
}
export interface BattleReward {
  itemId: string;
  problemKey: string;
  skillId: string;
  category: string;
  result: 'independent' | 'hint' | 'failed';
  at: string;
  evaluatedAt: string;
  multiplier: number;
  submissionId: number | null;
  score: number;
}
export function acceptedFor(item: BattleItem, submission: CFSubmission, handle: string) {
  return (
    submission.id === item.submissionId &&
    submission.verdict === 'OK' &&
    !submission.author.teamId &&
    submission.author.members?.length === 1 &&
    submission.author.members[0].handle.toLowerCase() === handle.toLowerCase() &&
    `${submission.problem.contestId}:${submission.problem.index}` === item.problem.key &&
    submission.creationTimeSeconds * 1000 >= Date.parse(item.issuedAt) &&
    new Date(submission.creationTimeSeconds * 1000).toISOString() === item.acceptedAt
  );
}

/** Replay in issue order. An unresolved evaluation blocks rewards until its position is settled. */
export function battleRewards(session: BattleSession, submissions: CFSubmission[], assisted: Set<string>) {
  let streak = 0,
    blocked = false;
  const rewards: BattleReward[] = [];
  const skill = knowledgeCards.find((c) => c.id === session.skillId)!;
  for (const item of session.items) {
    if (item.outcome === 'current') continue;
    if (item.outcome === 'skipped') {
      streak = 0;
      continue;
    }
    if (!item.evaluation) {
      blocked = true;
      streak = 0;
      continue;
    }
    const result = assisted.has(item.id) ? 'hint' : item.evaluation;
    const valid =
      item.outcome === 'accepted' && submissions.some((s) => acceptedFor(item, s, session.handle));
    if (result === 'independent' && !valid) {
      blocked = true;
      streak = 0;
      continue;
    }
    streak = result === 'independent' ? streak + 1 : 0;
    const multiplier = result === 'independent' && !blocked ? 1 + Math.min(streak, 5) / 10 : 1;
    // Pending predecessors do not receive provisional ordinary rewards either.
    if (blocked) continue;
    rewards.push({
      itemId: item.id,
      problemKey: item.problem.key,
      skillId: session.skillId,
      category: skill.category,
      result,
      at: item.acceptedAt ?? item.closedAt!,
      evaluatedAt: item.evaluatedAt!,
      multiplier,
      submissionId: valid ? item.submissionId : null,
      score: result === 'independent' ? 70 + 15 * multiplier : result === 'hint' ? 45 : 15,
    });
  }
  return {
    rewards,
    streak: blocked ? 0 : streak,
    pending: session.items.filter((i) => i.outcome === 'accepted' && !i.evaluation).length,
  };
}

export function battleTheme(session: BattleStored) {
  if (isChallengeSession(session)) return session.theme;
  return session.custom?.theme ?? knowledgeCards.find((c) => c.id === session.skillId)?.title ?? session.skillId;
}
/** 选题允许的标签集合：自定义主题用 AI 映射的标签，知识卡连战用卡内标签。 */
export function battleTags(session: BattleSession) {
  const skill = knowledgeCards.find((c) => c.id === session.skillId)!;
  return session.custom ? session.custom.tags : skill.tags;
}
/** 连战实际进行到的时刻：已结束取结束时刻，进行中取最后一次作答/关闭时刻。 */
export function battlePlayedUntil(session: BattleStored) {
  if (isChallengeSession(session)) {
    if (session.status === 'ended') return session.endedAt ?? session.updatedAt;
    const answered = session.items.filter((i) => i.answeredAt).at(-1)?.answeredAt;
    return answered ?? session.updatedAt;
  }
  const closed = session.items.filter((i) => i.closedAt).at(-1)?.closedAt ?? session.updatedAt;
  return session.status === 'ended' ? session.updatedAt : session.items.some((i) => i.closedAt) ? closed : session.updatedAt;
}
export function battleDurationMinutes(session: BattleStored) {
  return Math.max(0, Math.round((Date.parse(battlePlayedUntil(session)) - Date.parse(session.createdAt)) / 60000));
}
export function battleSolvedCount(session: BattleStored) {
  return isChallengeSession(session)
    ? session.items.filter((i) => i.result === 'independent' || i.result === 'hint').length
    : session.items.filter((i) => i.outcome === 'accepted').length;
}
export function validateBattle(session: BattleStored, submissions: CFSubmission[]) {
  if (isChallengeSession(session)) return validateChallengeBattle(session);
  const ids = new Set<string>(),
    keys = new Set<string>();
  let last = Date.parse(session.createdAt);
  const allowed = new Set(battleTags(session));
  for (const [index, item] of session.items.entries()) {
    if (ids.has(item.id) || keys.has(item.problem.key)) throw new Error('连战题目重复');
    ids.add(item.id);
    keys.add(item.problem.key);
    if (
      !item.problem.tags.some((t) => allowed.has(t)) ||
      item.problem.key !== `${item.problem.contestId}:${item.problem.index}` ||
      item.problem.url !==
        `https://codeforces.com/contest/${item.problem.contestId}/problem/${item.problem.index}`
    )
      throw new Error('连战题目归属不一致');
    if (Date.parse(item.issuedAt) < last || Date.parse(item.issuedAt) > Date.parse(session.updatedAt))
      throw new Error('连战时间顺序无效');
    if (item.outcome === 'current') {
      if (
        index !== session.items.length - 1 ||
        item.closedAt ||
        item.submissionId ||
        item.acceptedAt ||
        item.evaluation ||
        item.evaluatedAt
      )
        throw new Error('连战当前题状态无效');
    } else {
      if (
        !item.closedAt ||
        Date.parse(item.closedAt) < Date.parse(item.issuedAt) ||
        Date.parse(item.closedAt) > Date.parse(session.updatedAt)
      )
        throw new Error('连战结束时间无效');
      if (item.outcome === 'accepted') {
        if (
          !submissions.some((s) => acceptedFor(item, s, session.handle)) ||
          Date.parse(item.acceptedAt!) > Date.parse(item.closedAt)
        )
          throw new Error('连战缺少有效个人 AC 证据');
      } else if (item.submissionId || item.acceptedAt) throw new Error('连战非 AC 题包含通过证据');
      if (
        (item.evaluation === null) !== (item.evaluatedAt === null) ||
        (item.evaluatedAt &&
          (Date.parse(item.evaluatedAt) < Date.parse(item.closedAt) ||
            Date.parse(item.evaluatedAt) > Date.parse(session.updatedAt))) ||
        (item.outcome === 'failed' && item.evaluation !== 'failed') ||
        (item.outcome === 'skipped' && item.evaluation !== null)
      )
        throw new Error('连战评价无效');
      last = Date.parse(item.closedAt);
    }
  }
  if (new Set(session.operations).size !== session.operations.length) throw new Error('连战操作重复');
  if (
    session.exhausted &&
    (session.status !== 'paused' || session.items.some((i) => i.outcome === 'current'))
  )
    throw new Error('连战题源状态无效');
}

/** battle-2 校验：题量与唯一性、已答题必须是前缀、结束时间一致、操作幂等去重。 */
export function validateChallengeBattle(session: BattleChallengeSession) {
  if (session.items.length > session.requestedCount) throw new Error('连战题量超出范围');
  const createdAt = Date.parse(session.createdAt);
  const updatedAt = Date.parse(session.updatedAt);
  const endedAt = session.endedAt ? Date.parse(session.endedAt) : null;
  if (session.status === 'ended' && endedAt === null) throw new Error('连战结束时间无效');
  if (session.status === 'active' && endedAt !== null) throw new Error('连战结束时间无效');
  if (endedAt !== null && (endedAt < createdAt || endedAt > updatedAt)) throw new Error('连战结束时间无效');
  const ids = new Set<string>(),
    keys = new Set<string>();
  let seenUnanswered = false;
  let last = createdAt;
  for (const item of session.items) {
    if (ids.has(item.id) || keys.has(item.problem.key)) throw new Error('连战题目重复');
    ids.add(item.id);
    keys.add(item.problem.key);
    if (item.result === null) {
      if (item.answeredAt || item.reason !== null || item.elapsedSeconds !== null)
        throw new Error('连战未作答题状态无效');
      seenUnanswered = true;
      continue;
    }
    if (seenUnanswered) throw new Error('连战作答顺序无效');
    if (!item.answeredAt) throw new Error('连战作答时间无效');
    const at = Date.parse(item.answeredAt);
    if (at < createdAt || at < last || at > (endedAt ?? updatedAt)) throw new Error('连战作答时间无效');
    last = at;
  }
  if (session.status === 'active' && !seenUnanswered) throw new Error('进行中的连战没有待作答题目');
  if (new Set(session.operations).size !== session.operations.length) throw new Error('连战操作重复');
}
