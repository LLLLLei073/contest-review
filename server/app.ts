import { trainingContinuations } from '../shared/training-continuation.js';
import { AutomaticBackup } from './automatic-backup.js';
import { unsupportedBackup } from '../shared/backup-status.js';
import { backupSummary } from '../shared/backup-summary.js';
import Fastify from 'fastify';
import { Readable } from 'node:stream';
import { AgentService } from '../shared/agent-service.js';
import { growthRoute } from '../shared/growth.js';
import { LearningService } from '../shared/learning-service.js';
import { PlanningService } from '../shared/planning-service.js';
import { ProgramService } from '../shared/program-service.js';
import { BattleService } from '../shared/battle-service.js';
import { mapTheme } from '../shared/battle-theme.js';
import { generateBattleSummary } from '../shared/battle-summary.js';
import { monthlyReport } from '../shared/monthly-report.js';
import staticPlugin from '@fastify/static';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { attemptSchema, reviewSchema } from '../shared/domain.js';
import { Store, contestReviewSchema, localDay } from './store.js';
import { CodeforcesClient, SyncService, type CFClient } from './sync.js';
import { AnalysisService } from '../shared/analysis-service.js';
import { ContestHub } from '../shared/contest-hub.js';
import { TrainingService } from '../shared/training-service.js';
import { listAiModels } from '../shared/ai-models.js';
import { resolveAiConfiguration } from '../shared/ai-configuration.js';
import {
  AiReviewer,
  aiConfigSchema,
  aiReviewInputSchema,
  aiReviewNamespace,
  fetchSubmissionCode,
  mapProgrammingLanguage,
  maskApiKey,
  AI_CONFIG_KEY,
  AI_CONFIG_NAMESPACE,
  type AiConfig,
  type FetchLike,
  type PageFetchLike,
} from '../shared/ai-review.js';
import type { XcpcClient } from '../shared/xcpc.js';
import {
  AtcoderService,
  AtcoderClient,
  atcoderHandleSchema,
  atcoderProfile,
  atcoderNamespace,
  type AtcoderClientLike,
} from '../shared/atcoder.js';
import {
  LuoguService,
  LuoguClient,
  luoguUidSchema,
  luoguProfile,
  type LuoguClientLike,
} from '../shared/luogu.js';
import { buildInsights } from '../shared/insights.js';
import {
  ACM_CONFIG_NAMESPACE,
  ACM_CONFIG_KEY,
  acmConfigSchema,
  acmSettingsView,
  maskAcmToken,
  validateAcmUrl,
  syncJudgeDataWith,
  type AcmConfig,
} from '../shared/acm-bridge.js';

export async function buildApp(
  store: Store,
  cf: CFClient = new CodeforcesClient(),
  options: {
    desktop?: boolean;
    dev?: boolean;
    logger?: boolean;
    pageSize?: number;
    xcpc?: XcpcClient;
    atcoder?: AtcoderClientLike;
    luogu?: LuoguClientLike;
    aiFetch?: FetchLike;
    pageFetch?: PageFetchLike;
    acmFetch?: typeof fetch;
  } = {},
) {
  const app = Fastify({ logger: options.logger ?? false, bodyLimit: 100 * 1024 * 1024 });
  const sync = new SyncService(store, cf, options.pageSize);
  const analysis = new AnalysisService(store, cf);
  const atcoder = new AtcoderService(store, options.atcoder ?? new AtcoderClient());
  const luogu = new LuoguService(store, options.luogu ?? new LuoguClient());
  const hub = new ContestHub(store, sync, analysis, async () => {}, options.xcpc, atcoder);
  const training = new TrainingService(store, cf);
  const aiReviewer = new AiReviewer(options.aiFetch);
  const learning = new LearningService(store, aiReviewer);
  const planning = new PlanningService(store);
  app.route<{ Params: { action: string } }>({
    method: ['GET', 'POST', 'PUT'],
    url: '/api/planning/:action',
    handler: async (req) => planning.route(req.params.action, req.method, req.body),
  });
  app.route<{ Params: { action: string } }>({
    method: ['GET', 'POST'],
    url: '/api/program/:action',
    handler: async (req) => new ProgramService(store).route(req.params.action, req.method, req.body),
  });
  const agent = new AgentService(store, options.aiFetch);
  app.route<{ Params: { '*': string } }>({
    method: ['GET', 'POST'],
    url: '/api/agent/review/*',
    handler: async (req) =>
      agent.route('review/' + req.params['*'], req.method, req.body, req.query as Record<string, string>),
  });
  app.post('/api/agent/run', (req, reply) =>
    reply
      .type('application/x-ndjson')
      .header('Cache-Control', 'no-store')
      .send(
        Readable.from(
          (async function* () {
            try {
              for await (const event of agent.run(req.body)) yield JSON.stringify(event) + '\n';
            } catch (error) {
              yield JSON.stringify({ type: 'error', text: (error as Error).message }) + '\n';
            }
          })(),
        ),
      ),
  );
  app.route<{ Params: { action: string } }>({
    method: ['GET', 'POST', 'PUT', 'DELETE'],
    url: '/api/agent/:action',
    handler: async (req) =>
      agent.route(req.params.action, req.method, req.body, req.query as Record<string, string>),
  });
  app.route<{ Params: { action: string } }>({
    method: ['GET', 'PUT'],
    url: '/api/growth/:action',
    handler: async (req) => growthRoute(store, req.params.action, req.method, req.body, req.query),
  });
  app.post('/api/growth/weekly/activate', async (req) =>
    growthRoute(store, 'weekly/activate', 'POST', req.body),
  );
  app.route<{ Params: { action: string } }>({
    method: ['GET', 'POST'],
    url: '/api/learning/:action',
    handler: async (req) => learning.route(req.params.action, req.method, req.body),
  });
  const aiConfig = (): AiConfig | null => {
    const raw = store.externalGet(AI_CONFIG_NAMESPACE, AI_CONFIG_KEY);
    if (!raw) return null;
    const parsed = aiConfigSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  };
  const aiSettingsView = (config: AiConfig | null) => ({
    configured: !!config,
    baseUrl: config?.baseUrl ?? '',
    model: config?.model ?? '',
    apiKey: config ? maskApiKey(config.apiKey) : '',
  });
  app.addHook('onRequest', async (req, reply) => {
    const host = req.headers.host || '';
    if (!/^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(host))
      return reply.code(403).send({ error: '仅允许本机访问' });
    const origin = req.headers.origin;
    const allowed = [
      `http://${host}`,
      ...(options.dev ? ['http://127.0.0.1:5173', 'http://localhost:5173'] : []),
    ];
    if (origin && !allowed.includes(origin)) return reply.code(403).send({ error: '请求来源不受信任' });
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-review-app'] !== '1')
      return reply.code(403).send({ error: '缺少本地应用标识' });
    reply
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer')
      .header('X-Frame-Options', 'DENY');
  });
  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof z.ZodError)
      return reply.code(400).send({
        error: '输入格式不正确',
        details: error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).slice(0, 5),
      });
    const e = error as Error & { statusCode?: number };
    return reply
      .code(e.statusCode || 400)
      .send({ error: e.message || '操作失败，请重试；若持续出现，请到「设置与数据」检查同步与备份状态' });
  });
  const profile = () => {
    const h = store.active();
    if (!h) throw new Error('请先在设置中绑定 Codeforces 用户名');
    return h;
  };
  const idle = () => {
    if (sync.running || analysis.running || hub.isBusy() || atcoder.running || luogu.running)
      throw new Error('请等待当前同步或比赛分析完成');
  };
  const automatic = options.desktop
    ? new AutomaticBackup(
        store,
        () => !!sync.running || !!analysis.running || hub.isBusy() || !!atcoder.running || !!luogu.running,
      )
    : null;
  automatic?.start();
  // AcM 联动周期同步：10 分钟一次，配置关闭或任一同步运行中则跳过。
  let acmTimer: ReturnType<typeof setInterval> | null = null;
  // 自动确认评价：同步成功后按开关把当日 AcM AC 的待评价题记录为独立完成。
  const acmAutoConfirm = (config: AcmConfig) => {
    if (!config.autoConfirmEval || !store.active()) return;
    try {
      store.autoConfirmAcm(store.active());
    } catch {
      /* 静默：自动确认是锦上添花，失败不影响同步 */
    }
  };
  const acmTick = async () => {
    const config = acmConfig();
    if (!config?.syncEnabled || !store.active()) return;
    if (sync.running || analysis.running || hub.isBusy() || !!atcoder.running || !!luogu.running) return;
    try {
      await syncJudgeDataWith(store, config, options.acmFetch ?? fetch);
      acmAutoConfirm(config);
    } catch {
      /* 静默：状态页会显示 lastError 语义（游标未推进），60s 后重试由下一轮承担 */
    }
  };
  if (!options.desktop) {
    acmTimer = setInterval(() => void acmTick(), 600000);
    acmTimer.unref();
  }
  app.addHook('onClose', async () => {
    automatic?.stop();
    if (acmTimer) clearInterval(acmTimer);
  });
  app.get('/api/training/continuations', async () => trainingContinuations(store));
  app.get('/api/backup/summary', async () => backupSummary(store.backup()));
  app.get('/api/backup/automatic', async () => automatic?.status() ?? unsupportedBackup);
  app.put('/api/backup/automatic', async (req) => {
    if (!automatic) throw new Error('此运行方式不支持自动落盘备份');
    return automatic.configure(z.object({ enabled: z.boolean() }).parse(req.body).enabled);
  });
  app.post('/api/backup/automatic/run', async () => {
    if (!automatic) throw new Error('此运行方式不支持自动落盘备份');
    return automatic.run(true);
  });
  app.get('/api/health', async () => ({ ok: true }));
  app.get('/api/settings', async () => ({
    activeHandle: store.active(),
    handles: store.handles(),
    activeAtcoder: store.activeAtcoder(),
    atcoderHandles: store.atcoderHandles(),
    activeLuogu: store.activeLuogu(),
    luoguUsers: store.luoguUsers(),
    xcpcPlayer: hub.binding(),
    xcpcMode: hub.mode(),
  }));
  app.get('/api/xcpc/search', async (req) =>
    hub.search(z.object({ name: z.string() }).parse(req.query).name),
  );
  app.post('/api/xcpc/binding', async (req) =>
    hub.bind(z.object({ key: z.string().min(1).max(300) }).parse(req.body).key),
  );
  app.post('/api/xcpc/sync', async () => hub.syncPlayer());
  app.post('/api/xcpc/mode', async (req) => {
    hub.setMode(z.object({ mode: z.enum(['official', 'all']) }).parse(req.body).mode);
    return { mode: hub.mode() };
  });
  app.get('/api/ai/settings', async () => aiSettingsView(aiConfig()));
  // —— AcM 本地测评机联动 ——
  const acmConfig = (): AcmConfig | null => {
    const raw = store.externalGet(ACM_CONFIG_NAMESPACE, ACM_CONFIG_KEY);
    if (!raw) return null;
    const parsed = acmConfigSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  };
  const acmLastSync = () =>
    store.externalGet<{ lastSyncAt: string | null; lastIngested?: number }>(
      ACM_CONFIG_NAMESPACE,
      'cursor',
    );
  app.get('/api/acm/settings', async () => acmSettingsView(acmConfig()));
  app.put('/api/acm/settings', async (req) => {
    const body = z
      .object({
        url: z.string().trim().max(200),
        token: z.string().trim().max(300).default(''),
        syncEnabled: z.boolean().default(false),
        autoConfirmEval: z.boolean().default(false),
      })
      .parse(req.body);
    const config = acmConfigSchema.parse({
      url: body.url,
      // 令牌 masked round-trip：回显值原样提交时保留真实令牌。
      token: body.token === (acmConfig() ? maskAcmToken(acmConfig()!.token) : '') ? (acmConfig()?.token ?? '') : body.token,
      syncEnabled: body.syncEnabled,
      autoConfirmEval: body.autoConfirmEval,
    });
    validateAcmUrl(config.url);
    store.externalPut(ACM_CONFIG_NAMESPACE, ACM_CONFIG_KEY, config);
    return acmSettingsView(config);
  });
  app.get('/api/acm/status', async () => {
    const config = acmConfig();
    const cursor = acmLastSync();
    return acmSettingsView(config, {
      connected: false,
      lastSyncAt: cursor?.lastSyncAt ?? null,
      lastIngested: cursor?.lastIngested ?? 0,
    });
  });
  app.post('/api/acm/sync', async () => {
    const config = acmConfig();
    if (!config) throw new Error('请先在设置中填写测评机地址与令牌');
    const outcome = await syncJudgeDataWith(store, config, options.acmFetch ?? fetch);
    acmAutoConfirm(config);
    return { ...outcome, ...acmSettingsView(config) };
  });
  // 自动发现：探测本机常见 AcM 端口的 healthz，找到即回填地址（不自动保存）。
  app.get('/api/acm/discover', async () => {
    const ports = [27123, 27124];
    const probe = options.acmFetch ?? fetch;
    for (const port of ports) {
      const url = `http://127.0.0.1:${port}`;
      try {
        const res = await probe(`${url}/healthz`, { signal: AbortSignal.timeout(2000) });
        if (res.ok) return { found: true, url };
      } catch {
        /* 端口未开，继续探测 */
      }
    }
    return { found: false };
  });
  app.post('/api/ai/models', async (req) => listAiModels(req.body, aiConfig(), options.aiFetch));
  app.put('/api/ai/settings', async (req) => {
    const body = z
      .object({
        baseUrl: z.string().trim().min(1).max(300),
        apiKey: z.string().trim().max(300).default(''),
        model: z.string().trim().min(1).max(120),
      })
      .parse(req.body);
    const config = resolveAiConfiguration(body, aiConfig());
    store.externalPut(AI_CONFIG_NAMESPACE, AI_CONFIG_KEY, config);
    return aiSettingsView(config);
  });
  app.post('/api/ai/test', async (req) => {
    const config = resolveAiConfiguration(req.body, aiConfig());
    return { ok: true, message: await aiReviewer.test(config) };
  });
  app.post('/api/ai/capabilities', async (req) => {
    const config = resolveAiConfiguration(req.body, aiConfig());
    return aiReviewer.capabilities(config);
  });
  app.get('/api/review/contests', async () =>
    [...hub.rows(), ...atcoder.contests()].sort(
      (a, b) => (b.startTimeSeconds ?? 0) - (a.startTimeSeconds ?? 0),
    ),
  );
  app.get('/api/atcoder/binding', async () => ({
    activeHandle: store.activeAtcoder(),
    handles: store.atcoderHandles(),
    verified: !!(
      store.activeAtcoder() &&
      (store.all('submissions', atcoderProfile(store.activeAtcoder())).length ||
        atcoder.history(store.activeAtcoder())?.entries.length)
    ),
    job: store.activeAtcoder() ? store.latestJob(atcoderProfile(store.activeAtcoder())) : null,
    verifiedBy:
      store.activeAtcoder() && atcoder.history(store.activeAtcoder())?.entries.length
        ? 'history'
        : 'submissions',
  }));
  app.post('/api/atcoder/binding', async (req) => {
    idle();
    const handle = atcoderHandleSchema.parse(z.object({ handle: z.string() }).parse(req.body).handle);
    store.activateAtcoder(handle);
    return {
      activeHandle: store.activeAtcoder(),
      handles: store.atcoderHandles(),
      verified:
        store.all('submissions', atcoderProfile(handle)).length > 0 ||
        !!atcoder.history(handle)?.entries.length,
    };
  });
  app.get('/api/atcoder/sync', async () =>
    store.activeAtcoder() ? store.latestJob(atcoderProfile(store.activeAtcoder())) : null,
  );
  app.post('/api/atcoder/sync', async (req) => {
    if (sync.running || analysis.running || hub.isBusy()) throw new Error('请等待当前同步完成');
    const { mode, resume } = z
      .object({
        mode: z.enum(['full', 'incremental']).default('incremental'),
        resume: z.boolean().default(false),
      })
      .parse(req.body);
    if (!store.activeAtcoder()) throw new Error('请先绑定 AtCoder');
    return atcoder.start(store.activeAtcoder(), mode, resume);
  });
  app.get<{ Params: { id: string } }>('/api/atcoder/contests/:id/analysis', async (req) =>
    atcoder.report(req.params.id),
  );
  app.post<{ Params: { id: string } }>('/api/atcoder/contests/:id/analysis/refresh', async (req) => {
    if (sync.running || analysis.running || hub.isBusy()) throw new Error('请等待当前同步或分析完成');
    return atcoder.refresh(req.params.id);
  });
  app.put<{ Params: { id: string } }>('/api/atcoder/contests/:id/review', async (req) => {
    const review = contestReviewSchema.parse(req.body);
    if (!store.activeAtcoder()) throw new Error('请先绑定 AtCoder');
    store.externalPut(atcoderNamespace(store.activeAtcoder()), 'review:' + req.params.id, review);
    return review;
  });
  app.get('/api/review/batch', async () => hub.latestJob());
  app.post('/api/review/batch', async () => hub.startBatch());
  app.post('/api/review/batch/stop', async () => {
    hub.stop();
    return hub.latestJob();
  });
  app.get('/api/luogu/binding', async () => ({
    activeUid: store.activeLuogu(),
    uids: store.luoguUsers(),
    user: store.activeLuogu() ? luogu.user(store.activeLuogu()) : null,
    job: store.activeLuogu() ? store.latestJob(luoguProfile(store.activeLuogu())) : null,
  }));
  app.post('/api/luogu/binding', async (req) => {
    idle();
    const uid = luoguUidSchema.parse(z.object({ uid: z.string() }).parse(req.body).uid);
    const user = await luogu.bind(uid);
    return {
      activeUid: store.activeLuogu(),
      uids: store.luoguUsers(),
      user,
      job: store.latestJob(luoguProfile(uid)),
    };
  });
  app.get('/api/luogu/sync', async () =>
    store.activeLuogu() ? store.latestJob(luoguProfile(store.activeLuogu())) : null,
  );
  app.post('/api/luogu/sync', async (req) => {
    idle();
    const { mode, resume } = z
      .object({
        mode: z.enum(['full', 'incremental']).default('incremental'),
        resume: z.boolean().default(false),
      })
      .parse(req.body);
    if (!store.activeLuogu()) throw new Error('请先绑定洛谷 UID');
    return luogu.start(store.activeLuogu(), mode, resume);
  });
  app.get('/api/insights', async () => buildInsights(store));
  app.get<{ Params: { slug: string } }>('/api/xcpc/contests/:slug/analysis', async (req) =>
    hub.getReport(req.params.slug),
  );
  app.post<{ Params: { slug: string } }>('/api/xcpc/contests/:slug/analysis/refresh', async (req) =>
    hub.startReport(req.params.slug),
  );
  app.put<{ Params: { slug: string } }>('/api/xcpc/contests/:slug/review', async (req) =>
    hub.saveReview(req.params.slug, contestReviewSchema.parse(req.body)),
  );
  app.post('/api/settings/handle', async (req) => {
    idle();
    const { handle } = z
      .object({
        handle: z
          .string()
          .trim()
          .min(1)
          .max(64)
          .regex(/^[a-zA-Z0-9_.-]+$/),
      })
      .parse(req.body);
    const known = store.handles().find((h) => h.toLowerCase() === handle.toLowerCase());
    if (known) store.activate(known);
    else {
      const users = await cf.call<{ handle: string }[]>('user.info', { handles: handle });
      if (!users[0]?.handle) throw new Error('无法确认该 Codeforces 用户');
      idle();
      store.activate(users[0].handle);
    }
    return { activeHandle: store.active(), handles: store.handles() };
  });
  app.get('/api/sync', async () => store.latestJob(store.active()));
  app.get('/api/training/day', async () => store.combinedTrainingDay());
  const battle = () =>
    new BattleService(store, undefined, {
      themeMapper: (theme) => mapTheme(store, aiReviewer, theme),
      summarizer: (session) => generateBattleSummary(store, aiReviewer, session),
    });
  app.get('/api/training/battle', async () => battle().state());
  app.get('/api/training/battle/records', async () => battle().records());
  app.get<{ Params: { '*': string } }>('/api/training/battle/*', async (req) =>
    battle().route(req.params['*'] ?? '', 'GET', undefined, training, cf, () => true),
  );
  app.post('/api/training/battle', async (req) => battle().start(req.body));
  app.post<{ Params: { '*': string } }>('/api/training/battle/*', async (req) =>
    battle().route(
      req.params['*'] ?? '',
      'POST',
      req.body,
      training,
      cf,
      () => !!sync.running || !!analysis.running || hub.isBusy(),
    ),
  );
  app.get('/api/training/weekly', async () => store.weeklyProgress());
  app.get('/api/training/pace', async () => ({ bands: store.pace() }));
  app.get('/api/training/upcoming', async () => ({ days: store.upcomingReviews() }));
  app.get('/api/training/forecast', async () => store.forecast());
  app.get('/api/training/upsolve', async () => store.upsolveItems());
  app.post('/api/training/upsolve', async (req) => store.addUpsolve(req.body));
  app.post('/api/training/upsolve/contest', async (req) => {
    const { source, contestId } = z
      .object({ source: z.enum(['cf', 'atcoder']), contestId: z.string().min(1) })
      .parse(req.body);
    return store.addContestUpsolve(source, contestId);
  });
  app.delete<{ Params: { source: 'cf' | 'atcoder'; key: string } }>(
    '/api/training/upsolve/:source/:key',
    async (req) => {
      const source = z.enum(['cf', 'atcoder']).parse(req.params.source);
      store.removeUpsolve(source, req.params.key);
      return { ok: true };
    },
  );
  app.get('/api/training/reason-trend', async (req) =>
    store.reasonTrend(
      z.object({ source: z.enum(['all', 'cf', 'atcoder']).default('all') }).parse(req.query).source,
    ),
  );
  app.get('/api/training/health', async () => store.dataHealth());
  app.post('/api/training/backup-exported', async () => {
    store.markBackupExported();
    return { ok: true };
  });
  app.get('/api/training/simulations/contests', async () => store.simulationContests());
  app.get('/api/training/simulations', async () => store.simulations());
  app.post('/api/training/simulations', async (req) =>
    store.startSimulation(z.object({ contestId: z.number().int().positive() }).parse(req.body).contestId),
  );
  app.post<{ Params: { id: string } }>('/api/training/simulations/:id', async (req) => {
    const data = z
      .object({
        action: z.enum(['finish', 'record']),
        problemKey: z.string().optional(),
        verdict: z.enum(['OK', 'FAILED']).optional(),
      })
      .parse(req.body);
    return store.updateSimulation(req.params.id, data.action, data);
  });
  app.post('/api/training/recent', async (req) => {
    const h = store.active();
    const { force } = z.object({ force: z.boolean().default(false) }).parse(req.body ?? {});
    if (!h) {
      if (store.activeAtcoder()) {
        const p = atcoderProfile(store.activeAtcoder()),
          last = store.latestJob(p);
        if (
          !atcoder.running &&
          !sync.running &&
          !analysis.running &&
          !hub.isBusy() &&
          (force || !last?.finishedAt || Date.now() - Date.parse(last.finishedAt) > 300000)
        )
          atcoder.start(store.activeAtcoder(), 'incremental');
        return {
          checkedAt:
            store.get<{ recentCheckedAt: string }>('training_meta', p, 'recent')?.recentCheckedAt ?? null,
          error: null,
        };
      }
      return { checkedAt: null, error: '尚未绑定 Codeforces' };
    }
    if (sync.running)
      return {
        checkedAt:
          store.get<{ recentCheckedAt: string | null }>('training_meta', h, 'recent')?.recentCheckedAt ??
          null,
        error: '完整同步正在进行',
      };
    const result = await training.recent(h, force);
    if (store.activeAtcoder() && !atcoder.running && !analysis.running && !hub.isBusy()) {
      const last = store.latestJob(atcoderProfile(store.activeAtcoder()));
      if (force || !last?.finishedAt || Date.now() - Date.parse(last.finishedAt) > 300000)
        atcoder.start(store.activeAtcoder(), 'incremental');
    }
    return result;
  });
  app.post('/api/sync', async (req) => {
    if (analysis.running || hub.isBusy() || atcoder.running) throw new Error('请等待比赛分析完成');
    const { mode, resume } = z
      .object({
        mode: z.enum(['full', 'incremental']).default('incremental'),
        resume: z.boolean().default(false),
      })
      .parse(req.body);
    return sync.start(profile(), mode, resume);
  });
  app.get('/api/problems', async (req) => {
    const q = z
      .object({
        q: z.string().optional(),
        source: z.enum(['all', 'cf', 'atcoder']).default('all'),
        tag: z.string().optional(),
        reason: z.string().optional(),
        status: z.enum(['pending', 'reviewing', 'mastered']).optional(),
        solved: z.enum(['yes', 'no']).optional(),
        ignored: z.enum(['yes', 'no']).default('no'),
        min: z.coerce.number().optional(),
        max: z.coerce.number().optional(),
        contestId: z.coerce.number().optional(),
        due: z.enum(['yes']).optional(),
        page: z.coerce.number().int().min(1).default(1),
        size: z.coerce.number().int().min(1).max(100).default(30),
      })
      .parse(req.query);
    let rows = store.combinedProblems();
    rows = rows.filter(
      (p) =>
        (q.ignored === 'yes' ? p.review.ignored : !p.review.ignored) &&
        (q.source === 'all' || (p.source ?? 'cf') === q.source) &&
        (!q.q || `${p.name} ${p.contestId ?? ''}${p.index}`.toLowerCase().includes(q.q.toLowerCase())) &&
        (!q.tag || (p.source === 'atcoder' ? p.review.categories : p.tags).includes(q.tag)) &&
        (!q.reason || p.review.reasons.includes(q.reason)) &&
        (!q.status || p.review.status === q.status) &&
        (!q.solved || p.solved === (q.solved === 'yes')) &&
        (q.min === undefined || (p.rating !== null && p.rating >= q.min)) &&
        (q.max === undefined || (p.rating !== null && p.rating <= q.max)) &&
        (!q.contestId || p.contestId === q.contestId) &&
        (!q.due ||
          (p.review.status === 'reviewing' &&
            !!p.review.nextReview &&
            localDay(new Date(p.review.nextReview)) <= localDay(new Date()))),
    );
    rows.sort(
      (a, b) =>
        (a.review.nextReview || '9999').localeCompare(b.review.nextReview || '9999') ||
        b.failures - a.failures ||
        a.key.localeCompare(b.key),
    );
    return { items: rows.slice((q.page - 1) * q.size, q.page * q.size), total: rows.length, page: q.page };
  });
  app.get('/api/tags', async () => {
    const rows = store.combinedProblems();
    return {
      tags: [...new Set(rows.flatMap((p) => (p.source === 'atcoder' ? p.review.categories : p.tags)))].sort(),
      reasons: [...new Set(rows.flatMap((p) => p.review.reasons))].sort(),
    };
  });
  app.post('/api/problems', async (req) => {
    const input = z
      .object({
        contestId: z.number().int().positive(),
        index: z
          .string()
          .trim()
          .regex(/^[A-Za-z][0-9]*$/)
          .transform((s) => s.toUpperCase()),
        name: z.string().trim().min(1).max(1000),
        tags: z.array(z.string().max(100)).max(100).default([]),
        rating: z.number().int().nonnegative().nullable().default(null),
      })
      .parse(req.body);
    return { key: store.manualProblem(profile(), input) };
  });
  app.get<{ Params: { key: string } }>('/api/problems/:key', async (req, reply) => {
    const data = store.detail(store.profileForKey(req.params.key), req.params.key);
    return data || reply.code(404).send({ error: '题目不存在' });
  });
  app.put<{ Params: { key: string } }>('/api/problems/:key/review', async (req) => {
    const body = z
      .object({ review: reviewSchema, action: z.enum(['save', 'complete', 'restart']).default('save') })
      .parse(req.body);
    return store.updateReview(store.profileForKey(req.params.key), req.params.key, body.review, body.action);
  });
  app.post<{ Params: { key: string } }>('/api/problems/:key/attempts', async (req) =>
    store.attempt(store.profileForKey(req.params.key), req.params.key, attemptSchema.parse(req.body)),
  );
  app.post<{ Params: { key: string } }>('/api/problems/:key/fetch-submission-code', async (req) => {
    const { submissionId } = z.object({ submissionId: z.number().int().positive() }).parse(req.body);
    const profile = store.profileForKey(req.params.key);
    const detail = store.detail(profile, req.params.key);
    if (!detail) throw new Error('题目不存在');
    const submission = detail.submissions.find((s) => s.id === submissionId);
    if (!submission) throw new Error('该提交不属于此题目');
    if (submission.source === 'acm') throw new Error('AcM 本地判题的提交没有可抓取的平台源码');
    const code = await fetchSubmissionCode(
      options.pageFetch ?? (fetch as unknown as PageFetchLike),
      submission,
    );
    return {
      code,
      language: mapProgrammingLanguage(submission.programmingLanguage),
      submissionId,
    };
  });
  app.get<{ Params: { key: string } }>('/api/problems/:key/ai-reviews', async (req) =>
    store.externalAllPrefix(aiReviewNamespace(store.profileForKey(req.params.key)), req.params.key + ':'),
  );
  app.post<{ Params: { key: string } }>('/api/problems/:key/ai-reviews', async (req) => {
    return agent.task('review', { ...aiReviewInputSchema.parse(req.body), problemKey: req.params.key });
  });
  app.delete<{ Params: { key: string; id: string } }>('/api/problems/:key/ai-reviews/:id', async (req) => {
    store.externalDelete(
      aiReviewNamespace(store.profileForKey(req.params.key)),
      req.params.key + ':' + req.params.id,
    );
    return { ok: true };
  });
  app.get('/api/contests', async () => store.contests(store.active()));
  app.get<{ Params: { id: string } }>('/api/contests/:id/analysis', async (req) =>
    analysis.get(profile(), z.coerce.number().int().positive().parse(req.params.id)),
  );
  app.post<{ Params: { id: string } }>('/api/contests/:id/analysis/refresh', async (req) => {
    if (sync.running || hub.isBusy() || atcoder.running) throw new Error('请等待当前同步完成');
    return analysis.start(profile(), z.coerce.number().int().positive().parse(req.params.id));
  });
  app.put<{ Params: { id: string } }>('/api/contests/:id/review', async (req) => {
    const id = z.coerce.number().int().positive().parse(req.params.id),
      h = profile();
    const row = store.contests(h).find((c) => c.id === id);
    if (!row) throw new Error('比赛不存在');
    if (!store.get('contests', h, String(id))) store.put('contests', h, String(id), { id, name: row.name });
    const review = contestReviewSchema.parse(req.body);
    store.put('contest_reviews', h, String(id), review);
    return review;
  });
  app.get('/api/statistics', async (req) =>
    store.combinedStatistics(
      z.object({ source: z.enum(['all', 'cf', 'atcoder', 'luogu']).default('all') }).parse(req.query).source,
    ),
  );
  app.get('/api/statistics/monthly', async (req) => monthlyReport(store, req.query));
  app.get('/api/backup', async (_req, reply) => {
    idle();
    return reply
      .header('Content-Disposition', `attachment; filename="contest-review-${Date.now()}.json"`)
      .header('Cache-Control', 'no-store')
      .send(store.backup());
  });
  app.post('/api/backup/restore', async (req) => {
    idle();
    const result = store.restore(req.body);
    analysis.reset();
    hub.reset();
    return result;
  });
  const dist = resolve('dist');
  if (existsSync(dist)) {
    await app.register(staticPlugin, { root: dist });
    app.setNotFoundHandler(async (req, reply) =>
      req.url.startsWith('/api/')
        ? reply.code(404).send({ error: '接口不存在' })
        : reply.sendFile('index.html'),
    );
  }
  return { app, sync, analysis, hub, atcoder };
}
