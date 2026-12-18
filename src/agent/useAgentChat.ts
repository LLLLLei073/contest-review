import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { api, dataRevision, notify } from '../api';
import { streamAgent } from '../agent';
import { buildTimeline, segmentsFromEvents, type RunTimeline } from './timeline';
import { useConfirm } from '../composables/useConfirm';
import type { AgentContext, AgentEvent, AgentRecord } from '../../shared/agent-domain';
import type { TrainingContinuation } from '../../shared/training-continuation';

type Session = Extract<AgentRecord, { kind: 'session' }> & {
  /** 派生值：这段对话的消息数与最后活动时间，供历史列表排序。 */
  messageCount?: number;
  lastActivityAt?: string;
};
type Memory = Extract<AgentRecord, { kind: 'memory' }>;
type Artifact = Extract<AgentRecord, { kind: 'artifact' }>;
/** 记住上次打开的会话：刷新后回到同一段对话，而不是最近创建的那段。 */
const SESSION_KEY = 'contest-review:agent-session';

function readStoredSession(): string {
  try {
    return localStorage.getItem(SESSION_KEY) ?? '';
  } catch {
    return '';
  }
}
function storeSession(id: string) {
  try {
    if (id) localStorage.setItem(SESSION_KEY, id);
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    /* 隐私模式下不可写：仅影响本次会话 */
  }
}

/**
 * 会话状态与交互逻辑：/ 与 /companion 共用同一份实现。
 *
 * 对话流里只出现「消息 + 一行工具轨迹」：卡片本体不进对话，
 * 真实数据留在卡片记录与对应页面里（见 shared/agent-tools.ts 的 artifactRoute）。
 */
export function useAgentChat(options: { context: () => AgentContext }) {
  const { confirmDialog } = useConfirm();
  // useRoute 依赖 setup 期间的注入，必须在组合式函数顶层取用。
  const route = useRoute();
  const sessions = ref<Session[]>([]),
    records = ref<AgentRecord[]>([]),
    memories = ref<Memory[]>([]),
    artifacts = ref<Artifact[]>([]),
    /** 本轮事件流：顺序的唯一真相源，工具轨迹与正文都由它切开。 */
    runs = ref<RunTimeline[]>([]),
    /**
     * 本轮收到的卡片 id（生成中有效）。
     *
     * 这些卡片已经以「生成中的轨迹」出现过一次，本轮结束时助手消息的轨迹会接手；
     * 不先藏起来的话，同一批工具会在界面上显示两遍。
     * 按 id 记而不是按时间：不依赖客户端与服务器的时钟是否一致。
     */
    pendingCards = ref<string[]>([]),
    selected = ref('');
  const preferences = ref({ memory: true, proactive: false }),
    input = ref(''),
    /** 没有产出时的失败：顶部红条 + 重试。 */
    error = ref(''),
    /** 有产出时的补充说明：回答下方的一行小字。 */
    note = ref(''),
    loading = ref(true),
    busy = ref(false),
    draft = ref(''),
    activity = ref<AgentEvent[]>([]),
    panel = ref(false),
    historyPanel = ref(false);
  const memoryBusy = ref(false);
  let controller: AbortController | undefined;
  let generation = 0;

  const messages = computed(() =>
    records.value.filter((r): r is Extract<AgentRecord, { kind: 'message' }> => r.kind === 'message'),
  );
  const proposals = computed(() =>
    records.value.filter((r): r is Extract<AgentRecord, { kind: 'proposal' }> => r.kind === 'proposal'),
  );
  const current = computed(() => sessions.value.find((s) => s.id === selected.value));
  /**
   * 消息与工具轨迹按时间并成一条时间线。
   *
   * 工具轨迹的先后由消息自身的 segments 决定（与正文同序）；
   * 只有直调产物与旧会话遗留的卡片会单独成行。
   */
  const built = computed(() => buildTimeline(records.value, runs.value, artifacts.value, pendingCards.value));
  const timeline = computed(() => built.value.items);
  /**
   * 每条消息该渲染的分段序列：正文段与工具轨迹段交错。
   *
   * 助手消息用 segments（新数据）或事件流（旧数据）复原；
   * 用户消息只有正文。
   */
  const segmentsByMessage = computed(() => built.value.segments);

  /**
   * 生成中的工具轨迹：按事件到达顺序，同工具同参数只显示一遍。
   *
   * 与最终落库的 segments 用同一套规则（segmentsFromEvents），
   * 免得「生成中看到的」和「刷新后看到的」不一致。
   */
  const liveTraces = computed(() => segmentsFromEvents(activity.value).filter((s) => s.kind === 'tool'));

  async function loadHistory() {
    if (!selected.value) {
      records.value = [];
      artifacts.value = [];
      runs.value = [];
      return;
    }
    const id = selected.value;
    const [history, cards, stream] = await Promise.all([
      api<AgentRecord[]>('/agent/history?sessionId=' + encodeURIComponent(id)),
      api<Artifact[]>('/agent/artifacts?sessionId=' + encodeURIComponent(id)).catch(() => [] as Artifact[]),
      // 事件流：工具轨迹与正文的真实先后在这里。
      api<RunTimeline[]>('/agent/timeline?sessionId=' + encodeURIComponent(id)).catch(
        () => [] as RunTimeline[],
      ),
    ]);
    if (id !== selected.value) return;
    records.value = history;
    artifacts.value = cards;
    runs.value = stream;
  }
  /** 刷新会话列表：消息数与最后活动时间是派生值，聊天后要跟着更新。 */
  async function loadSessions() {
    sessions.value = await api<Session[]>('/agent/sessions');
  }
  async function load() {
    const g = ++generation;
    loading.value = true;
    error.value = '';
    note.value = '';
    // 换会话/重载时清掉上一轮的暂存卡片，别让它一直藏着新卡片。
    pendingCards.value = [];
    try {
      const [list, memory, prefs] = await Promise.all([
        api<Session[]>('/agent/sessions'),
        api<Memory[]>('/agent/memories'),
        api<{ memory: boolean; proactive: boolean }>('/agent/settings'),
      ]);
      if (g !== generation) return;
      sessions.value = list;
      memories.value = memory;
      preferences.value = prefs;
      // 上次打开的会话优先；失效（已删除 / 换了账号）时回退到最近聊过的那段。
      const stored = readStoredSession();
      const restored = list.find((s) => s.id === stored);
      if (restored) selected.value = restored.id;
      else if (!list.some((s) => s.id === selected.value))
        selected.value =
          [...list]
            .sort((a, b) => (b.lastActivityAt ?? b.createdAt).localeCompare(a.lastActivityAt ?? a.createdAt))
            .at(0)?.id ?? '';
      storeSession(selected.value);
      // 续接链接（?sessionId=…&workflowId=…）优先恢复既有引导流程。
      if (typeof route.query.sessionId === 'string') {
        const rows = await api<TrainingContinuation[]>('/training/continuations');
        if (g !== generation) return;
        const sessionId = route.query.sessionId;
        const valid =
          rows.some(
            (r) =>
              r.kind === 'workflow' &&
              r.id === route.query.workflowId &&
              new URL(r.href, 'https://local.invalid').searchParams.get('sessionId') === sessionId,
          ) && list.some((s) => s.id === sessionId);
        if (!valid) {
          selected.value = '';
          storeSession('');
          error.value = '续接流程已完成或失效，请返回今日训练刷新。';
          return;
        }
        selected.value = sessionId;
        storeSession(sessionId);
        await loadHistory();
        return;
      }
      const ctx = options.context();
      if (ctx.kind !== 'general' && !list.some((s) => JSON.stringify(s.context) === JSON.stringify(ctx)))
        await create();
      else if (ctx.kind !== 'general')
        selected.value = list.find((s) => JSON.stringify(s.context) === JSON.stringify(ctx))!.id;
      storeSession(selected.value);
      await loadHistory();
    } catch (e) {
      if (g === generation) error.value = (e as Error).message;
    } finally {
      if (g === generation) loading.value = false;
    }
  }
  async function create() {
    if (busy.value) return;
    error.value = '';
    note.value = '';
    try {
      const s = await api<Session>('/agent/sessions', { context: options.context() });
      sessions.value.push(s);
      selected.value = s.id;
      storeSession(s.id);
      records.value = [];
      artifacts.value = [];
      runs.value = [];
      draft.value = '';
      activity.value = [];
    } catch (e) {
      error.value = (e as Error).message;
    }
  }
  async function choose(id: string) {
    if (busy.value) return;
    selected.value = id;
    storeSession(id);
    draft.value = '';
    activity.value = [];
    error.value = '';
    note.value = '';
    try {
      await loadHistory();
    } catch (e) {
      error.value = (e as Error).message;
    }
  }
  /** 直调只读工具：不经过模型，直接拿一张卡片。 */
  async function runTool(name: string, input: unknown = {}) {
    error.value = '';
    try {
      const artifact = await api<Artifact>('/agent/tool', {
        name,
        input,
        sessionId: selected.value || undefined,
      });
      artifacts.value = [...artifacts.value.filter((a) => a.id !== artifact.id), artifact];
      return artifact;
    } catch (e) {
      error.value = (e as Error).message;
      return null;
    }
  }
  async function send() {
    if (busy.value || !input.value.trim()) return;
    if (!selected.value) await create();
    if (!selected.value) return;
    const text = input.value.trim();
    input.value = '';
    error.value = '';
    note.value = '';
    busy.value = true;
    draft.value = '';
    activity.value = [];
    // 本轮产生的卡片先不进时间线：生成中它们已经以「生成中的轨迹」出现过。
    pendingCards.value = [];
    controller = new AbortController();
    const g = generation;
    records.value.push({
      kind: 'message',
      id: crypto.randomUUID(),
      sessionId: selected.value,
      role: 'user',
      content: text,
      citations: [],
      tools: [],
      segments: [],
      limited: false,
      createdAt: new Date().toISOString(),
    });
    try {
      await streamAgent(
        { sessionId: selected.value, requestId: crypto.randomUUID(), message: text },
        (e) => {
          if (g !== generation) return;
          if (e.type === 'text') draft.value += e.text ?? '';
          else if (e.type === 'error') error.value = e.text ?? '生成失败';
          else if (e.type === 'artifact' && e.id) {
            void api<Artifact>('/agent/artifact?id=' + encodeURIComponent(e.id))
              .then((artifact) => {
                if (g === generation && !artifacts.value.some((a) => a.id === artifact.id)) {
                  artifacts.value = [...artifacts.value, artifact];
                  // 本轮收到的卡片：先不单独成行（见 pendingCards）。
                  pendingCards.value = [...pendingCards.value, artifact.id];
                }
              })
              .catch(() => {});
          } else activity.value.push(e);
        },
        controller.signal,
      );
    } catch (e) {
      if (g === generation && !controller.signal.aborted) error.value = (e as Error).message;
    } finally {
      if (g === generation) {
        busy.value = false;
        await loadHistory().catch(() => {});
        draft.value = '';
        // 生成中的临时轨迹交给存档里的轨迹接手，避免同一批工具显示两遍。
        activity.value = [];
        // 本轮结束：卡片交回时间线（被助手消息覆盖的不再单独成行）。
        pendingCards.value = [];
        // 有产出就不弹红条：失败原因降级为回答下方的一行说明。
        const last = records.value.at(-1);
        if (error.value && last?.kind === 'message' && last.role === 'assistant') {
          note.value = error.value;
          error.value = '';
        }
        memories.value = await api<Memory[]>('/agent/memories').catch(() => memories.value);
        await loadSessions().catch(() => {});
        dataRevision.value++;
      }
    }
  }
  async function stop() {
    controller?.abort();
    try {
      await api('/agent/cancel', { sessionId: selected.value });
    } catch (e) {
      error.value = (e as Error).message;
    }
  }
  function retry() {
    const last = messages.value.findLast((m) => m.role === 'user');
    if (last) {
      input.value = last.content;
      void send();
    }
  }
  async function decide(id: string, approve: boolean) {
    error.value = '';
    try {
      const record = await api<Extract<AgentRecord, { kind: 'proposal' }>>('/agent/decision', {
        id,
        approve,
      });
      dataRevision.value++;
      await loadHistory();
      return record;
    } catch (e) {
      error.value = (e as Error).message;
      await loadHistory().catch(() => {});
      return null;
    }
  }
  async function savePreferences() {
    try {
      await api('/agent/settings', preferences.value, 'PUT');
      notify('智能体偏好已保存');
    } catch (e) {
      error.value = (e as Error).message;
    }
  }
  async function saveMemory(memory: Memory) {
    memoryBusy.value = true;
    error.value = '';
    try {
      await api('/agent/memory', { id: memory.id, content: memory.content }, 'PUT');
      notify('星澪记忆已保存');
    } catch (e) {
      error.value = (e as Error).message;
    } finally {
      memoryBusy.value = false;
    }
  }
  async function removeMemory(id: string) {
    error.value = '';
    try {
      await api('/agent/memory', { id }, 'DELETE');
      memories.value = memories.value.filter((m) => m.id !== id);
    } catch (e) {
      error.value = (e as Error).message;
    }
  }
  /** 重命名会话：历史列表里一眼认出这段对话。 */
  async function renameSession(id: string, title: string) {
    error.value = '';
    try {
      const updated = await api<Session>('/agent/session', { id, title }, 'PUT');
      sessions.value = sessions.value.map((s) => (s.id === id ? { ...s, ...updated } : s));
      notify('会话已重命名');
    } catch (e) {
      error.value = (e as Error).message;
    }
  }
  async function removeSession(id = selected.value) {
    if (busy.value || !id) return;
    if (!(await confirmDialog('删除此会话及其消息？已保存的学习记录和长期记忆会保留。'))) return;
    try {
      await api('/agent/session', { id }, 'DELETE');
      sessions.value = sessions.value.filter((s) => s.id !== id);
      if (selected.value === id) {
        // 删掉当前会话后回到最近聊过的那段，而不是列表里的最后一个。
        const next = [...sessions.value].sort((a, b) =>
          (b.lastActivityAt ?? b.createdAt).localeCompare(a.lastActivityAt ?? a.createdAt),
        )[0];
        selected.value = next?.id ?? '';
        storeSession(selected.value);
        await loadHistory().catch(() => {});
      }
    } catch (e) {
      error.value = (e as Error).message;
    }
  }
  function stopRun() {
    controller?.abort();
  }
  watch(
    () => selected.value,
    () => {
      activity.value = [];
    },
  );
  return {
    sessions,
    records,
    memories,
    artifacts,
    selected,
    preferences,
    input,
    error,
    note,
    loading,
    busy,
    draft,
    activity,
    panel,
    historyPanel,
    memoryBusy,
    messages,
    proposals,
    timeline,
    segmentsByMessage,
    liveTraces,
    current,
    load,
    loadHistory,
    create,
    choose,
    runTool,
    send,
    stop,
    stopRun,
    retry,
    decide,
    savePreferences,
    saveMemory,
    removeMemory,
    renameSession,
    removeSession,
  };
}
