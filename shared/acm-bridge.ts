import { z } from 'zod';
import { localDay } from './core-store.js';
import type { CoreStore } from './core-store.js';

/** AcM 本地测评机联动配置。URL 只允许指向本机回环（产品边界：两系统必须同机）。 */
export const ACM_CONFIG_NAMESPACE = 'acm';
export const ACM_CONFIG_KEY = 'config';
export const acmConfigSchema = z.object({
  url: z
    .string()
    .trim()
    .max(200)
    .regex(/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/, '测评机地址只允许 http://127.0.0.1 或 http://localhost（可带端口）'),
  token: z.string().max(300).default(''),
  syncEnabled: z.boolean().default(true),
  /** 自动确认评价：同步后把当日计划内、AcM 判 AC 的待评价题自动记录为独立完成（默认关）。 */
  autoConfirmEval: z.boolean().default(false),
});
export type AcmConfig = z.infer<typeof acmConfigSchema>;

export function maskAcmToken(token: string): string {
  if (!token) return '';
  if (token.length <= 8) return token.slice(0, 2) + '…';
  return `${token.slice(0, 6)}…${token.slice(-4)}`;
}

export const acmSettingsView = (config: AcmConfig | null, extra?: Record<string, unknown>) => ({
  configured: !!config,
  url: config?.url ?? '',
  token: config ? maskAcmToken(config.token) : '',
  syncEnabled: config?.syncEnabled ?? false,
  autoConfirmEval: config?.autoConfirmEval ?? false,
  ...extra,
});

/** host 校验：仅回环。与 SSRF 防线一致——本功能按产品设计只允许本机联动。 */
export function validateAcmUrl(url: string): void {
  const parsed = new URL(url);
  if (parsed.protocol !== 'http:') throw new Error('测评机地址只支持 http（仅限本机）');
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname))
    throw new Error('测评机地址只允许指向本机（127.0.0.1 / localhost）');
}

const judgeDataSchema = z.object({
  generatedAt: z.string(),
  problems: z
    .array(
      z.object({
        problemId: z.string(),
        title: z.string(),
        cfKey: z.string().nullable(),
        submissions: z.number().default(0),
        acCount: z.number().default(0),
        lastAcAt: z.string().nullable().default(null),
        lastStatus: z.string().nullable().default(null),
        lastSubmittedAt: z.string().nullable().default(null),
      }),
    )
    .default([]),
  recent: z
    .array(
      z.object({
        id: z.string(),
        problemId: z.string(),
        title: z.string().default(''),
        status: z.string().default(''),
        createdAt: z.string(),
        cfKey: z.string().nullable().default(null),
      }),
    )
    .default([]),
});
export type JudgeData = z.infer<typeof judgeDataSchema>;

export interface AcmSyncOutcome {
  ingested: number;
  skipped: number;
  fetchedAt: string;
}

/** 拉取并归一化 judge-data；落库由调用方（CoreStore.ingestAcm）执行。 */
export async function fetchJudgeData(
  config: AcmConfig,
  since: string | null,
  fetchLike: typeof fetch,
): Promise<{ data: JudgeData; records: { id: string; cfKey: string; title: string; ac: boolean; submittedAt: number }[] }> {
  const base = config.url.replace(/\/$/, '');
  const url = `${base}/api/review-bridge/judge-data${since ? `?since=${encodeURIComponent(since)}` : ''}`;
  let response: Response;
  try {
    response = await fetchLike(url, {
      headers: { authorization: `Bearer ${config.token}`, 'x-review-app': '1' },
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new Error('无法连接测评机，请确认 AcM 正在运行且地址正确');
  }
  if (response.status === 401) throw new Error('测评机令牌不正确，请到 AcM 管理端复制最新令牌');
  if (!response.ok) throw new Error(`测评机返回 ${response.status}，请查看 AcM 日志`);
  const data = judgeDataSchema.parse(await response.json());
  // recent 为提交级明细（含非 AC），按 id 幂等落库；problems 聚合供对齐校验。
  const known = new Set(data.problems.map((p) => p.problemId));
  const records = data.recent
    .filter((r) => r.cfKey && known.has(r.problemId))
    .map((r) => ({
      id: r.id,
      cfKey: r.cfKey!,
      title: r.title || knownTitle(data, r.problemId),
      ac: r.status === 'AC',
      submittedAt: Date.parse(r.createdAt) || Date.parse(data.generatedAt),
    }));
  return { data, records };
}

function knownTitle(data: JudgeData, problemId: string): string {
  return data.problems.find((p) => p.problemId === problemId)?.title ?? '';
}

/** 同步执行（fetch 可注入以便测试桩）：拉取 → ingestAcm → 推进游标。 */
export async function syncJudgeDataWith(
  store: CoreStore,
  config: AcmConfig,
  fetchLike: typeof fetch,
): Promise<AcmSyncOutcome> {
  validateAcmUrl(config.url);
  if (!store.active()) throw new Error('请先绑定 Codeforces 账号，再同步测评机记录');
  const cursor = store.externalGet<{ lastSyncAt: string | null }>(ACM_CONFIG_NAMESPACE, 'cursor');
  const { data, records } = await fetchJudgeData(config, cursor?.lastSyncAt ?? null, fetchLike);
  if (records.length) store.ingestAcm(store.active(), records);
  const fetchedAt = data.generatedAt || new Date().toISOString();
  store.externalPut(ACM_CONFIG_NAMESPACE, 'cursor', {
    lastSyncAt: fetchedAt,
    lastIngested: records.length,
    localDay: localDay(new Date()),
  });
  return { ingested: records.length, skipped: data.recent.length - records.length, fetchedAt };
}
