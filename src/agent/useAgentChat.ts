import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { api, dataRevision, notify } from '../api';
import { streamAgent } from '../agent';
import { useConfirm } from '../composables/useConfirm';
import type { AgentContext, AgentEvent, AgentRecord } from '../../shared/agent-domain';
import type { TrainingContinuation } from '../../shared/training-continuation';

type Session = Extract<AgentRecord, { kind: 'session' }>;
type Memory = Extract<AgentRecord, { kind: 'memory' }>;
type Artifact = Extract<AgentRecord, { kind: 'artifact' }>;

/**
 * 会话状态与交互逻辑：/ 与 /companion 共用同一份实现。
 * 卡片（artifact）在这里按时间线并入消息流，模型只负责解释与提议。
 */
export function useAgentChat(options: { context: () => AgentContext }) {
  const { confirmDialog } = useConfirm();
  // useRoute 依赖 setup 期间的注入，必须在组合式函数顶层取用。
  const route = useRoute();
  const sessions = ref<Session[]>([]),
    records = ref<AgentRecord[]>([]),
    memories = ref<Memory[]>([]),
    artifacts = ref<Artifact[]>([]),
    selected = ref('');
  const preferences = ref({ memory: true, proactive: false }),
    input = ref(''),
    error = ref(''),
    loading = ref(true),
    busy = ref(false),
    draft = ref(''),
    activity = ref<AgentEvent[]>([]),
    panel = ref(false);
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
   * 「今日题单」只保留最新的一张：刷新首页会再次产出它，
   * 旧卡片若留着，首屏就会出现两张一模一样的题单。
   * 其余卡片按 id 各留各的：不同查询的知识检索卡不能互相顶掉。
   */
  const latestArtifacts = computed(() => {
    const newestBriefing = artifacts.value
      .filter((artifact) => artifact.artifactKind === 'training-day')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    const others = artifacts.value.filter((artifact) => artifact.artifactKind !== 'training-day');
    return newestBriefing ? [...others, newestBriefing] : others;
  });
  /** 消息与卡片按时间并成一条时间线。 */
  const timeline = computed(() =>
    [
      ...messages.value.map((m) => ({ at: m.createdAt, kind: 'message' as const, record: m })),
      ...latestArtifacts.value.map((a) => ({ at: a.createdAt, kind: 'artifact' as const, record: a })),
    ].sort((a, b) => a.at.localeCompare(b.at)),
  );

  async function loadHistory() {
    if (!selected.value) {
      records.value = [];
      artifacts.value = [];
      return;
    }
    const id = selected.value;
    const [history, cards] = await Promise.all([
      api<AgentRecord[]>('/agent/history?sessionId=' + encodeURIComponent(id)),
      api<Artifact[]>('/agent/artifacts?sessionId=' + encodeURIComponent(id)).catch(() => [] as Artifact[]),
    ]);
    if (id !== selected.value) return;
    records.value = history;
    artifacts.value = cards;
  }
  async function load() {
    const g = ++generation;
    loading.value = true;
    error.value = '';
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
      if (!list.some((s) => s.id === selected.value)) selected.value = list.at(-1)?.id ?? '';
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
          error.value = '续接流程已完成或失效，请返回今日训练刷新。';
          return;
        }
        selected.value = sessionId;
        await loadHistory();
        return;
      }
      const ctx = options.context();
      if (ctx.kind !== 'general' && !list.some((s) => JSON.stringify(s.context) === JSON.stringify(ctx)))
        await create();
      else if (ctx.kind !== 'general')
        selected.value = list.find((s) => JSON.stringify(s.context) === JSON.stringify(ctx))!.id;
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
    try {
      const s = await api<Session>('/agent/sessions', { context: options.context() });
      sessions.value.push(s);
      selected.value = s.id;
      records.value = [];
      artifacts.value = [];
      draft.value = '';
      activity.value = [];
    } catch (e) {
      error.value = (e as Error).message;
    }
  }
  async function choose(id: string) {
    if (busy.value) return;
    selected.value = id;
    draft.value = '';
    activity.value = [];
    error.value = '';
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
    busy.value = true;
    draft.value = '';
    activity.value = [];
    controller = new AbortController();
    const g = generation;
    records.value.push({
      kind: 'message',
      id: crypto.randomUUID(),
      sessionId: selected.value,
      role: 'user',
      content: text,
      citations: [],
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
                if (g === generation && !artifacts.value.some((a) => a.id === artifact.id))
                  artifacts.value = [...artifacts.value, artifact];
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
        memories.value = await api<Memory[]>('/agent/memories').catch(() => memories.value);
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
      await api('/agent/decision', { id, approve });
      dataRevision.value++;
      await loadHistory();
    } catch (e) {
      error.value = (e as Error).message;
      await loadHistory().catch(() => {});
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
  async function removeSession() {
    if (busy.value || !selected.value) return;
    if (!(await confirmDialog('删除此会话及其消息？已保存的学习记录和长期记忆会保留。'))) return;
    try {
      await api('/agent/session', { id: selected.value }, 'DELETE');
      selected.value = '';
      await load();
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
    loading,
    busy,
    draft,
    activity,
    panel,
    memoryBusy,
    messages,
    proposals,
    timeline,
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
    removeSession,
  };
}
