<script setup lang="ts">
import { defineAsyncComponent, computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { ArrowRight, CalendarDays, RefreshCw } from 'lucide-vue-next';
import { api, settings, job, fullDate, notify } from '../api';
import { useRouter, useRoute } from 'vue-router';
import type { TrainingDay, TrainingTask } from '../../shared/training';
import { useSection } from '../sections';
import { useLearningState } from '../learningState';
const LearningActivity = defineAsyncComponent(() => import('../components/LearningActivity.vue'));
const PlanningWorkspace = defineAsyncComponent(() => import('../components/training/PlanningWorkspace.vue'));
const ProgramPanel = defineAsyncComponent(() => import('../components/training/ProgramPanel.vue'));
import GrowthHero from '../components/GrowthHero.vue';
import TrainingLane from '../components/training/TrainingLane.vue';
import NextAction from '../components/training/NextAction.vue';
import AttemptForm, { type AttemptResult } from '../components/training/AttemptForm.vue';

const router = useRouter();
const route = useRoute();
const section = useSection(['today', 'plan', 'transfers'] as const, 'today');
const learning = useLearningState();
function reloadDay() {
  // 长期计划/未来计划的生成与确认会改写当天题单，清缓存后重读。
  day.value = null;
  void load();
}
const pendingTransfers = computed(
  () =>
    learning.state.value?.records.filter((r) => r.kind === 'transfer' && r.result === 'pending').length ?? 0,
);
const latestRevision = computed(() =>
  learning.state.value?.records.filter((r) => r.kind === 'revision').at(-1),
);
const day = ref<TrainingDay | null>(null);
const error = ref('');
const recentError = ref('');
const loading = ref(false);
const planLoadingNotice = ref(false);
const summaryLoadingNotice = ref(false);
let planNoticeTimer: ReturnType<typeof setTimeout> | undefined;
let summaryNoticeTimer: ReturnType<typeof setTimeout> | undefined;
watch(loading, (pending) => {
  clearTimeout(planNoticeTimer);
  planLoadingNotice.value = false;
  if (pending && !day.value) planNoticeTimer = setTimeout(() => (planLoadingNotice.value = true), 300);
});
watch(learning.loading, (pending) => {
  clearTimeout(summaryNoticeTimer);
  summaryLoadingNotice.value = false;
  if (pending && !learning.state.value)
    summaryNoticeTimer = setTimeout(() => (summaryLoadingNotice.value = true), 300);
});
const checking = ref(false);
const busy = ref(false);
const activeKey = ref('');
// 耗时参照：按难度带聚合的已评价中位分钟数，评价时给「同难度通常约 X 分钟」。
const paceBands = ref<{ band: number | null; median: number; samples: number }[]>([]);
async function loadPace() {
  try {
    paceBands.value = (await api<{ bands: { band: number | null; median: number; samples: number }[] }>(
      '/training/pace',
    )).bands;
  } catch {}
}
function paceHintOf(task: TrainingTask): string {
  if (task.rating === null) return '';
  const band = Math.floor(task.rating / 100) * 100;
  const hit = paceBands.value.find((b) => b.band === band);
  return hit && hit.samples >= 5 ? `同难度（${band}）通常约 ${hit.median} 分钟` : '';
}
const date = new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' });
let atcoderTimer: ReturnType<typeof setInterval> | undefined;
let previousAtcoderStatus = '';
let loadSerial = 0;

function load() {
  return loadDay();
}
async function loadDay() {
  const serial = ++loadSerial;
  if (!settings.value.activeHandle && !settings.value.activeAtcoder) {
    day.value = null;
    loading.value = false;
    return false;
  }
  const handle = `${settings.value.activeHandle}:${settings.value.activeAtcoder}`;
  loading.value = true;
  error.value = '';
  try {
    const next = await api<TrainingDay>('/training/day');
    if (
      serial === loadSerial &&
      `${settings.value.activeHandle}:${settings.value.activeAtcoder}` === handle
    ) {
      day.value = next;
      return true;
    }
    return false;
  } catch (e) {
    if (serial === loadSerial) error.value = (e as Error).message;
    return false;
  } finally {
    if (serial === loadSerial) loading.value = false;
  }
}
async function checkRecent(force = false) {
  if ((!settings.value.activeHandle && !settings.value.activeAtcoder) || job.value?.status === 'running')
    return;
  const handle = `${settings.value.activeHandle}:${settings.value.activeAtcoder}`;
  checking.value = true;
  recentError.value = '';
  try {
    const outcome = await api<{ checkedAt: string | null; error: string | null }>(
      '/training/recent',
      { force },
      'POST',
    );
    if (`${settings.value.activeHandle}:${settings.value.activeAtcoder}` !== handle) return;
    recentError.value = outcome.error ?? '';
    await load();
  } catch (e) {
    recentError.value = (e as Error).message;
  } finally {
    checking.value = false;
  }
}
function openAttempt(task: TrainingTask) {
  activeKey.value = activeKey.value === task.key ? '' : task.key;
}
async function saveAttempt(key: string, payload: { result: AttemptResult; minutes: number; note: string }) {
  busy.value = true;
  error.value = '';
  try {
    await api('/problems/' + encodeURIComponent(key) + '/attempts', payload);
    activeKey.value = '';
    await load();
    notify('结果已记录，复习日期已更新');
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
// 旧版规划深链（training/path/program 三个页签）统一收口到计划工作台。
onMounted(() => {
  const legacy = route.query.view;
  if (typeof legacy === 'string' && ['training', 'path', 'program'].includes(legacy))
    void router.replace({ query: { ...route.query, view: 'plan' } });
  if (section.value === 'today') void load().then(() => checkRecent());
  void loadPace();
  void learning.load();
  atcoderTimer = setInterval(async () => {
    if (!settings.value.activeAtcoder) return;
    try {
      const current = await api<{ status: string } | null>('/atcoder/sync');
      if (
        section.value === 'today' &&
        current?.status === 'completed' &&
        previousAtcoderStatus === 'running'
      ) {
        await load();
        await learning.load();
      }
      previousAtcoderStatus = current?.status ?? '';
    } catch {}
  }, 2500);
});
watch(section, (value) => {
  if (value === 'today' && !day.value) void load().then(() => checkRecent());
  if (value === 'today') void loadPace();
});
onUnmounted(() => {
  clearTimeout(planNoticeTimer);
  clearTimeout(summaryNoticeTimer);
  clearInterval(atcoderTimer);
});
watch(
  () => `${settings.value.activeHandle}:${settings.value.activeAtcoder}`,
  () => {
    void load().then(() => checkRecent());
  },
);
watch(
  () => job.value?.status,
  (status, previous) => {
    if (status === 'completed' && previous === 'running') void load();
  },
);
</script>

<template>
  <div class="page-head">
    <div>
      <div class="eyebrow">YOUR DAILY PRACTICE</div>
      <h1>今日训练</h1>
      <p>复习旧题，学习新知。每栏按今天的安排保持固定。</p>
    </div>
    <div class="button-row">
      <RouterLink to="/battle" class="button primary">开始连战 →</RouterLink
      ><span class="date-chip"><CalendarDays :size="16" />{{ date }}</span>
    </div>
  </div>
  <div class="training-navigation">
    <nav class="content-switcher" aria-label="今日训练内容">
      <button :class="{ active: section === 'today' }" @click="section = 'today'">今日题单</button>
      <button :class="{ active: section === 'plan' }" @click="section = 'plan'">计划</button>
      <button :class="{ active: section === 'transfers' }" @click="section = 'transfers'">
        迁移练习 {{ pendingTransfers }}
      </button>
    </nav>
    <p v-if="section === 'today' && summaryLoadingNotice" role="status">正在读取训练摘要…</p>
    <div v-show="section === 'today'" class="training-shortcuts" :aria-busy="learning.loading.value">
      <RouterLink to="/?view=plan"
        >计划：{{
          latestRevision?.kind === 'revision'
            ? latestRevision.reverted
              ? 'AI 调整已撤回'
              : latestRevision.date + ' AI 已调整'
            : '学习方向与未来安排'
        }}
        →</RouterLink
      >
      <RouterLink to="/?view=transfers">待验证迁移 {{ pendingTransfers }} 项 →</RouterLink>
    </div>
  </div>
  <template v-if="section === 'plan'">
    <PlanningWorkspace :session="learning" @goal-saved="reloadDay" @plan-applied="reloadDay" />
    <section class="panel plan-future" aria-label="未来计划">
      <section class="plan-section">
        <div class="plan-section-head">
          <h3>长期训练计划</h3>
          <p class="small subtle">
            一次性生成未来 7/14 天的全部题单：难度逐日爬坡，每天内部按热身 → 核心 → 拉伸递进；与逐日预览可并存，重叠日期以长期计划为准。
          </p>
        </div>
        <ProgramPanel embedded @refresh="reloadDay" />
      </section>
    </section>
  </template>
  <LearningActivity v-if="section === 'transfers'" mode="transfers" :session="learning" />
  <div v-show="section === 'today'">
    <div v-if="error" class="alert error" role="alert">{{ error }}<button @click="load">重试</button></div>
    <div v-if="!settings.activeHandle && !settings.activeAtcoder" class="welcome-card">
      <div class="welcome-art">
        <span>{</span><span class="art-path">WA <ArrowRight :size="22" /> AC</span><span>}</span>
      </div>
      <div>
        <div class="eyebrow">从你的真实提交开始</div>
        <h2>连接 Codeforces，生成第一份题单</h2>
        <p>绑定用户名并导入公开提交后，系统会安排复习题与未做过的新题。</p>
        <RouterLink to="/settings?view=accounts&platform=cf" class="button primary"
          >绑定 Codeforces <ArrowRight :size="16"
        /></RouterLink>
      </div>
    </div>
    <template v-else>
      <NextAction
        :day="day"
        :cf="!!settings.activeHandle"
        :atcoder="!!settings.activeAtcoder"
        @goal="router.push('/?view=plan')"
      />
      <div class="daily-tools">
        <section v-if="settings.activeHandle" class="panel weekly-goal">
          <div class="section-head">
            <div>
              <span class="eyebrow">WEEKLY FOCUS</span>
              <h2>本周训练目标</h2>
              <p v-if="day?.weeklyGoal">
                {{ day.weeklyGoal.mode === 'focus' ? '专注' : '均衡' }} ·
                {{ day.weeklyGoal.categories.join('、') }}。每天至少 2 道相关新题。
              </p>
              <p v-else>请选择本周方向，再生成今天的新知题单。复习题照常可做。</p>
            </div>
            <RouterLink class="small-button" to="/?view=plan">
              {{ day?.weeklyGoal ? '调整目标' : '选择目标' }}
            </RouterLink>
          </div>
        </section>
        <div v-if="job?.status === 'running'" class="alert">
          <RefreshCw :size="16" class="spin" />{{ job.message }} · 已读取 {{ job.processed }} 条
        </div>
        <div class="training-sync">
          <span>{{
            checking
              ? '正在检查近期提交…'
              : day?.recentCheckedAt
                ? `提交检查：${fullDate(day.recentCheckedAt)}`
                : '近期提交尚未检查'
          }}</span>
          <button
            class="small-button"
            :disabled="checking || job?.status === 'running'"
            @click="checkRecent(true)"
          >
            <RefreshCw :size="14" :class="{ spin: checking }" />检查提交
          </button>
        </div>
      </div>
      <div v-if="recentError" class="alert">近期提交检查失败，继续使用已保存数据：{{ recentError }}</div>
      <div v-if="day?.programDay && ['checkpoint', 'challenge', 'summary'].includes(day.programDay.phase)" class="alert program-day-banner">
        <template v-if="day.programDay.phase === 'checkpoint'"
          >今天是长期计划的复盘节点（第 {{ day.programDay.index + 1 }} 天）：优先消化错题与到期复习，不追新题数量。</template
        >
        <template v-else-if="day.programDay.phase === 'challenge'"
          >今天是长期计划的挑战日（第 {{ day.programDay.index + 1 }} 天）：冲击更高难度，做不完的题会自动顺延补做。</template
        >
        <template v-else
          >今天是长期计划的总复盘日（第 {{ day.programDay.index + 1 }} 天）：完成后到<RouterLink to="/?view=plan"
            >计划工作台</RouterLink
          >查看总结报告。</template
        >
        <RouterLink v-if="day.programDay.phase === 'checkpoint'" to="/?view=plan">去校准 →</RouterLink>
      </div>
      <div class="daily-columns">
        <TrainingLane
          lane="review"
          :day="day"
          :loading="loading"
          :plan-loading-notice="planLoadingNotice"
          :cf="!!settings.activeHandle"
          @attempt="openAttempt"
        >
          <template #attempt="{ task }">
            <AttemptForm
              v-if="activeKey === task.key"
              inline
              :can-independent="task.redoAccepted"
              :default-result="task.redoAccepted || task.acmRedo ? 'independent' : 'hint'"
              :busy="busy"
              :pace-hint="paceHintOf(task)"
              @submit="saveAttempt(task.key, $event)"
            />
          </template>
        </TrainingLane>
        <TrainingLane
          lane="new"
          :day="day"
          :loading="loading"
          :plan-loading-notice="planLoadingNotice"
          :cf="!!settings.activeHandle"
        />
      </div>
      <p class="daily-footnote">
        当天题单固定，不会在完成后补题。新知以 CF AC、复习以对应平台当天 AC
        确认；是否独立做对由你评价。<RouterLink to="/statistics"
          >查看全部训练数据 <ArrowRight :size="13"
        /></RouterLink>
      </p>
    </template>
  </div>
  <GrowthHero v-if="section === 'today'" />
</template>
