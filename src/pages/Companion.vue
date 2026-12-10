<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { Send, Square, Plus, Sparkles, Trash2, ArrowUpRight } from 'lucide-vue-next';
import { settings } from '../api';
import { useAgentChat } from '../agent/useAgentChat';
import { growth } from '../growth';
import { knowledgeCards } from '../../shared/knowledge';
import Companion from '../components/Companion.vue';
import Markdown from '../components/Markdown.vue';
import ProposalCard from '../components/agent/ProposalCard.vue';
import SessionList from '../components/agent/SessionList.vue';
import MemoryPanel from '../components/agent/MemoryPanel.vue';
import GuidedReview from '../components/review/GuidedReview.vue';
import CardHost from '../cards/CardHost.vue';
import type { AgentContext } from '../../shared/agent-domain';

const route = useRoute();
const guided = ref(sessionStorage.getItem('contest-review:companion-guided') === '1'),
  guidanceBusy = ref(false);

function context(): AgentContext {
  if (typeof route.query.problemKey === 'string')
    return { kind: 'problem', problemKey: route.query.problemKey };
  // 技能树入口：?skill=<知识卡 id> 携带该点掌握进度进入对话。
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
  create,
  choose,
  send,
  stop,
  stopRun,
  retry,
  decide,
  savePreferences,
  saveMemory,
  removeMemory,
  removeSession,
} = chat;

function toggleGuided() {
  guided.value = !guided.value;
  try {
    sessionStorage.setItem('contest-review:companion-guided', guided.value ? '1' : '0');
  } catch {
    /* 隐私模式等场景下不可写；仅影响刷新后恢复 */
  }
}
watch(
  () => route.query.sessionId,
  (id) => {
    // 续接链接（?sessionId=…&workflowId=…）直接进入引导复盘。
    if (typeof id === 'string') guided.value = true;
  },
  { immediate: true },
);
watch(
  () => [settings.value.activeHandle, settings.value.activeAtcoder, settings.value.xcpcPlayer?.key],
  () => {
    void load();
  },
);
watch(
  () => route.fullPath,
  () => {
    if (!busy.value) void load();
    // 其他页面的「提问」链接（?ask=）把预填文本带过来，不自动发送。
    if (typeof route.query.ask === 'string' && route.query.ask.trim())
      input.value = route.query.ask.slice(0, 2000);
  },
);
onMounted(() => {
  void load();
  if (typeof route.query.ask === 'string' && route.query.ask.trim())
    input.value = route.query.ask.slice(0, 2000);
});
onBeforeUnmount(() => stopRun());
</script>
<template>
  <div class="page-heading">
    <div>
      <span class="terminal-tag">ASTRA / PERSONAL LEARNING AGENT</span>
      <h1>与星澪同行</h1>
      <p class="subtle">把困惑说出来，一起找到下一步。</p>
    </div>
    <button class="button" @click="panel = !panel" :aria-expanded="panel">记忆与偏好</button>
  </div>
  <div v-if="error" class="alert error" role="alert">
    {{ error }}
    <RouterLink v-if="!settings.activeHandle && !settings.activeAtcoder" to="/settings"
      >绑定学习账号</RouterLink
    ><button v-else-if="messages.length && !busy" class="button small" @click="retry">重试上条消息</button
    ><button v-else-if="!busy" class="button small" @click="load">重新加载</button>
  </div>
  <p v-if="loading" role="status">正在连接学习终端…</p>
  <div v-else class="astra-layout">
    <aside class="astra-sessions card">
      <div class="astra-profile">
        <Companion :appearance="growth?.equipment.appearance" />
        <div><strong>星澪 / ASTRA</strong><span class="subtle small">温柔理性的学习搭档</span></div>
      </div>
      <button class="button primary" :disabled="busy || guidanceBusy" @click="create">
        <Plus :size="16" /> 新建会话
      </button>
      <SessionList :sessions="sessions" :selected="selected" :busy="busy || guidanceBusy" @select="choose" />
      <button
        v-if="selected"
        class="button ghost small"
        :disabled="busy || guidanceBusy"
        @click="removeSession"
      >
        <Trash2 :size="14" /> 删除当前会话
      </button>
      <RouterLink class="subtle small" to="/settings?view=ai"
        >模型设置与能力测试 <ArrowUpRight :size="12"
      /></RouterLink>
    </aside>
    <section class="astra-dialog card" aria-label="星澪对话">
      <header class="astra-dialog-header">
        <Sparkles :size="18" /><strong>星澪已就位</strong
        ><span class="terminal-tag">{{
          current?.context.kind === 'problem'
            ? '题目陪练'
            : current?.context.kind === 'contest'
              ? '比赛教练'
              : '学习伙伴'
        }}</span>
      </header>
      <div v-if="current && ['problem', 'contest'].includes(current.context.kind)" class="button-row">
        <button class="small-button" :disabled="busy || guidanceBusy" @click="toggleGuided">
          {{ guided ? '返回直接对话' : '切换到引导复盘' }}</button
        ><span class="small subtle">{{
          current.context.kind === 'problem'
            ? current.context.problemKey
            : current.context.kind === 'contest'
              ? current.context.source.toUpperCase() + ' · ' + current.context.contestId
              : ''
        }}</span>
      </div>
      <GuidedReview
        v-if="guided && current"
        :context="current.context"
        :session-id="current.id"
        @skip="guided = false"
        @busy="guidanceBusy = $event"
        @updated="load"
      />
      <template v-if="!guided">
        <div class="astra-log" tabindex="0" aria-label="对话消息">
          <div v-if="!messages.length && !busy" class="astra-welcome">
            <span class="terminal-tag">READY WHEN YOU ARE</span>
            <h2>未知，也可以成为起点。</h2>
            <p>我可以陪你梳理思路、检索知识、复盘比赛。学习状态来自真实记录，重要修改会先展示给你。</p>
            <div class="astra-prompts">
              <button class="button" @click="input = '结合最近的学习证据，我接下来应该关注什么？'">
                看看下一步</button
              ><button class="button" @click="input = '请记住：我更喜欢先讲直觉，再讲证明。'">
                告诉我你的偏好
              </button>
            </div>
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
            <CardHost v-else :artifact="item.record" />
          </template>
          <article v-if="draft" class="astra-message assistant">
            <span class="terminal-tag">星澪 / ASTRA</span><Markdown :text="draft" />
          </article>
          <div v-if="busy" class="astra-working" role="status">
            {{
              activity.at(-1)?.type === 'tool-start' ? '正在' + activity.at(-1)?.name + '…' : '正在整理回答…'
            }}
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
          <label class="sr-only" for="astra-input">发送给星澪的消息</label
          ><textarea
            id="astra-input"
            v-model="input"
            rows="3"
            maxlength="10000"
            placeholder="说说你卡住的地方，或今天想达成的目标…"
            @keydown.ctrl.enter.prevent="send"
            @keydown.meta.enter.prevent="send"
          ></textarea>
          <div>
            <span class="subtle small">Ctrl / ⌘ + Enter 发送 · 解题帮助会计入提示记录</span
            ><button v-if="busy" type="button" class="button" @click="stop">
              <Square :size="14" /> 停止生成</button
            ><button v-else type="submit" class="button primary" :disabled="!input.trim()">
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
      :busy="memoryBusy || busy || guidanceBusy"
      @save="saveMemory"
      @remove="removeMemory"
      @settings="savePreferences"
    />
  </div>
</template>
