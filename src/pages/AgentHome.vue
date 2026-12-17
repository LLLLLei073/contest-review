<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Send, Square, X } from 'lucide-vue-next';
import { api, dataRevision, settings } from '../api';
import { refreshToLatest, updateAvailable } from '../app-version';
import { useAgentChat } from '../agent/useAgentChat';
import { useStickToBottom } from '../composables/useStickToBottom';
import { registerToolRunner } from '../agent/commands';
import { artifactHref, artifactTraceName, toolHref } from '../agent/toolRoutes';
import Markdown from '../components/Markdown.vue';
import ProposalCard from '../components/agent/ProposalCard.vue';
import MemoryPanel from '../components/agent/MemoryPanel.vue';
import SessionList from '../components/agent/SessionList.vue';
import ToolTrace from '../components/agent/ToolTrace.vue';
import GuidedReview from '../components/review/GuidedReview.vue';
import HomeCalendar from '../components/home/HomeCalendar.vue';
import { MARK_STROKE, MARK_VIEWBOX, aiMark } from '../brand/marks';
import { knowledgeCards } from '../../shared/knowledge';
import { monthGridRange, type HomeCalendarPayload } from '../../shared/home-calendar';
import type { AgentContext } from '../../shared/agent-domain';

const route = useRoute();
const router = useRouter();
const status = ref<{ configured: boolean; hasOwner: boolean } | null>(null);
const statusError = ref('');
const statusLoading = ref(false);
const aiReady = computed(() => !!status.value?.configured && !!status.value?.hasOwner);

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
  sessions,
  memories,
  preferences,
  current,
  selected,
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
  load,
  runTool,
  send,
  stop,
  retry,
  decide,
  savePreferences,
  saveMemory,
  removeMemory,
  renameSession,
  removeSession,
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
async function onGuidedUpdated() {
  if (aiReady.value) await load();
}
function toggleGuided() {
  guided.value = !guided.value;
  // 状态写进地址：刷新与分享都留在引导复盘里。
  void router.replace({
    query: { ...route.query, guided: guided.value ? '1' : undefined },
  });
}

/** 未绑定账号是状态而非故障：与弱提示重复，不再单列红条。 */
const blockingError = computed(() =>
  error.value && !error.value.includes('请先绑定学习账号') ? error.value : '',
);

/* ---- 首页日历与今日安排：不依赖 AI 配置，始终可用 ---- */
const calendar = ref<HomeCalendarPayload | null>(null);
const calendarError = ref('');
const calendarLoading = ref(false);
const calendarMonth = ref(new Date(new Date().getFullYear(), new Date().getMonth(), 1, 12));
let calendarSerial = 0;
async function loadCalendar() {
  const serial = ++calendarSerial;
  const { from, to } = monthGridRange(
    calendarMonth.value.getFullYear(),
    calendarMonth.value.getMonth(),
  );
  calendarLoading.value = true;
  calendarError.value = '';
  try {
    const next = await api<HomeCalendarPayload>(
      `/training/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    );
    if (serial === calendarSerial) calendar.value = next;
  } catch (e) {
    if (serial === calendarSerial) calendarError.value = (e as Error).message;
  } finally {
    if (serial === calendarSerial) calendarLoading.value = false;
  }
}
watch(calendarMonth, () => {
  void loadCalendar();
});
// 对话确认写操作、同步、复盘等都会自增 dataRevision：日历与今日安排跟着刷新。
let calendarTimer: ReturnType<typeof setTimeout> | undefined;
watch(dataRevision, () => {
  clearTimeout(calendarTimer);
  calendarTimer = setTimeout(() => void loadCalendar(), 120);
});
const todayLabel = computed(() => {
  const raw = calendar.value?.today;
  const date = raw
    ? new Date(Number(raw.slice(0, 4)), Number(raw.slice(5, 7)) - 1, Number(raw.slice(8, 10)), 12)
    : new Date();
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日 · ${weekdays[date.getDay()]}`;
});

/** 首页示例话术：只填充输入框，不跳转、不自动发送。 */
const suggestions = ['今天该练什么', '把到期的题排出来', '把这周目标换成图论', '帮我排一份 7 天训练计划'];
const composer = ref<HTMLTextAreaElement | null>(null);
function useSuggestion(text: string) {
  input.value = text;
  void nextTick(() => composer.value?.focus());
}

/**
 * 自动滚到底部：生成过程中正文不断变长，视口要跟着走。
 *
 * 只在用户本来就在底部时跟随——他主动上滚看历史时不该被拽回来。
 */
const logEl = ref<HTMLElement | null>(null);
const { scrollToBottom } = useStickToBottom(logEl);
watch(
  () => [draft.value, activity.value.length, timeline.value.length] as const,
  () => {
    void nextTick(() => scrollToBottom());
  },
);
/** 发送：先把视口送到底部，用户才能看到自己刚发出的消息与随后的输出。 */
function submit() {
  void nextTick(() => scrollToBottom(true));
  void send();
}

/** 历史抽屉：选中一段对话就关掉抽屉，回到对话主场。 */
function openSession(id: string) {
  historyPanel.value = false;
  void chat.choose(id);
}
function newChat() {
  historyPanel.value = false;
  void chat.create();
}

/** 版本提示：发现自己还停在旧壳时，给一条能一键刷新的轻提示。 */
const updating = ref(false);
function dismissUpdate() {
  updateAvailable.value = false;
}
async function applyUpdate() {
  if (updating.value) return;
  updating.value = true;
  await refreshToLatest();
}

let chatStarted = false;
async function refreshBriefing() {
  await runTool('home_briefing');
}
async function startChat() {
  if (chatStarted) return;
  chatStarted = true;
  await load();
  await refreshBriefing();
}

async function detectStatus() {
  statusLoading.value = true;
  statusError.value = '';
  try {
    status.value = await api<{ configured: boolean; hasOwner: boolean }>('/agent/status');
    if (aiReady.value) await startChat();
  } catch (e) {
    statusError.value = (e as Error).message;
  } finally {
    statusLoading.value = false;
  }
}

onMounted(async () => {
  // ⌘K 命令与卡片 CTA 共用同一个工具通道：产物回到对话流里。
  registerToolRunner((name, input) => chat.runTool(name, input));
  await Promise.all([detectStatus(), loadCalendar()]);
  // 其他页面触发的工具：在这里执行，产物直接进对话流。
  const tool = route.query.tool;
  if (typeof tool === 'string' && tool && aiReady.value) {
    await runTool(tool);
    void router.replace({ query: { ...route.query, tool: undefined } });
  }
  // 其他页面的「问星澪」链接带预填文本，不自动发送。
  if (typeof route.query.ask === 'string' && route.query.ask.trim() && aiReady.value)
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
    void loadCalendar();
  },
);
onBeforeUnmount(() => {
  clearTimeout(calendarTimer);
  registerToolRunner(null);
  chat.stopRun();
});
</script>
<template>
  <!-- 版本提示：发现自己还停在旧壳时给出的一行提示，对话与今日训练都适用。 -->
  <div v-if="updateAvailable" class="update-banner" role="status">
    <span>有新版可用</span>
    <button class="button small" type="button" :disabled="updating" @click="applyUpdate">
      {{ updating ? '正在刷新…' : '刷新' }}
    </button>
    <button class="icon-button" type="button" aria-label="关闭更新提示" @click="dismissUpdate">
      <X :size="15" />
    </button>
  </div>

  <div class="astra-layout home-shell">
    <section class="astra-dialog" aria-label="星澪对话">
      <header class="home-topbar">
        <div class="home-brand">
          <svg
            class="agent-mark home-brand__mark"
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
          <div class="home-brand__text">
            <strong>星澪</strong>
            <span class="home-brand__date">{{ todayLabel }}</span>
          </div>
        </div>
        <div class="home-topbar__actions">
          <RouterLink class="home-topbar__link" to="/today">今日训练</RouterLink>
          <HomeCalendar
            v-model:month="calendarMonth"
            :payload="calendar"
            :loading="calendarLoading"
            :error="calendarError"
            @retry="loadCalendar"
          />
        </div>
      </header>

      <div class="home-today-bar" aria-label="今日安排">
        <span class="home-today-bar__label">今日安排</span>
        <template v-if="calendar">
          <template v-if="calendar.hasOwner">
            <span class="home-today-stat"
              >复习 <strong>{{ calendar.todaySummary.reviewCount }}</strong></span
            >
            <span class="home-today-stat"
              >新知 <strong>{{ calendar.todaySummary.newCount }}</strong></span
            >
            <span v-if="calendar.todaySummary.dueCount" class="home-today-stat"
              >到期 <strong>{{ calendar.todaySummary.dueCount }}</strong></span
            >
            <span v-if="calendar.todaySummary.totalCount" class="home-today-bar__done"
              >已完成 {{ calendar.todaySummary.completedCount }}/{{ calendar.todaySummary.totalCount }}</span
            >
            <span v-if="calendar.todaySummary.program" class="home-today-bar__program"
              >计划 D{{ calendar.todaySummary.program.index }} ·
              {{ calendar.todaySummary.program.theme }}</span
            >
          </template>
          <span v-else class="home-today-bar__hint">绑定账号后显示今日题单与安排</span>
        </template>
        <span v-else-if="calendarError" class="home-today-bar__hint">今日安排读取失败</span>
        <span v-else class="home-today-bar__hint">正在读取今日安排…</span>
        <button
          v-if="calendarError"
          type="button"
          class="home-today-bar__retry"
          @click="loadCalendar"
        >
          重试
        </button>
        <RouterLink class="home-today-bar__link" to="/today">今日训练 →</RouterLink>
      </div>

      <div v-if="blockingError" class="alert error" role="alert">
        {{ blockingError }}
        <button v-if="messages.length && !busy" class="button small" @click="retry">重试上条消息</button>
      </div>

      <div ref="logEl" class="astra-log" tabindex="0" aria-label="对话消息">
        <header class="home-lead">
          <div class="home-lead-row">
            <h1>想从哪里继续？</h1>
            <button
              v-if="aiReady"
              class="button small"
              type="button"
              @click="historyPanel = true"
            >
              历史对话
            </button>
          </div>
          <nav class="home-shortcuts" aria-label="快捷入口">
            <RouterLink to="/today">今日训练</RouterLink>
            <RouterLink to="/problems">错题本</RouterLink>
            <RouterLink to="/contests">比赛复盘</RouterLink>
            <RouterLink to="/settings?view=backup">备份与恢复</RouterLink>
          </nav>
          <template v-if="aiReady">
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
          </template>
        </header>

        <!--
          续接复盘：带 sessionId 或 ?guided=1 的深链即使未配置 AI 也能恢复已保存进度，
          只有继续生成步骤才需要模型；未配置时给出提示与配置入口。
        -->
        <template v-if="guided">
          <p v-if="!aiReady" class="home-guided-hint" role="status">
            <template v-if="status?.hasOwner">
              AI 接口尚未配置：可以查看已保存的复盘进度，继续生成前请先
              <RouterLink to="/settings?view=ai">配置 AI 接口</RouterLink>。
            </template>
            <template v-else>
              尚未绑定学习账号：绑定后才能恢复复盘进度，
              <RouterLink to="/settings?view=accounts">绑定学习账号</RouterLink>。
            </template>
          </p>
          <GuidedReview
            :context="current?.context ?? context()"
            :session-id="guidedSessionId"
            @skip="guided = false"
            @busy="guidanceBusy = $event"
            @updated="onGuidedUpdated"
          />
        </template>

        <!-- 降级路径：AI 未配置、未绑定账号或状态检测失败时，首页仍显示日历、今日安排与入口。 -->
        <div v-else-if="!aiReady" class="home-degrade">
          <template v-if="statusError">
            <h2>状态检测失败</h2>
            <p>无法确认星澪或学习账号状态：{{ statusError }}。日历与今日安排仍可查看。</p>
            <div class="button-row">
              <button class="button" type="button" :disabled="statusLoading" @click="detectStatus">
                {{ statusLoading ? '检测中…' : '重新检测' }}
              </button>
              <RouterLink class="button" to="/today">去今日训练</RouterLink>
            </div>
          </template>
          <template v-else-if="!status">
            <h2>正在连接星澪…</h2>
            <p role="status">正在检查 AI 配置与学习账号；日历与今日安排已先行加载。</p>
          </template>
          <template v-else-if="!status.hasOwner">
            <h2>先绑定学习账号</h2>
            <p>绑定账号后，星澪才能读取题单与错题；日历、今日安排与今日训练同样依赖学习账号。</p>
            <div class="button-row">
              <RouterLink class="button primary" to="/settings?view=accounts">绑定学习账号</RouterLink>
              <button class="button" type="button" :disabled="statusLoading" @click="detectStatus">
                {{ statusLoading ? '检测中…' : '重新检测' }}
              </button>
              <RouterLink class="button" to="/today">浏览今日训练</RouterLink>
            </div>
          </template>
          <template v-else>
            <h2>还没有配置 AI 接口</h2>
            <p>
              配置后即可在这里和星澪对话、让它替你调整题单与长期计划；日历、今日安排与今日训练现在就可以使用。
            </p>
            <div class="button-row">
              <RouterLink class="button primary" to="/settings?view=ai">配置 AI 接口</RouterLink>
              <RouterLink class="button" to="/today">去今日训练</RouterLink>
              <button class="button" type="button" :disabled="statusLoading" @click="detectStatus">
                {{ statusLoading ? '检测中…' : '重新检测' }}
              </button>
            </div>
          </template>
        </div>

        <template v-else>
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
              <!--
                正文与工具轨迹按真实发生顺序交错渲染：
                工具调用发生在哪一段正文之前，轨迹就显示在那里，而不是统统堆在正文下方。
              -->
              <template v-for="(seg, si) in segmentsByMessage.get(item.record.id) ?? []" :key="si">
                <Markdown v-if="seg.kind === 'text'" :text="seg.text ?? ''" />
                <ToolTrace
                  v-else
                  class="agent-trace-inline"
                  :name="seg.name ?? '工具'"
                  :summary="seg.summary"
                  :href="toolHref(seg.name ?? '')"
                />
              </template>
              <p v-if="item.record.limited" class="subtle small agent-limited">
                已达本轮工具调用上限，以上回答基于已读取的数据。
              </p>
              <details v-if="item.record.citations.length">
                <summary>本轮检索依据</summary>
                <div v-for="c in item.record.citations" :key="c.id">
                  <RouterLink v-if="c.url.startsWith('/')" :to="c.url">{{ c.title }}</RouterLink>
                  <a v-else :href="c.url" target="_blank" rel="noopener noreferrer">{{ c.title }}</a>
                  <p class="subtle small">{{ c.excerpt }}</p>
                </div>
              </details>
            </article>
            <ToolTrace
              v-else
              class="agent-trace-standalone"
              :name="artifactTraceName(item.record)"
              :summary="item.record.summary"
              :href="artifactHref(item.record.artifactKind, item.record.payload)"
            />
          </template>
          <p v-if="note" class="subtle small agent-note">{{ note }}</p>
          <!--
            生成中的工具轨迹：与最终落库的轨迹用同一套顺序与去重规则，
            所以「生成中看到的」和「刷新后看到的」一致。
          -->
          <div v-if="busy && liveTraces.length" class="agent-traces agent-traces-live">
            <ToolTrace
              v-for="(a, i) in liveTraces"
              :key="'live-' + i"
              :name="a.name ?? '工具'"
              :summary="a.summary"
            />
          </div>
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
            {{
              activity.at(-1)?.type === 'tool-start'
                ? '正在' + activity.at(-1)?.name + '…'
                : '正在整理回答…'
            }}
          </div>
        </template>
      </div>

      <template v-if="aiReady">
        <ProposalCard v-for="p in proposals" :key="p.id" :proposal="p" :busy="busy" @decide="decide" />
        <form class="astra-composer" @submit.prevent="submit">
          <label class="sr-only" for="astra-home-input">发送给星澪的消息</label>
          <textarea
            id="astra-home-input"
            ref="composer"
            v-model="input"
            rows="3"
            maxlength="10000"
            placeholder="说说你卡住的地方，或今天想达成的目标…"
            @keydown.ctrl.enter.prevent="submit"
            @keydown.meta.enter.prevent="submit"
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
      </template>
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
    <SessionList
      v-model="historyPanel"
      :sessions="sessions"
      :selected="selected"
      :busy="busy"
      @select="openSession"
      @create="newChat"
      @rename="renameSession"
      @remove="removeSession"
    />
  </div>
</template>
<style scoped>
.home-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: 12px var(--space-5);
  border-bottom: 1px solid var(--line);
}
.home-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.home-brand__mark {
  width: 22px;
  height: 22px;
  flex: none;
}
.home-brand__text {
  display: flex;
  align-items: baseline;
  gap: 10px;
  min-width: 0;
}
.home-brand__text strong {
  font-size: var(--text-lg);
  font-weight: 600;
  letter-spacing: 0.01em;
}
.home-brand__date {
  color: var(--muted);
  font-size: var(--text-xs);
  white-space: nowrap;
}
.home-topbar__actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: none;
}
.home-topbar__link {
  color: var(--muted);
  font-size: var(--text-sm);
  white-space: nowrap;
}
.home-topbar__link:hover {
  color: var(--highlight);
}
.home-today-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 12px;
  padding: 9px var(--space-5);
  border-bottom: 1px solid var(--line);
  background: color-mix(in srgb, var(--surface-raised) 45%, var(--paper));
  color: var(--muted);
  font-size: var(--text-sm);
}
.home-today-bar__label {
  color: var(--ink);
  font-weight: 600;
  font-size: var(--text-xs);
  letter-spacing: 0.04em;
}
.home-today-stat strong {
  color: var(--ink);
  font-weight: 600;
}
.home-today-bar__done {
  color: var(--muted);
  font-size: var(--text-xs);
}
.home-today-bar__program {
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--highlight);
  font-size: var(--text-xs);
  overflow-wrap: anywhere;
}
.home-today-bar__hint {
  color: var(--muted);
  font-size: var(--text-xs);
}
.home-today-bar__retry {
  min-height: 24px;
  padding: 2px 8px;
  font-size: var(--text-xs);
}
.home-today-bar__link {
  margin-left: auto;
  color: var(--highlight);
  font-size: var(--text-sm);
  white-space: nowrap;
}
.home-today-bar__link:hover {
  text-decoration: underline;
}
.home-lead {
  padding: var(--space-5) var(--space-4) 0;
}
/* 版本提示：平时不渲染；出现时也只占一行，不打断对话。 */
.update-banner {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: var(--space-3) var(--space-4) 0;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--paper);
  color: var(--ink);
  font-size: var(--text-sm);
}
.update-banner .icon-button {
  margin-left: auto;
}
.home-lead h1 {
  margin: 0 0 var(--space-3);
  font-size: clamp(22px, 2.6vw, 28px);
  font-weight: 600;
  letter-spacing: -0.01em;
}
/* 标题与历史对话入口同一行：历史是入口，不是首屏的主角。 */
.home-lead-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-3);
  margin-bottom: var(--space-3);
}
.home-lead-row h1 {
  margin: 0;
}
.home-shortcuts {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
  margin-bottom: var(--space-4);
  font-size: var(--text-sm);
}
.home-shortcuts a {
  color: var(--muted);
}
.home-shortcuts a:hover,
.home-shortcuts a:focus-visible {
  color: var(--highlight);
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
.home-degrade {
  display: grid;
  gap: 10px;
  margin: var(--space-4) var(--space-4) var(--space-2);
  padding: 16px 18px;
  border: 1px solid var(--line);
  border-left: 3px solid var(--highlight);
  border-radius: 12px;
  background: var(--paper);
}
.home-degrade h2 {
  margin: 0;
  font-size: var(--text-lg);
  font-weight: 600;
}
.home-degrade p {
  margin: 0;
  color: var(--muted);
  font-size: var(--text-sm);
  line-height: 1.7;
}
.home-degrade .button-row {
  margin-top: 4px;
}
.home-guided-hint {
  margin: var(--space-4) var(--space-4) 0;
  padding: 10px 14px;
  border: 1px solid var(--line);
  border-left: 3px solid var(--highlight);
  border-radius: 10px;
  background: var(--paper);
  color: var(--muted);
  font-size: var(--text-sm);
  line-height: 1.6;
}
.home-guided-hint a {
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
.home-brand__mark {
  width: 22px;
  height: 22px;
  flex: none;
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
@media (max-width: 700px) {
  .home-topbar {
    padding: 10px 14px;
  }
  .home-brand__date {
    display: none;
  }
  .home-topbar__link {
    display: none;
  }
  .home-today-bar {
    padding: 8px 14px;
  }
  .home-lead {
    padding: 16px 14px 0;
  }
  .home-degrade {
    margin: 14px 14px 4px;
    padding: 14px;
  }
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
