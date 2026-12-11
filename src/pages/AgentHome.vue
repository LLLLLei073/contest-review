<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Send, Square } from 'lucide-vue-next';
import { api, settings } from '../api';
import { useAgentChat } from '../agent/useAgentChat';
import { registerToolRunner } from '../agent/commands';
import AgentCard from '../cards/AgentCard.vue';
import Markdown from '../components/Markdown.vue';
import ProposalCard from '../components/agent/ProposalCard.vue';
import MemoryPanel from '../components/agent/MemoryPanel.vue';
import GuidedReview from '../components/review/GuidedReview.vue';
import Dashboard from './Dashboard.vue';
import { MARK_STROKE, MARK_VIEWBOX, aiMark } from '../brand/marks';
import { knowledgeCards } from '../../shared/knowledge';
import type { AgentContext } from '../../shared/agent-domain';

type HomeMode = 'auto' | 'agent' | 'classic';
const MODE_KEY = 'contest-review:home-mode';
const route = useRoute();
const router = useRouter();

function readMode(): HomeMode {
  try {
    const value = localStorage.getItem(MODE_KEY);
    return value === 'agent' || value === 'classic' ? value : 'auto';
  } catch {
    return 'auto';
  }
}
const mode = ref<HomeMode>(readMode());
const status = ref<{ configured: boolean; hasOwner: boolean; mode: 'agent' | 'classic' } | null>(null);
const statusError = ref('');
const statusLoading = ref(false);

function context(): AgentContext {
  // 上下文由链接带入：题目 / 技能卡 / 比赛 / 月报。
  if (typeof route.query.problemKey === 'string')
    return { kind: 'problem', problemKey: route.query.problemKey };
  if (typeof route.query.skill === 'string' && knowledgeCards.some((c) => c.id === route.query.skill))
    return { kind: 'skill', skillId: route.query.skill };
  if (
    typeof route.query.contestId === 'string' &&
    ['cf', 'atcoder', 'xcpc'].includes(String(route.query.source))
  )
    return {
      kind: 'contest',
      contestId: route.query.contestId,
      source: route.query.source as 'cf' | 'atcoder' | 'xcpc',
    };
  if (typeof route.query.month === 'string')
    return {
      kind: 'monthly',
      month: route.query.month,
      source: (route.query.source ?? 'all') as 'all' | 'cf' | 'atcoder',
    };
  return { kind: 'general' };
}
const chat = useAgentChat({ context });
const {
  memories,
  preferences,
  current,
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
  load,
  runTool,
  send,
  stop,
  retry,
  decide,
  savePreferences,
  saveMemory,
  removeMemory,
} = chat;

/** 引导复盘：只有带题目 / 比赛上下文时才有意义。 */
const guided = ref(false);
const guidanceBusy = ref(false);
const guidedContext = computed(
  () => current.value && ['problem', 'contest'].includes(current.value.context.kind),
);
/** 续接链接带的是复盘会话 id，不是当前聊天会话；两者都要能带出流程。 */
const guidedSessionId = computed(() => {
  const id = route.query.sessionId;
  return typeof id === 'string' && id ? id : current.value?.id;
});
function toggleGuided() {
  guided.value = !guided.value;
  // 状态写进地址：刷新与分享都留在引导复盘里。
  void router.replace({
    query: { ...route.query, guided: guided.value ? '1' : undefined },
  });
}

/** 首屏只提示缺少什么，不堆叠整块告警条。 */
const homeHint = computed(() => {
  if (!status.value) return '';
  const missing: string[] = [];
  if (!status.value.hasOwner) missing.push('还没有绑定学习账号');
  if (!status.value.configured) missing.push('还没有配置 AI 接口');
  return missing.join(' · ');
});
/** 未绑定账号是状态而非故障：与弱提示重复，不再单列红条。 */
const blockingError = computed(() =>
  error.value && !error.value.includes('请先绑定学习账号') ? error.value : '',
);

/** 首页示例话术：只填充输入框，不跳转、不自动发送。 */
const suggestions = ['这周该练什么', '把到期的题排出来', '看看这个月的变化', '备份一份'];
const composer = ref<HTMLTextAreaElement | null>(null);
function useSuggestion(text: string) {
  input.value = text;
  void nextTick(() => composer.value?.focus());
}

/** 旧首页的子视图（计划、迁移等）继续由经典界面承载，深链接不失效。 */
const legacyView = computed(() => {
  const view = typeof route.query.view === 'string' ? route.query.view : '';
  return ['plan', 'transfers', 'training', 'path', 'program'].includes(view) ? view : '';
});
/** 深链接进入复盘会话时一律走对话界面：复盘是智能体能力，不受经典模式限制。 */
const resumeDeepLink = computed(() => typeof route.query.sessionId === 'string');
/** 探测中不闪经典首页：状态未知时先显示占位。 */
const resolved = computed<'chat' | 'classic' | 'loading'>(() => {
  if (resumeDeepLink.value) return 'chat';
  if (mode.value === 'classic') return 'classic';
  if (mode.value === 'agent') return 'chat';
  if (!status.value) return 'loading';
  return status.value.mode === 'agent' ? 'chat' : 'classic';
});
const showClassic = computed(() => resolved.value === 'classic' || !!legacyView.value);
const reason = computed(() => {
  if (mode.value === 'classic') return '你已切换到经典模式。';
  if (!status.value) return '正在检测智能体状态…';
  if (!status.value.hasOwner) return '还没有绑定学习账号，智能体暂时无法读取你的学习数据。';
  if (!status.value.configured) return '还没有配置 AI 接口，智能体暂时无法工作。';
  return '';
});

async function detectStatus() {
  statusLoading.value = true;
  statusError.value = '';
  try {
    status.value = await api('/agent/status');
  } catch (e) {
    statusError.value = (e as Error).message;
  } finally {
    statusLoading.value = false;
  }
}
function setMode(next: HomeMode) {
  mode.value = next;
  try {
    if (next === 'auto') localStorage.removeItem(MODE_KEY);
    else localStorage.setItem(MODE_KEY, next);
  } catch {
    /* 隐私模式下不可写：仅影响本次会话 */
  }
}
async function refreshBriefing() {
  await runTool('home_briefing');
}
onMounted(async () => {
  // ⌘K 命令与卡片 CTA 共用同一个工具通道：产物回到对话流里。
  registerToolRunner((name, input) => chat.runTool(name, input));
  await detectStatus();
  if (resolved.value === 'chat') {
    await load();
    await refreshBriefing();
  }
  // 其他页面触发的工具：在这里执行，产物直接进对话流。
  const tool = route.query.tool;
  if (typeof tool === 'string' && tool) {
    await runTool(tool);
    void router.replace({ query: { ...route.query, tool: undefined } });
  }
  // 其他页面的「问星澪」链接带预填文本，不自动发送。
  if (typeof route.query.ask === 'string' && route.query.ask.trim())
    input.value = route.query.ask.slice(0, 2000);
});
watch(
  () => [route.query.sessionId, route.query.guided] as const,
  ([sessionId, flag]) => {
    // 续接链接（?sessionId=…&workflowId=…）或显式 ?guided=1 直接进入引导复盘。
    if (typeof sessionId === 'string' || flag === '1') guided.value = true;
  },
  { immediate: true },
);
// 记忆与偏好的入口在 ⌘K（页面入口），首页不再常驻一个按钮。
watch(
  () => route.query.memory,
  (value) => {
    if (value === '1') panel.value = true;
  },
  { immediate: true },
);
watch(
  () => settings.value.activeHandle + '|' + settings.value.activeAtcoder,
  () => {
    void detectStatus();
  },
);
watch(mode, async () => {
  if (resolved.value === 'chat') {
    await load();
    await refreshBriefing();
  }
});
onBeforeUnmount(() => {
  registerToolRunner(null);
  chat.stopRun();
});
</script>
<template>
  <div v-if="showClassic" class="agent-degrade">
    <p>
      {{ legacyView ? '当前是经典界面的子视图（计划、迁移等）。' : reason }}
      <template v-if="statusError">状态检测失败：{{ statusError }}</template>
    </p>
    <div class="button-row">
      <RouterLink class="button primary" to="/settings?view=ai">配置 AI 接口</RouterLink>
      <button class="button" :disabled="statusLoading" @click="detectStatus">重新检测</button>
      <button v-if="legacyView" class="button" @click="setMode('agent')">回到对话</button>
    </div>
  </div>

  <Dashboard v-if="showClassic" />

  <p v-else-if="resolved === 'loading'" role="status">正在检测智能体状态…</p>

  <div v-else class="astra-layout">
    <section class="astra-dialog" aria-label="星澪对话">
      <div v-if="blockingError" class="alert error" role="alert">
        {{ blockingError }}
        <button v-if="messages.length && !busy" class="button small" @click="retry">重试上条消息</button>
      </div>

      <div class="astra-log" tabindex="0" aria-label="对话消息">
        <header class="home-lead">
          <p v-if="homeHint" class="home-hint">
            {{ homeHint }}。<RouterLink to="/settings">去设置</RouterLink>
          </p>
          <h1>想从哪里继续？</h1>
          <div class="home-suggestions">
            <span
              v-for="(phrase, index) in suggestions"
              :key="phrase"
              role="button"
              tabindex="0"
              class="home-suggestion"
              :data-testid="`home-suggestion-${index + 1}`"
              @click="useSuggestion(phrase)"
              @keydown.enter.prevent="useSuggestion(phrase)"
              @keydown.space.prevent="useSuggestion(phrase)"
            >
              {{ phrase }}
            </span>
          </div>
          <button
            v-if="guidedContext && current"
            class="agent-guided-toggle"
            type="button"
            :disabled="busy || guidanceBusy"
            @click="toggleGuided"
          >
            {{ guided ? '返回直接对话' : '切换到引导复盘' }}
          </button>
        </header>
        <GuidedReview
          v-if="guided"
          :context="current?.context ?? context()"
          :session-id="guidedSessionId"
          @skip="guided = false"
          @busy="guidanceBusy = $event"
          @updated="load"
        />
        <p v-if="loading" class="astra-working" role="status">正在连接学习终端…</p>
        <template v-for="item in timeline" :key="item.record.id">
          <article v-if="item.kind === 'message'" class="astra-message" :class="item.record.role">
            <template v-if="item.record.role === 'assistant'">
              <p class="agent-state">
                <svg
                  class="agent-mark"
                  :viewBox="MARK_VIEWBOX"
                  fill="none"
                  :stroke-width="MARK_STROKE"
                  stroke="currentColor"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path v-for="(d, index) in aiMark" :key="index" :d="d" />
                </svg>
                <span>星澪 思考完成</span>
                <span class="agent-origin">内容由 AI 生成</span>
              </p>
            </template>
            <Markdown :text="item.record.content" />
            <details v-if="item.record.citations.length">
              <summary>本轮检索依据</summary>
              <div v-for="c in item.record.citations" :key="c.id">
                <RouterLink v-if="c.url.startsWith('/')" :to="c.url">{{ c.title }}</RouterLink>
                <a v-else :href="c.url" target="_blank" rel="noopener noreferrer">{{ c.title }}</a>
                <p class="subtle small">{{ c.excerpt }}</p>
              </div>
            </details>
          </article>
          <AgentCard v-else :artifact="item.record" @refresh="refreshBriefing" />
        </template>
        <article v-if="draft" class="astra-message assistant">
          <p class="agent-state">
            <svg
              class="agent-mark"
              :viewBox="MARK_VIEWBOX"
              fill="none"
              :stroke-width="MARK_STROKE"
              stroke="currentColor"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path v-for="(d, index) in aiMark" :key="index" :d="d" />
            </svg>
            <span>星澪 思考完成</span>
            <span class="agent-origin">内容由 AI 生成</span>
          </p>
          <Markdown :text="draft" />
        </article>
        <div v-if="busy" class="astra-working" role="status">
          {{ activity.at(-1)?.type === 'tool-start' ? '正在' + activity.at(-1)?.name + '…' : '正在整理回答…' }}
        </div>
      </div>
      <details v-if="activity.some((a) => a.type === 'tool-end')" class="astra-task-log">
        <summary>本轮执行摘要</summary>
        <p v-for="(a, i) in activity.filter((a) => a.type === 'tool-end')" :key="i">
          {{ a.name }} · {{ a.text }}
        </p>
      </details>
      <ProposalCard v-for="p in proposals" :key="p.id" :proposal="p" :busy="busy" @decide="decide" />
      <form class="astra-composer" @submit.prevent="send">
        <label class="sr-only" for="astra-home-input">发送给星澪的消息</label>
        <textarea
          id="astra-home-input"
          ref="composer"
          v-model="input"
          rows="3"
          maxlength="10000"
          placeholder="说说你卡住的地方，或今天想达成的目标…"
          @keydown.ctrl.enter.prevent="send"
          @keydown.meta.enter.prevent="send"
        ></textarea>
        <div>
          <span class="subtle small">Ctrl / ⌘ + Enter 发送 · 解题帮助会计入提示记录</span>
          <button v-if="busy" type="button" class="button" @click="stop">
            <Square :size="14" /> 停止生成
          </button>
          <button v-else type="submit" class="cta-send" :disabled="!input.trim()">
            <Send :size="15" /> 发送
          </button>
        </div>
      </form>
    </section>

    <MemoryPanel
      v-model="panel"
      v-model:memories="memories"
      v-model:preferences="preferences"
      :busy="memoryBusy || busy"
      @save="saveMemory"
      @remove="removeMemory"
      @settings="savePreferences"
    />
  </div>
</template>
<style scoped>
.home-lead {
  padding: var(--space-5) var(--space-4) 0;
}
.home-hint {
  margin: 0 0 var(--space-3);
  color: var(--muted);
  font-size: var(--text-sm);
}
.home-lead h1 {
  margin: 0 0 var(--space-4);
  font-size: clamp(22px, 2.6vw, 28px);
  font-weight: 600;
  letter-spacing: -0.01em;
}
.home-suggestions {
  display: grid;
  gap: var(--space-2);
  max-width: 46ch;
}
.home-suggestion {
  color: var(--muted);
  font-size: var(--text-base);
  line-height: 1.6;
  cursor: pointer;
  transition: color var(--motion-fast) var(--motion-out);
}
.home-suggestion:hover,
.home-suggestion:focus-visible {
  color: var(--highlight);
}
.agent-state {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0 0 var(--space-3);
  color: var(--ink);
  font-size: var(--text-sm);
}
.agent-mark {
  width: var(--space-3);
  height: var(--space-3);
  flex: 0 0 var(--space-3);
  color: var(--highlight);
  animation: agent-breathe var(--motion-fast) var(--motion-out);
}
.agent-origin {
  margin-left: auto;
  color: var(--muted);
  font-size: var(--text-xs);
}
@keyframes agent-breathe {
  from {
    transform: scale(0.96);
  }
  to {
    transform: scale(1);
  }
}
.agent-memory-drawer {
  padding: 0 var(--space-4);
}
.agent-guided-toggle {
  display: block;
  margin-top: var(--space-3);
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--highlight);
  font-size: var(--text-sm);
  cursor: pointer;
}
@media (prefers-reduced-motion: reduce) {
  .home-suggestion {
    transition: none;
  }
  .agent-mark {
    animation: none;
  }
}
</style>
