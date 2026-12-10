<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { MessageCircle, Send, Square, Plus, Sparkles, Trash2, ArrowUpRight } from 'lucide-vue-next';
import { api, settings } from '../api';
import { useAgentChat } from '../agent/useAgentChat';
import { growth } from '../growth';
import CardHost from '../cards/CardHost.vue';
import Companion from '../components/Companion.vue';
import Markdown from '../components/Markdown.vue';
import ProposalCard from '../components/agent/ProposalCard.vue';
import SessionList from '../components/agent/SessionList.vue';
import MemoryPanel from '../components/agent/MemoryPanel.vue';
import Dashboard from './Dashboard.vue';
import type { AgentContext } from '../../shared/agent-domain';

type HomeMode = 'auto' | 'agent' | 'classic';
const MODE_KEY = 'contest-review:home-mode';
const route = useRoute();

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
  return { kind: 'general' };
}
const chat = useAgentChat({ context });
const {
  sessions,
  memories,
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
  load,
  create,
  choose,
  runTool,
  send,
  stop,
  retry,
  decide,
  savePreferences,
  saveMemory,
  removeMemory,
  removeSession,
} = chat;

const chips = [
  { label: '今天练什么', tool: 'home_briefing', input: {} },
  { label: '到期复习', tool: 'problem_query', input: { due: 'yes' } },
  { label: '薄弱领域', tool: 'mastery_radar', input: {} },
  { label: '未来计划', tool: 'plan_today', input: {} },
  { label: '学习证据', tool: 'evidence_snapshot', input: {} },
  { label: '比赛复盘', tool: 'contest_report', input: {} },
  { label: '数据中心', tool: 'training_stats', input: {} },
  { label: '月度报告', tool: 'monthly_report', input: {} },
];

/** 旧首页的子视图（计划、迁移等）继续由经典界面承载，深链接不失效。 */
const legacyView = computed(() => {
  const view = typeof route.query.view === 'string' ? route.query.view : '';
  return ['plan', 'transfers', 'training', 'path', 'program'].includes(view) ? view : '';
});
/** 探测中不闪经典首页：状态未知时先显示占位。 */
const resolved = computed<'chat' | 'classic' | 'loading'>(() => {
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
  await detectStatus();
  if (resolved.value === 'chat') {
    await load();
    await refreshBriefing();
  }
});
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
onBeforeUnmount(() => chat.stopRun());
</script>
<template>
  <div class="page-heading">
    <div v-if="resolved === 'chat' && !legacyView">
      <span class="terminal-tag">ASTRA / AGENT WORKSPACE</span>
      <h1>智能对话</h1>
      <p class="subtle">数据由星澪按需调度，重要修改先预览再确认。</p>
    </div>
    <div v-else>
      <span class="terminal-tag">ASTRA / CLASSIC VIEW</span>
      <p class="subtle">当前是经典训练台；切换到对话模式可让星澪调度数据并制定计划。</p>
    </div>
    <div class="button-row">
      <button class="button" :aria-pressed="mode === 'agent'" @click="setMode('agent')">
        <MessageCircle :size="15" /> 对话模式
      </button>
      <button class="button" :aria-pressed="mode === 'classic'" @click="setMode('classic')">
        经典模式
      </button>
    </div>
  </div>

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

  <div v-else-if="loading" class="astra-layout" role="status">
    <p>正在连接学习终端…</p>
  </div>

  <div v-else class="astra-layout">
    <aside class="astra-sessions agent-sessions card">
      <div class="astra-profile">
        <Companion :appearance="growth?.equipment.appearance" />
        <div><strong>星澪 / ASTRA</strong><span class="subtle small">温柔理性的学习搭档</span></div>
      </div>
      <button class="button primary" :disabled="busy" @click="create">
        <Plus :size="16" /> 新建会话
      </button>
      <p class="subtle small">快捷指令</p>
      <div class="agent-chips">
        <button
          v-for="chip in chips"
          :key="chip.tool"
          class="button small"
          :disabled="busy"
          @click="runTool(chip.tool, chip.input)"
        >
          {{ chip.label }}
        </button>
      </div>
      <SessionList :sessions="sessions" :selected="selected" :busy="busy" @select="choose" />
      <button v-if="selected" class="button ghost small" :disabled="busy" @click="removeSession">
        <Trash2 :size="14" /> 删除当前会话
      </button>
      <RouterLink class="subtle small" to="/settings?view=ai">模型设置与能力测试 <ArrowUpRight :size="12" /></RouterLink>
    </aside>

    <section class="astra-dialog card" aria-label="星澪对话">
      <header class="astra-dialog-header">
        <Sparkles :size="18" /><strong>星澪已就位</strong
        ><span class="terminal-tag">AGENT ORCHESTRATED</span>
      </header>
      <div v-if="error" class="alert error" role="alert">
        {{ error }}
        <RouterLink v-if="!settings.activeHandle && !settings.activeAtcoder" to="/settings">绑定学习账号</RouterLink>
        <button v-else-if="messages.length && !busy" class="button small" @click="retry">重试上条消息</button>
      </div>
      <div v-if="status && !status.configured" class="alert">
        还没有配置 AI 接口：卡片与检索仍可用，模型回复需要先配置。<RouterLink to="/settings?view=ai"
          >去配置</RouterLink
        >
      </div>
      <div v-if="status && !status.hasOwner" class="alert">
        还没有绑定学习账号，智能体拿不到你的学习数据。<RouterLink to="/settings?view=accounts">去绑定</RouterLink>
      </div>
      <div class="astra-log" tabindex="0" aria-label="对话消息">
        <div v-if="!timeline.length && !busy" class="astra-welcome">
          <span class="terminal-tag">READY WHEN YOU ARE</span>
          <h2>未知，也可以成为起点。</h2>
          <p>
            我可以陪你梳理思路、检索知识、复盘比赛。卡片里的数据来自真实记录，重要修改会先展示给你。
          </p>
        </div>
        <template v-for="item in timeline" :key="item.record.id">
          <article v-if="item.kind === 'message'" class="astra-message" :class="item.record.role">
            <span class="terminal-tag">{{ item.record.role === 'user' ? '你' : '星澪 / ASTRA' }}</span>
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
          <CardHost v-else :artifact="item.record" @refresh="refreshBriefing" />
        </template>
        <article v-if="draft" class="astra-message assistant">
          <span class="terminal-tag">星澪 / ASTRA</span><Markdown :text="draft" />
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
          <button v-else type="submit" class="button primary" :disabled="!input.trim()">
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
