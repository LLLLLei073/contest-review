<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Clock3,
  ExternalLink,
  Flag,
  ImageDown,
  RefreshCw,
} from 'lucide-vue-next';
import { api, dataRevision, fullDate, notify } from '../api';
import { useConfirm } from '../composables/useConfirm';
import { reasonOptions } from '../../shared/domain';
import type {
  BattleItemView,
  BattlePreview,
  BattleSessionView,
  BattleState,
} from '../../shared/battle-service';
import type { BattleResult } from '../../shared/battle-domain';
import { downloadBattleCard, formatBattleDuration, type BattleCardInput } from '../battle-card';
import BattleExplanation from '../components/battle/BattleExplanation.vue';

type Phase = 'loading' | 'lobby' | 'playing' | 'result';

const route = useRoute();
const router = useRouter();
const { confirmDialog } = useConfirm();

const state = ref<BattleState | null>(null);
const loaded = ref(false);
const loading = ref(true);
const error = ref('');
const busy = ref(false);
const busyAction = ref('');
const feedbackId = ref<string | null>(null);
const pendingResult = ref<BattleResult | null>(null);
const selectedReason = ref('');
const reasonDraft = ref('');
const nowTick = ref(Date.now());
const filter = reactive({
  count: 5,
  domain: '',
  tag: '',
  includeNew: true,
  timerEnabled: true,
});

let loadSerial = 0;
let previewSerial = 0;
let previewTimer: ReturnType<typeof setTimeout> | undefined;
let ticker: ReturnType<typeof setInterval> | undefined;

const session = computed(() => state.value?.session ?? null);
const preview = computed(() => state.value?.preview ?? null);
const countOptions = computed(() => {
  const base = state.value?.filterOptions.counts ?? [3, 5, 10];
  return base.includes(filter.count) ? base : [...base, filter.count].sort((a, b) => a - b);
});
const phase = computed<Phase>(() => {
  if (loading.value && !state.value) return 'loading';
  if (!state.value) return 'lobby';
  if (state.value.session?.status === 'active') return 'playing';
  if (state.value.session?.status === 'ended') return 'result';
  return 'lobby';
});
const currentItem = computed<BattleItemView | null>(() => {
  const current = session.value;
  if (!current || current.status !== 'active') return null;
  return (
    current.items.find((item) => item.isCurrent) ??
    current.items.find((item) => item.result === null) ??
    null
  );
});
const feedbackItem = computed<BattleItemView | null>(() => {
  const current = session.value;
  if (!current || !feedbackId.value) return null;
  return current.items.find((item) => item.id === feedbackId.value) ?? null;
});
const remainingCount = computed(
  () => session.value?.items.filter((item) => item.result === null).length ?? 0,
);
/** 服务端以「上一题作答时间（或开局时间）→ 现在」计算本题用时，界面按同一口径展示。 */
const elapsedCurrent = computed(() => {
  const current = session.value;
  if (!current) return 0;
  const previousAt =
    current.items.filter((item) => item.answeredAt).at(-1)?.answeredAt ?? current.createdAt;
  return Math.max(0, Math.round((nowTick.value - Date.parse(previousAt)) / 1000));
});
const hudTimer = computed(() => {
  if (feedbackItem.value) return feedbackItem.value.elapsedSeconds ?? 0;
  return elapsedCurrent.value;
});
const answerOptions: { value: BattleResult; label: string; help: string }[] = [
  {
    value: 'independent',
    label: '独立做对',
    help: '+100 分，连对每次额外 +20（封顶 +80）；已复习题推进复习节点',
  },
  { value: 'hint', label: '借助提示', help: '+50 分，并回流错题本安排下次复习' },
  { value: 'failed', label: '没做出来', help: '0 分，回流错题本并重置复习阶段' },
];
const pendingDescription = computed(() => {
  if (pendingResult.value === 'independent')
    return '提交后计入连对与得分；已复习题会推进复习节点，今日新知题只保留战绩、不加入错题本。';
  if (pendingResult.value === 'hint')
    return '提交后回流错题本：保留当前复习阶段，1 天后再次复习，并写入一条重做记录。';
  if (pendingResult.value === 'failed')
    return '提交后回流错题本：复习阶段重置为 0，1 天后再次复习，并写入一条重做记录。';
  return '';
});

function filterQuery() {
  return {
    count: String(filter.count),
    domain: filter.domain,
    tag: filter.tag,
    includeNew: filter.includeNew ? 'true' : 'false',
    timerEnabled: filter.timerEnabled ? 'true' : 'false',
  };
}
function queryString(extra: Record<string, string> = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...filterQuery(), ...extra }))
    if (value !== '') params.set(key, value);
  return params.toString();
}
function initFilterFromQuery() {
  const query = route.query;
  const count = typeof query.count === 'string' ? Number(query.count) : NaN;
  filter.count = [3, 5, 10].includes(count) ? count : 5;
  filter.domain = typeof query.domain === 'string' ? query.domain : '';
  filter.tag = typeof query.tag === 'string' ? query.tag : '';
  const flag = (value: unknown) =>
    value === undefined ? true : !['false', '0', 'off', 'no'].includes(String(value).toLowerCase());
  filter.includeNew = flag(query.includeNew);
  filter.timerEnabled = flag(query.timerEnabled);
}
function resetFilter() {
  filter.count = 5;
  filter.domain = '';
  filter.tag = '';
  filter.includeNew = true;
  filter.timerEnabled = true;
}

async function loadState(requestedId?: string) {
  const serial = ++loadSerial;
  loading.value = true;
  error.value = '';
  try {
    const qs = queryString(requestedId ? { session: requestedId } : {});
    const next = await api<BattleState>('/training/battle' + (qs ? '?' + qs : ''));
    if (serial !== loadSerial) return;
    state.value = next;
    loaded.value = true;
    if (next.session) {
      feedbackId.value = null;
      pendingResult.value = null;
      selectedReason.value = '';
      reasonDraft.value = '';
      if (route.query.session !== next.session.id)
        void router.replace({ path: '/battle', query: { session: next.session.id } });
    }
  } catch (e) {
    if (serial === loadSerial) error.value = (e as Error).message;
  } finally {
    if (serial === loadSerial) loading.value = false;
  }
}
async function reloadCurrent() {
  const id = typeof route.query.session === 'string' && route.query.session ? route.query.session : undefined;
  await loadState(id);
}
async function refreshPreview() {
  const serial = ++previewSerial;
  try {
    const qs = queryString();
    const next = await api<BattlePreview>('/training/battle/preview' + (qs ? '?' + qs : ''));
    if (serial === previewSerial && state.value && !state.value.session) state.value.preview = next;
  } catch (e) {
    if (serial === previewSerial) error.value = (e as Error).message;
  }
}

function applySessionFilter(current: BattleSessionView) {
  const counts = state.value?.filterOptions.counts ?? [3, 5, 10];
  filter.count = counts.includes(current.requestedCount)
    ? current.requestedCount
    : current.problemCount >= 10
      ? 10
      : current.problemCount >= 5
        ? 5
        : 3;
  filter.domain = current.domain ?? '';
  filter.tag = current.tag ?? '';
  filter.includeNew = current.includeNew;
  filter.timerEnabled = current.timerEnabled;
}

async function startBattle() {
  if (busy.value || !state.value?.preview.selected.length) return;
  busy.value = true;
  busyAction.value = 'start';
  error.value = '';
  try {
    const next = await api<BattleState>('/training/battle', {
      operationId: crypto.randomUUID(),
      count: filter.count,
      domain: filter.domain || null,
      tag: filter.tag || null,
      includeNew: filter.includeNew,
      timerEnabled: filter.timerEnabled,
    });
    state.value = next;
    loaded.value = true;
    feedbackId.value = null;
    pendingResult.value = null;
    selectedReason.value = '';
    reasonDraft.value = '';
    if (next.session && route.query.session !== next.session.id)
      await router.replace({ path: '/battle', query: { session: next.session.id } });
    if (typeof window !== 'undefined') window.scrollTo(0, 0);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
    busyAction.value = '';
  }
}

async function sendCommand(
  payload: {
    action: 'answer' | 'end' | 'timer';
    itemId?: string;
    result?: BattleResult;
    reason?: string | null;
    timerEnabled?: boolean;
  },
  key: string,
) {
  const current = state.value?.session;
  if (!current || busy.value) return null;
  busy.value = true;
  busyAction.value = key;
  error.value = '';
  try {
    const next = await api<BattleState>('/training/battle/' + encodeURIComponent(current.id), {
      handle: state.value?.owner ?? undefined,
      operationId: crypto.randomUUID(),
      revision: current.revision,
      ...payload,
    });
    state.value = next;
    return next;
  } catch (e) {
    const message = (e as Error).message;
    error.value = message;
    // 版本冲突（例如另一标签页已作答）：刷新到服务端最新状态，避免在旧进度上反复失败。
    if (message.includes('刷新')) {
      pendingResult.value = null;
      selectedReason.value = '';
      reasonDraft.value = '';
      feedbackId.value = null;
      try {
        const id = current.id;
        state.value = await api<BattleState>(
          '/training/battle/' + encodeURIComponent(id) + '?' + queryString({ session: id }),
        );
      } catch {
        /* 保留原错误提示，用户可点刷新状态重试 */
      }
    }
    return null;
  } finally {
    busy.value = false;
    busyAction.value = '';
  }
}

function toggleReason(reason: string) {
  selectedReason.value = selectedReason.value === reason ? '' : reason;
  reasonDraft.value = '';
}
function clearReasonChoice() {
  selectedReason.value = '';
}

async function submitAnswer() {
  const target = currentItem.value;
  if (!target || !pendingResult.value) return;
  const result = pendingResult.value;
  const reason =
    result === 'independent' ? null : reasonDraft.value.trim().slice(0, 80) || selectedReason.value || null;
  const next = await sendCommand(
    { action: 'answer', itemId: target.id, result, reason },
    'answer',
  );
  if (!next?.session) return;
  if (next.session.status === 'ended') {
    feedbackId.value = null;
    pendingResult.value = null;
    selectedReason.value = '';
    reasonDraft.value = '';
    if (route.query.session !== next.session.id)
      await router.replace({ path: '/battle', query: { session: next.session.id } });
    if (typeof window !== 'undefined') window.scrollTo(0, 0);
    return;
  }
  feedbackId.value = next.answeredItemId ?? target.id;
  pendingResult.value = null;
  selectedReason.value = '';
  reasonDraft.value = '';
  if (typeof window !== 'undefined') window.scrollTo(0, 0);
}
function nextQuestion() {
  feedbackId.value = null;
  pendingResult.value = null;
  selectedReason.value = '';
  reasonDraft.value = '';
  if (typeof window !== 'undefined') window.scrollTo(0, 0);
}

async function toggleTimer() {
  const current = session.value;
  if (!current || current.status !== 'active' || busy.value) return;
  await sendCommand({ action: 'timer', timerEnabled: !current.timerEnabled }, 'timer');
}

async function endBattle() {
  const current = session.value;
  if (!current || current.status !== 'active' || busy.value) return;
  const count = remainingCount.value;
  const ok = await confirmDialog(
    `提前结束本轮连战？剩余 ${count} 题会保留为未作答，不计入正确率，也不会回流错题本。`,
  );
  if (!ok) return;
  const next = await sendCommand({ action: 'end' }, 'end');
  if (!next?.session) return;
  feedbackId.value = null;
  pendingResult.value = null;
  selectedReason.value = '';
  reasonDraft.value = '';
  if (route.query.session !== next.session.id)
    await router.replace({ path: '/battle', query: { session: next.session.id } });
  if (typeof window !== 'undefined') window.scrollTo(0, 0);
}

async function goLobby() {
  feedbackId.value = null;
  pendingResult.value = null;
  selectedReason.value = '';
  reasonDraft.value = '';
  error.value = '';
  if (route.query.session) await router.push({ path: '/battle' });
  else await loadState(undefined);
}
async function again() {
  const current = session.value;
  feedbackId.value = null;
  pendingResult.value = null;
  selectedReason.value = '';
  reasonDraft.value = '';
  error.value = '';
  if (current) applySessionFilter(current);
  await goLobby();
}
function openRecord(id: string) {
  if (id === session.value?.id) return;
  void router.push({ path: '/battle', query: { session: id } });
}

function safeName(value: string) {
  return (value || '综合连战').replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 30);
}
async function saveCard() {
  const current = session.value;
  if (!current || busy.value) return;
  busy.value = true;
  busyAction.value = 'card';
  error.value = '';
  try {
    const ended = new Date(current.endedAt ?? current.updatedAt);
    const stamp = `${ended.getFullYear()}-${String(ended.getMonth() + 1).padStart(2, '0')}-${String(
      ended.getDate(),
    ).padStart(2, '0')}`;
    const input: BattleCardInput = {
      theme: current.theme,
      dateText: fullDate(current.endedAt ?? current.updatedAt),
      handle: current.handleLabel,
      score: current.score,
      accuracy: current.accuracy,
      durationSeconds: current.durationSeconds,
      maxStreak: current.maxStreak,
      answered: current.answeredCount,
      questions: current.problemCount,
      independent: current.independent,
      hint: current.hint,
      failed: current.failed,
      unanswered: current.unanswered,
      knowledgePoints: current.knowledgePoints,
      fileName: `连战结算-${safeName(current.theme)}-${stamp}.png`,
    };
    await downloadBattleCard(input);
    notify('结算卡已保存为图片');
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
    busyAction.value = '';
  }
}

onMounted(() => {
  initFilterFromQuery();
  ticker = setInterval(() => {
    nowTick.value = Date.now();
  }, 1000);
  const initial = typeof route.query.session === 'string' && route.query.session ? route.query.session : undefined;
  void loadState(initial);
});
onBeforeUnmount(() => {
  clearInterval(ticker);
  clearTimeout(previewTimer);
});

watch(
  () => route.query.session,
  (value) => {
    if (route.path !== '/battle') return;
    const id = typeof value === 'string' && value ? value : undefined;
    if (id && state.value?.session?.id === id) return;
    feedbackId.value = null;
    pendingResult.value = null;
    selectedReason.value = '';
    reasonDraft.value = '';
    void loadState(id);
  },
);
watch(
  () => ({ ...filter }),
  () => {
    if (phase.value !== 'lobby') return;
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      void refreshPreview();
    }, 180);
  },
);
watch(dataRevision, () => {
  if (busy.value || !loaded.value) return;
  const id = state.value?.session?.id;
  const keepFeedback = feedbackId.value;
  void (async () => {
    try {
      const qs = queryString(id ? { session: id } : {});
      const next = await api<BattleState>('/training/battle' + (qs ? '?' + qs : ''));
      if (busy.value) return;
      state.value = next;
      if (keepFeedback && next.session?.items.some((item) => item.id === keepFeedback && item.result !== null))
        feedbackId.value = keepFeedback;
      else feedbackId.value = null;
    } catch {
      /* 后台静默刷新失败不打断当前画面 */
    }
  })();
});
</script>

<template>
  <div class="battle-page">
    <div v-if="!loaded && loading" class="battle-card battle-loading" role="status">
      正在读取连战…
    </div>
    <div v-else-if="!loaded && error" class="battle-card battle-fatal" role="alert">
      <h1>连战</h1>
      <p>连战读取失败：{{ error }}</p>
      <div class="battle-actions">
        <button type="button" class="button" @click="reloadCurrent">重试</button>
        <button type="button" class="button" @click="goLobby">回到连战首页</button>
        <RouterLink to="/problems" class="button">查看错题库</RouterLink>
      </div>
    </div>

    <template v-else-if="state">
      <header class="battle-hero">
        <div class="battle-hero__titles">
          <p class="battle-kicker">单人连续挑战</p>
          <h1>连战</h1>
          <p class="battle-hero__sub">
            <template v-if="phase === 'lobby'">
              从错题本与今日题单出题，逐题自评，结果回流错题本与今日完成度。
            </template>
            <template v-else-if="phase === 'playing' && session">
              {{ session.theme }} · 已答 {{ session.answeredCount }}/{{ session.problemCount }} 题
            </template>
            <template v-else-if="phase === 'result' && session">
              {{ session.theme }} · 本轮结算
            </template>
          </p>
        </div>
        <nav class="battle-hero__links" aria-label="连战相关入口">
          <RouterLink to="/problems" class="battle-pill-link">错题库</RouterLink>
          <RouterLink to="/today" class="battle-pill-link">今日训练</RouterLink>
        </nav>
      </header>

      <div v-if="error" class="battle-error" role="alert">
        <span>{{ error }}</span>
        <button type="button" class="button small" @click="reloadCurrent">刷新状态</button>
      </div>

      <!-- 选局：配置题量/领域/标签/新知/计时，并展示真实候选题预览 -->
      <template v-if="phase === 'lobby'">
        <section class="battle-card battle-setup" aria-label="连战选局">
          <div class="battle-setup__head">
            <div>
              <h2>选一局</h2>
              <p class="battle-muted">
                默认 5 题：优先到期复习，其次待复盘错题，再是复习中错题，可补充今日新知。
              </p>
            </div>
            <span v-if="state.ownerLabel" class="battle-owner">{{ state.ownerLabel }}</span>
          </div>

          <div class="battle-field">
            <span class="battle-field__label">题量</span>
            <div class="battle-chip-row" role="group" aria-label="题量">
              <button
                v-for="count in countOptions"
                :key="count"
                type="button"
                class="battle-chip"
                :class="{ 'is-active': filter.count === count }"
                :aria-pressed="filter.count === count"
                @click="filter.count = count"
              >
                {{ count }} 题
              </button>
            </div>
          </div>

          <div class="battle-field-grid">
            <label class="battle-select">
              <span>领域</span>
              <select v-model="filter.domain" aria-label="筛选领域">
                <option value="">全部领域</option>
                <option v-for="domain in state.filterOptions.domains" :key="domain" :value="domain">
                  {{ domain }}
                </option>
              </select>
            </label>
            <label class="battle-select">
              <span>标签 / 主题</span>
              <select v-model="filter.tag" aria-label="筛选标签或主题">
                <option value="">全部标签</option>
                <option v-for="tag in state.filterOptions.tags" :key="tag" :value="tag">
                  {{ tag }}
                </option>
              </select>
            </label>
          </div>

          <div class="battle-chip-row" role="group" aria-label="选局选项">
            <button
              type="button"
              class="battle-toggle"
              :class="{ 'is-on': filter.includeNew }"
              :aria-pressed="filter.includeNew"
              @click="filter.includeNew = !filter.includeNew"
            >
              补充今日新知
            </button>
            <button
              type="button"
              class="battle-toggle"
              :class="{ 'is-on': filter.timerEnabled }"
              :aria-pressed="filter.timerEnabled"
              @click="filter.timerEnabled = !filter.timerEnabled"
            >
              答题显示计时
            </button>
          </div>

          <div v-if="preview" class="battle-preview">
            <div class="battle-preview__head">
              <h3>本局预览</h3>
              <span>可用 {{ preview.available }} 题 · 将出 {{ preview.selected.length }} 题</span>
            </div>
            <div class="battle-source-chips" aria-label="题目来源统计">
              <span class="battle-source is-due">到期复习 {{ preview.groups.due }}</span>
              <span class="battle-source is-pending">待复盘错题 {{ preview.groups.pending }}</span>
              <span class="battle-source is-review">复习中错题 {{ preview.groups.review }}</span>
              <span class="battle-source is-new">今日新知 {{ preview.groups.new }}</span>
            </div>
            <p v-if="preview.shortage" class="battle-warn">{{ preview.shortage }}</p>

            <div v-if="preview.emptyReason" class="battle-empty" role="status">
              <strong>{{ preview.message }}</strong>
              <div class="battle-empty__links">
                <template v-if="preview.emptyReason === 'no_owner'">
                  <RouterLink class="button small" :to="preview.hints.accounts">去绑定账号</RouterLink>
                </template>
                <template v-else>
                  <RouterLink
                    v-if="preview.emptyReason === 'no_problem'"
                    class="button small"
                    :to="preview.hints.sync"
                  >
                    去同步数据
                  </RouterLink>
                  <RouterLink class="button small" :to="preview.hints.today">去今日训练</RouterLink>
                  <button
                    v-if="preview.emptyReason === 'filtered'"
                    type="button"
                    class="button small"
                    @click="resetFilter"
                  >
                    放宽筛选
                  </button>
                </template>
                <RouterLink class="button small" :to="preview.hints.problems">查看错题库</RouterLink>
              </div>
            </div>
            <ol v-else-if="preview.selected.length" class="battle-preview__list">
              <li v-for="(item, index) in preview.selected" :key="item.key">
                <span class="battle-preview__index">{{ index + 1 }}</span>
                <div class="battle-preview__body">
                  <RouterLink :to="item.detailHref" class="battle-preview__name">
                    {{ item.name }}
                  </RouterLink>
                  <div class="battle-preview__meta">
                    <span class="battle-chip-mini">{{ item.originLabel }}</span>
                    <span>{{ item.sourceLabel }}</span>
                    <span v-if="item.rating">难度 {{ item.rating }}</span>
                    <span v-for="tag in item.tags.slice(0, 3)" :key="tag" class="battle-tag">
                      {{ tag }}
                    </span>
                  </div>
                </div>
              </li>
            </ol>
          </div>

          <div class="battle-actions">
            <button
              type="button"
              class="cta"
              :disabled="busy || !preview?.selected.length"
              @click="startBattle"
            >
              <Flag :size="15" aria-hidden="true" />
              {{
                busy && busyAction === 'start'
                  ? '正在开局…'
                  : `开始连战${preview?.selected.length ? '（' + preview.selected.length + ' 题）' : ''}`
              }}
            </button>
            <RouterLink to="/problems" class="button">查看错题库</RouterLink>
          </div>
          <p class="battle-note">
            本仓库没有内置判题器：作答结果由你按真实情况自评。独立做对 / 借助提示 / 没做出来会分别回流复习计划与错题本；未作答不回流。
          </p>
        </section>

        <section v-if="state.history.length" class="battle-card battle-history" aria-label="最近连战">
          <header class="battle-section-head">
            <h2>最近连战</h2>
            <span>共 {{ state.history.length }} 场</span>
          </header>
          <ul class="battle-records">
            <li v-for="record in state.history" :key="record.id">
              <button type="button" class="battle-record" @click="openRecord(record.id)">
                <span class="battle-record__main">
                  <strong>{{ record.theme }}</strong>
                  <span class="battle-record__meta">
                    {{ record.status === 'active' ? '进行中' : '已结束' }} ·
                    {{ fullDate(record.endedAt ?? record.createdAt) }} ·
                    {{ record.answeredCount }}/{{ record.problemCount }} 题 · 得分 {{ record.score }} ·
                    正确率 {{ record.accuracy }}% · 连对 {{ record.maxStreak }}
                  </span>
                </span>
                <ChevronRight :size="16" aria-hidden="true" />
              </button>
            </li>
          </ul>
        </section>
      </template>

      <!-- 进行中：一题一屏，自评作答；提交后先展示本题判定与讲解，再进入下一题 -->
      <template v-else-if="phase === 'playing' && session">
        <section class="battle-hud" aria-label="连战进度">
          <div class="battle-hud__stat">
            <span>得分</span>
            <strong>{{ session.stats.score }}</strong>
          </div>
          <div class="battle-hud__stat">
            <span>连对</span>
            <strong>{{ session.stats.currentStreak }}</strong>
            <small>最高 {{ session.stats.maxStreak }}</small>
          </div>
          <div class="battle-hud__stat">
            <span>进度</span>
            <strong>{{ session.answeredCount }}/{{ session.problemCount }}</strong>
          </div>
          <div class="battle-hud__stat">
            <span>计时</span>
            <strong>{{ session.timerEnabled ? formatBattleDuration(hudTimer) : '关闭' }}</strong>
          </div>
        </section>
        <div class="battle-hud__tools">
          <div
            class="battle-progress"
            role="progressbar"
            :aria-valuenow="session.answeredCount"
            aria-valuemin="0"
            :aria-valuemax="session.problemCount"
            aria-label="连战进度"
          >
            <span
              v-for="item in session.items"
              :key="item.id"
              :class="[
                'battle-progress__seg',
                item.result
                  ? 'is-' + item.result
                  : item.isCurrent
                    ? 'is-current'
                    : '',
              ]"
            ></span>
          </div>
          <button
            type="button"
            class="battle-timer-toggle"
            :aria-pressed="session.timerEnabled"
            :disabled="busy"
            @click="toggleTimer"
          >
            <Clock3 :size="13" aria-hidden="true" />
            {{ session.timerEnabled ? '关闭计时' : '开启计时' }}
          </button>
        </div>

        <section v-if="feedbackItem" class="battle-card battle-feedback" aria-label="作答反馈" data-testid="battle-feedback">
          <header class="battle-feedback__head">
            <span class="battle-result-badge" :class="feedbackItem.result ? 'is-' + feedbackItem.result : ''">
              {{ feedbackItem.resultLabel ?? '已作答' }}
            </span>
            <div>
              <h2>{{ feedbackItem.problem.name }}</h2>
              <p class="battle-muted">
                第 {{ feedbackItem.index + 1 }} 题 · {{ feedbackItem.originLabel }} ·
                {{ feedbackItem.sourceLabel }}
                <template v-if="feedbackItem.elapsedSeconds !== null">
                  · 用时 {{ formatBattleDuration(feedbackItem.elapsedSeconds) }}
                </template>
              </p>
            </div>
          </header>
          <p v-if="feedbackItem.feedback" class="battle-feedback__summary">
            {{ feedbackItem.feedback.summary }}
          </p>
          <p v-if="feedbackItem.reason" class="battle-feedback__reason">
            记录错因：{{ feedbackItem.reason }}
          </p>
          <BattleExplanation :item="feedbackItem" />
          <div class="battle-actions">
            <button type="button" class="cta" :disabled="busy" @click="nextQuestion">
              下一题
              <ArrowRight :size="15" aria-hidden="true" />
            </button>
            <RouterLink :to="feedbackItem.detailHref" class="button" @click="nextQuestion">
              题目详情
            </RouterLink>
            <RouterLink :to="feedbackItem.assistantHref" class="button" @click="nextQuestion">
              解题助手
            </RouterLink>
          </div>
        </section>

        <section v-else-if="currentItem" class="battle-card battle-question" aria-label="当前题目" data-testid="battle-question">
          <div class="battle-question__meta">
            <span class="battle-q-index">第 {{ currentItem.index + 1 }} / {{ session.problemCount }} 题</span>
            <span class="battle-chip-mini">{{ currentItem.originLabel }}</span>
            <span class="battle-chip-mini">{{ currentItem.sourceLabel }}</span>
            <span v-if="currentItem.problem.rating" class="battle-chip-mini">
              难度 {{ currentItem.problem.rating }}
            </span>
          </div>
          <h2 class="battle-question__title">{{ currentItem.problem.name }}</h2>
          <div class="battle-question__tags">
            <span class="battle-tag">
              {{ currentItem.problem.contestId ? currentItem.problem.contestId + ':' : '' }}{{ currentItem.problem.index }}
            </span>
            <span v-for="tag in currentItem.problem.tags" :key="tag" class="battle-tag">{{ tag }}</span>
          </div>

          <div class="battle-question__statement">
            <p>
              本题来自 {{ currentItem.sourceLabel }}，仓库未收录题面正文。请打开原题阅读完整题意并完成作答，再回到这里按真实情况自评。
            </p>
            <div class="battle-question__links">
              <a
                class="button small"
                :href="currentItem.problem.url"
                target="_blank"
                rel="noopener noreferrer"
              >
                打开原题页
                <ExternalLink :size="13" aria-hidden="true" />
              </a>
              <RouterLink class="button small" :to="currentItem.detailHref">题目详情</RouterLink>
              <RouterLink class="button small" :to="currentItem.assistantHref">解题助手</RouterLink>
            </div>
          </div>

          <div class="battle-answer" role="radiogroup" aria-label="本题作答结果">
            <h3>这道题你做得怎么样？</h3>
            <p class="battle-muted">没有自动判题：按真实情况自评，结果会写入复习计划与今日完成度。</p>
            <button
              v-for="option in answerOptions"
              :key="option.value"
              type="button"
              role="radio"
              :aria-checked="pendingResult === option.value"
              class="battle-option"
              :class="['is-' + option.value, { 'is-selected': pendingResult === option.value }]"
              :disabled="busy"
              @click="pendingResult = option.value"
            >
              <span class="battle-option__dot" aria-hidden="true"></span>
              <span class="battle-option__body">
                <strong>{{ option.label }}</strong>
                <small>{{ option.help }}</small>
              </span>
            </button>

            <div v-if="pendingResult && pendingResult !== 'independent'" class="battle-reasons">
              <span class="battle-reasons__label">错因（可选，单选）</span>
              <div class="battle-chip-row">
                <button
                  v-for="reason in reasonOptions"
                  :key="reason"
                  type="button"
                  class="battle-chip"
                  :class="{ 'is-active': selectedReason === reason }"
                  :aria-pressed="selectedReason === reason"
                  @click="toggleReason(reason)"
                >
                  {{ reason }}
                </button>
              </div>
              <input
                v-model="reasonDraft"
                type="text"
                maxlength="80"
                placeholder="或补充其他错因（最多 80 字）"
                aria-label="补充错因"
                @input="clearReasonChoice"
              />
            </div>

            <p v-if="pendingResult" class="battle-answer__hint">{{ pendingDescription }}</p>
            <button
              type="button"
              class="cta"
              :disabled="busy || !pendingResult"
              @click="submitAnswer"
            >
              <CheckCircle2 :size="15" aria-hidden="true" />
              {{ busy && busyAction === 'answer' ? '正在提交…' : '提交作答' }}
            </button>
          </div>

          <footer class="battle-question__foot">
            <button type="button" class="battle-end" :disabled="busy" @click="endBattle">
              <Flag :size="13" aria-hidden="true" />
              提前结束本局
            </button>
            <span v-if="!session.timerEnabled" class="battle-muted">
              计时显示已关闭；用时仍按真实作答间隔记录。
            </span>
          </footer>
        </section>

        <div v-else class="battle-card battle-loading" role="status">
          当前没有待作答题目；请刷新状态。
          <button type="button" class="button small" @click="reloadCurrent">
            <RefreshCw :size="13" aria-hidden="true" />
            刷新
          </button>
        </div>
      </template>

      <!-- 结算：可保存的结算卡 + 逐题明细（含判定、回流说明与简要讲解） -->
      <template v-else-if="phase === 'result' && session">
        <section class="battle-result-card" aria-label="连战结算" data-testid="battle-result-card">
          <header class="battle-result-card__head">
            <span class="battle-result-card__badge">连战结算</span>
            <span class="battle-result-card__brand">回解 · BATTLE</span>
          </header>
          <h2 class="battle-result-card__theme">{{ session.theme }}</h2>
          <p class="battle-result-card__meta">
            {{ session.handleLabel }} · {{ fullDate(session.endedAt ?? session.updatedAt) }}
            <template v-if="session.unanswered"> · 提前结束（未作答 {{ session.unanswered }} 题）</template>
          </p>
          <div class="battle-result-card__hero">
            <div class="battle-result-card__score">
              <span>得分</span>
              <strong>{{ session.score }}</strong>
              <small>正确率 {{ session.accuracy }}%</small>
            </div>
            <dl class="battle-result-card__stats">
              <div>
                <dt>用时</dt>
                <dd>{{ formatBattleDuration(session.durationSeconds) }}</dd>
              </div>
              <div>
                <dt>连对最高</dt>
                <dd>{{ session.maxStreak }}</dd>
              </div>
              <div>
                <dt>已答</dt>
                <dd>{{ session.answeredCount }}/{{ session.problemCount }}</dd>
              </div>
              <div>
                <dt>独立做对</dt>
                <dd>{{ session.independent }}</dd>
              </div>
              <div>
                <dt>借助提示</dt>
                <dd>{{ session.hint }}</dd>
              </div>
              <div>
                <dt>没做出来</dt>
                <dd>{{ session.failed }}</dd>
              </div>
            </dl>
          </div>
          <div class="battle-result-card__kp">
            <span>涉及知识点</span>
            <div class="battle-chip-row">
              <span v-for="point in session.knowledgePoints" :key="point" class="battle-tag">
                {{ point }}
              </span>
              <span v-if="!session.knowledgePoints.length" class="battle-muted">暂未沉淀知识点标签</span>
            </div>
          </div>
          <div class="battle-actions">
            <button type="button" class="cta" :disabled="busy" @click="saveCard">
              <ImageDown :size="15" aria-hidden="true" />
              {{ busy && busyAction === 'card' ? '正在生成…' : '保存结算卡' }}
            </button>
            <button type="button" class="button" :disabled="loading" @click="again">再开一局</button>
            <RouterLink to="/problems" class="button">查看错题库</RouterLink>
            <RouterLink to="/today" class="button">去今日训练</RouterLink>
          </div>
          <p class="battle-note">
            正确率 =（独立做对 + 借助提示）/ 已作答；提前结束未作答的题不计入正确率，也不回流错题本。结算卡为 1080×560 PNG，可保存分享。
          </p>
        </section>

        <section class="battle-card battle-result-detail" aria-label="本轮题目明细">
          <header class="battle-section-head">
            <h2>本轮题目</h2>
            <span>{{ session.answeredCount }}/{{ session.problemCount }} 已答 · {{ session.unanswered }} 未答</span>
          </header>
          <ol class="battle-result-items">
            <li v-for="item in session.items" :key="item.id">
              <details class="battle-result-item">
                <summary>
                  <span class="battle-result-item__index">{{ item.index + 1 }}</span>
                  <span class="battle-result-item__name">{{ item.problem.name }}</span>
                  <span
                    v-if="item.resultLabel"
                    class="battle-result-badge"
                    :class="item.result ? 'is-' + item.result : ''"
                  >
                    {{ item.resultLabel }}
                  </span>
                  <span v-else class="battle-result-badge is-unanswered">未作答</span>
                  <span v-if="item.elapsedSeconds !== null" class="battle-result-item__time">
                    {{ formatBattleDuration(item.elapsedSeconds) }}
                  </span>
                </summary>
                <div class="battle-result-item__body">
                  <p class="battle-muted">
                    {{ item.originLabel }} · {{ item.sourceLabel }}
                    <template v-if="item.problem.rating"> · 难度 {{ item.problem.rating }}</template>
                    <template v-if="item.reason"> · 错因：{{ item.reason }}</template>
                  </p>
                  <p v-if="item.feedback" class="battle-feedback__summary">
                    {{ item.feedback.summary }}
                  </p>
                  <p v-else-if="!item.result" class="battle-muted">
                    未作答：提前结束保留为空，不计入正确率，也不会回流错题本。
                  </p>
                  <BattleExplanation v-if="item.result" :item="item" show-links />
                  <div v-else class="battle-explain__links">
                    <RouterLink :to="item.detailHref" class="agent-action">查看题目详情 →</RouterLink>
                    <RouterLink :to="item.assistantHref" class="agent-action">打开解题助手 →</RouterLink>
                    <a
                      :href="item.problem.url"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="agent-action"
                    >
                      打开原题 ↗
                    </a>
                  </div>
                </div>
              </details>
            </li>
          </ol>
        </section>
      </template>
    </template>
  </div>
</template>

<style scoped>
.battle-page {
  width: 100%;
  max-width: 900px;
  margin: 0 auto;
  display: grid;
  gap: 12px;
  color: var(--ink);
}
.battle-card {
  border: 1px solid var(--home-card-border);
  border-radius: 22px;
  background-color: var(--paper);
  background-image: var(--home-card-face);
  box-shadow: var(--home-card-shadow);
  padding: 16px 18px;
  color: var(--ink);
}
.battle-loading,
.battle-fatal {
  display: grid;
  gap: 10px;
  place-items: start;
  color: var(--muted);
  font-size: var(--text-sm);
}
.battle-fatal h1 {
  margin: 0;
  font-family: inherit;
  font-size: 24px;
  color: var(--ink);
}
.battle-fatal p {
  margin: 0;
  line-height: 1.6;
}
.battle-hero {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 4px 0;
}
.battle-hero__titles {
  min-width: 0;
  display: grid;
  gap: 3px;
}
.battle-kicker {
  margin: 0;
  color: var(--highlight);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.08em;
}
.battle-hero h1 {
  margin: 0;
  font-family: inherit;
  font-size: clamp(24px, 2.4vw, 30px);
  font-weight: 750;
  letter-spacing: -0.02em;
  line-height: 1.2;
  color: var(--ink);
}
.battle-hero__sub {
  margin: 0;
  color: var(--muted);
  font-size: var(--text-xs);
  line-height: 1.5;
}
.battle-hero__links {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
  flex: none;
}
.battle-pill-link {
  display: inline-flex;
  align-items: center;
  min-height: 30px;
  padding: 4px 11px;
  border: 1px solid var(--home-chip-border);
  border-radius: 999px;
  background: var(--home-chip-bg);
  color: var(--muted);
  font-size: var(--text-xs);
  font-weight: 600;
  white-space: nowrap;
  transition:
    color var(--motion-fast) var(--motion-out),
    border-color var(--motion-fast) var(--motion-out);
}
.battle-pill-link:hover {
  color: var(--highlight);
  border-color: var(--highlight);
}
.battle-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 9px 12px;
  border: 1px solid color-mix(in srgb, var(--danger) 36%, transparent);
  border-radius: 12px;
  background: var(--danger-soft);
  color: var(--danger);
  font-size: var(--text-xs);
  line-height: 1.5;
}
.battle-setup {
  display: grid;
  gap: 12px;
}
.battle-setup__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}
.battle-setup__head h2,
.battle-section-head h2 {
  margin: 0;
  font-family: inherit;
  font-size: var(--text-base);
  font-weight: 700;
  line-height: 1.4;
  color: var(--ink);
}
.battle-setup__head p {
  margin-top: 3px;
}
.battle-owner {
  flex: none;
  padding: 3px 9px;
  border: 1px solid var(--home-chip-border);
  border-radius: 999px;
  color: var(--muted);
  font-size: 10.5px;
  white-space: nowrap;
}
.battle-muted {
  margin: 0;
  color: var(--muted);
  font-size: var(--text-xs);
  line-height: 1.55;
}
.battle-field {
  display: grid;
  gap: 6px;
}
.battle-field__label,
.battle-select > span {
  color: var(--muted);
  font-size: 10.5px;
  font-weight: 600;
}
.battle-chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}
.battle-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 30px;
  padding: 4px 12px;
  border: 1px solid var(--home-chip-border);
  border-radius: 999px;
  background: var(--home-chip-bg);
  color: var(--muted);
  font-size: var(--text-xs);
  font-weight: 500;
  line-height: 1.4;
  cursor: pointer;
  transition:
    background var(--motion-fast) var(--motion-out),
    border-color var(--motion-fast) var(--motion-out),
    color var(--motion-fast) var(--motion-out);
}
.battle-chip:hover {
  border-color: color-mix(in srgb, var(--highlight) 45%, var(--home-chip-border));
  color: var(--ink);
}
.battle-chip.is-active {
  border-color: var(--highlight);
  background: var(--home-highlight-soft);
  color: var(--highlight);
  font-weight: 650;
}
.battle-toggle {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 30px;
  padding: 4px 12px;
  border: 1px solid var(--home-chip-border);
  border-radius: 999px;
  background: var(--home-chip-bg);
  color: var(--muted);
  font-size: var(--text-xs);
  font-weight: 500;
  cursor: pointer;
}
.battle-toggle::before {
  content: '';
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--line);
}
.battle-toggle.is-on {
  border-color: color-mix(in srgb, var(--highlight) 45%, var(--home-chip-border));
  background: var(--home-highlight-soft);
  color: var(--highlight);
  font-weight: 600;
}
.battle-toggle.is-on::before {
  background: var(--highlight);
}
.battle-field-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.battle-select {
  display: grid;
  gap: 5px;
  margin: 0;
  font-size: var(--text-xs);
  font-weight: 600;
}
.battle-select select {
  width: 100%;
  min-height: 38px;
  padding: 7px 10px;
  border: 1px solid var(--home-card-border);
  border-radius: 10px;
  background: var(--home-composer-bg);
  color: var(--ink);
  font-size: 12.5px;
  font-weight: 500;
}
.battle-preview {
  display: grid;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--home-card-border);
  border-radius: 16px;
  background: color-mix(in srgb, var(--home-surface-dim) 60%, transparent);
}
.battle-preview__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.battle-preview__head h3 {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 650;
  color: var(--ink);
}
.battle-preview__head span {
  color: var(--muted);
  font-size: var(--text-xs);
}
.battle-source-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.battle-source {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1.6;
  border: 1px solid transparent;
}
.battle-source.is-due {
  background: var(--home-highlight-soft);
  color: var(--highlight);
}
.battle-source.is-pending {
  background: var(--reward-soft);
  color: var(--reward);
}
.battle-source.is-review,
.battle-source.is-new {
  background: color-mix(in srgb, var(--home-chip-bg) 70%, transparent);
  border-color: var(--home-chip-border);
  color: var(--muted);
}
.battle-warn {
  margin: 0;
  padding: 7px 10px;
  border-radius: 9px;
  background: var(--reward-soft);
  color: var(--reward);
  font-size: var(--text-xs);
  line-height: 1.5;
}
.battle-empty {
  display: grid;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--home-card-border);
  border-radius: 12px;
  background: var(--home-chip-bg);
}
.battle-empty strong {
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.55;
  color: var(--ink);
}
.battle-empty__links {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.battle-preview__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
}
.battle-preview__list li {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  min-width: 0;
}
.battle-preview__index {
  flex: none;
  width: 20px;
  height: 20px;
  margin-top: 1px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--home-highlight-soft);
  color: var(--highlight);
  font-size: 10.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.battle-preview__body {
  min-width: 0;
  display: grid;
  gap: 3px;
}
.battle-preview__name {
  color: var(--ink);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.battle-preview__name:hover {
  color: var(--highlight);
}
.battle-preview__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  color: var(--muted);
  font-size: 10.5px;
  line-height: 1.5;
}
.battle-chip-mini {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border: 1px solid var(--home-chip-border);
  border-radius: 999px;
  background: var(--home-chip-bg);
  color: var(--muted);
  font-size: 10px;
  font-weight: 600;
  line-height: 1.6;
  white-space: nowrap;
}
.battle-tag {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--home-surface-dim) 85%, transparent);
  color: var(--muted);
  font-size: 10px;
  line-height: 1.6;
  white-space: nowrap;
}
.battle-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.battle-actions .cta {
  min-height: 40px;
  padding: 9px 18px;
  border-radius: 12px;
  font-size: 13px;
}
.battle-actions .button {
  min-height: 38px;
  padding: 8px 13px;
  border-radius: 11px;
  font-size: var(--text-xs);
}
.battle-note {
  margin: 0;
  color: var(--muted);
  font-size: 10.5px;
  line-height: 1.65;
}
.battle-history {
  display: grid;
  gap: 4px;
}
.battle-section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 4px;
}
.battle-section-head > span {
  color: var(--muted);
  font-size: var(--text-xs);
}
.battle-records {
  list-style: none;
  margin: 0;
  padding: 0;
}
.battle-records li + li {
  border-top: 1px solid color-mix(in srgb, var(--home-card-border) 70%, transparent);
}
.battle-record {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--ink);
  text-align: left;
  min-height: 0;
}
.battle-record:hover {
  background: transparent;
  color: var(--highlight);
}
.battle-record__main {
  min-width: 0;
  display: grid;
  gap: 2px;
}
.battle-record__main strong {
  font-size: 13px;
  font-weight: 650;
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.battle-record__meta {
  color: var(--muted);
  font-size: 10.5px;
  line-height: 1.5;
}

/* 进行中 HUD 与题目卡 */
.battle-hud {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 7px;
}
.battle-hud__stat {
  display: grid;
  gap: 1px;
  padding: 8px 10px;
  border: 1px solid var(--home-card-border);
  border-radius: 14px;
  background-color: var(--paper);
  background-image: var(--home-card-face);
  box-shadow: var(--home-card-shadow);
  min-width: 0;
}
.battle-hud__stat span {
  color: var(--muted);
  font-size: 10px;
  line-height: 1.3;
}
.battle-hud__stat strong {
  font-size: 17px;
  font-weight: 700;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.battle-hud__stat small {
  color: var(--muted);
  font-size: 9.5px;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
}
.battle-hud__tools {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 2px;
}
.battle-progress {
  flex: 1;
  min-width: 60px;
  display: flex;
  gap: 3px;
}
.battle-progress__seg {
  flex: 1;
  height: 6px;
  border-radius: 999px;
  background: var(--home-ring-track);
  transition: background var(--motion-standard) var(--motion-out);
}
.battle-progress__seg.is-current {
  background: color-mix(in srgb, var(--highlight) 45%, var(--home-ring-track));
}
.battle-progress__seg.is-independent {
  background: var(--highlight);
}
.battle-progress__seg.is-hint {
  background: var(--reward);
}
.battle-progress__seg.is-failed {
  background: var(--danger);
}
.battle-timer-toggle {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 28px;
  padding: 3px 9px;
  border: 1px solid var(--home-chip-border);
  border-radius: 999px;
  background: var(--home-chip-bg);
  color: var(--muted);
  font-size: 10.5px;
  font-weight: 600;
  white-space: nowrap;
}
.battle-timer-toggle:hover {
  color: var(--highlight);
  border-color: var(--highlight);
}
.battle-question {
  display: grid;
  gap: 8px;
}
.battle-question__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 6px;
}
.battle-q-index {
  color: var(--highlight);
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.battle-question__title {
  margin: 2px 0 0;
  font-family: inherit;
  font-size: clamp(20px, 2.6vw, 25px);
  font-weight: 750;
  letter-spacing: -0.015em;
  line-height: 1.3;
  color: var(--ink);
  overflow-wrap: anywhere;
}
.battle-question__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.battle-question__statement {
  display: grid;
  gap: 8px;
  margin-top: 4px;
  padding: 11px 12px;
  border: 1px solid var(--home-card-border);
  border-radius: 14px;
  background: color-mix(in srgb, var(--home-surface-dim) 65%, transparent);
}
.battle-question__statement p {
  margin: 0;
  color: color-mix(in srgb, var(--ink) 74%, var(--muted));
  font-size: var(--text-xs);
  line-height: 1.65;
}
.battle-question__links {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.battle-question__links .button.small,
.battle-empty__links .button.small,
.battle-error .button.small {
  min-height: 32px;
  padding: 5px 10px;
  border-radius: 9px;
  font-size: 11px;
}
.battle-answer {
  display: grid;
  gap: 8px;
  margin-top: 8px;
}
.battle-answer h3 {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 650;
  color: var(--ink);
}
.battle-option {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 10px;
  min-height: 54px;
  padding: 9px 12px;
  border: 1px solid var(--home-card-border);
  border-radius: 14px;
  background: var(--home-chip-bg);
  color: var(--ink);
  text-align: left;
  cursor: pointer;
  transition:
    border-color var(--motion-fast) var(--motion-out),
    background var(--motion-fast) var(--motion-out);
}
.battle-option:hover {
  border-color: color-mix(in srgb, var(--highlight) 45%, var(--home-card-border));
  background: var(--home-chip-bg);
}
.battle-option__dot {
  flex: none;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  border: 1.5px solid var(--line);
  display: grid;
  place-items: center;
}
.battle-option__dot::after {
  content: '';
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: transparent;
}
.battle-option__body {
  min-width: 0;
  display: grid;
  gap: 2px;
}
.battle-option__body strong {
  font-size: 13px;
  font-weight: 650;
  line-height: 1.35;
  color: var(--ink);
}
.battle-option__body small {
  color: var(--muted);
  font-size: 10.5px;
  line-height: 1.45;
}
.battle-option.is-independent.is-selected {
  border-color: var(--highlight);
  background: var(--home-highlight-soft);
}
.battle-option.is-independent.is-selected .battle-option__dot {
  border-color: var(--highlight);
}
.battle-option.is-independent.is-selected .battle-option__dot::after {
  background: var(--highlight);
}
.battle-option.is-hint.is-selected {
  border-color: var(--reward);
  background: var(--reward-soft);
}
.battle-option.is-hint.is-selected .battle-option__dot {
  border-color: var(--reward);
}
.battle-option.is-hint.is-selected .battle-option__dot::after {
  background: var(--reward);
}
.battle-option.is-failed.is-selected {
  border-color: var(--danger);
  background: var(--danger-soft);
}
.battle-option.is-failed.is-selected .battle-option__dot {
  border-color: var(--danger);
}
.battle-option.is-failed.is-selected .battle-option__dot::after {
  background: var(--danger);
}
.battle-reasons {
  display: grid;
  gap: 7px;
  padding: 10px 12px;
  border: 1px solid var(--home-card-border);
  border-radius: 13px;
  background: color-mix(in srgb, var(--home-surface-dim) 55%, transparent);
}
.battle-reasons__label {
  color: var(--muted);
  font-size: 10.5px;
  font-weight: 600;
}
.battle-reasons input {
  width: 100%;
  padding: 7px 10px;
  border: 1px solid var(--home-card-border);
  border-radius: 9px;
  background: var(--home-composer-bg);
  color: var(--ink);
  font-size: var(--text-xs);
  font-weight: 400;
}
.battle-answer__hint {
  margin: 0;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.6;
}
.battle-answer .cta {
  width: 100%;
  min-height: 42px;
  border-radius: 12px;
  font-size: 13px;
}
.battle-question__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 4px;
  padding-top: 10px;
  border-top: 1px solid color-mix(in srgb, var(--home-card-border) 70%, transparent);
}
.battle-end {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 0;
  padding: 4px 0;
  border: 0;
  background: transparent;
  color: var(--muted);
  font-size: var(--text-xs);
  font-weight: 500;
}
.battle-end:hover {
  background: transparent;
  color: var(--danger);
}

/* 作答反馈 */
.battle-feedback {
  display: grid;
  gap: 8px;
}
.battle-feedback__head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}
.battle-feedback__head h2 {
  margin: 0 0 2px;
  font-family: inherit;
  font-size: 17px;
  font-weight: 700;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.battle-result-badge {
  flex: none;
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  line-height: 1.6;
  white-space: nowrap;
  background: color-mix(in srgb, var(--home-surface-dim) 85%, transparent);
  color: var(--muted);
}
.battle-result-badge.is-independent {
  background: var(--home-highlight-soft);
  color: var(--highlight);
}
.battle-result-badge.is-hint {
  background: var(--reward-soft);
  color: var(--reward);
}
.battle-result-badge.is-failed {
  background: var(--danger-soft);
  color: var(--danger);
}
.battle-result-badge.is-unanswered {
  background: color-mix(in srgb, var(--home-surface-dim) 85%, transparent);
  color: var(--muted);
}
.battle-feedback__summary {
  margin: 0;
  padding: 9px 11px;
  border: 1px solid var(--home-card-border);
  border-radius: 12px;
  background: color-mix(in srgb, var(--home-surface-dim) 55%, transparent);
  color: color-mix(in srgb, var(--ink) 86%, var(--muted));
  font-size: 12.5px;
  line-height: 1.65;
}
.battle-feedback__reason {
  margin: 0;
  color: var(--muted);
  font-size: var(--text-xs);
  line-height: 1.5;
}
.battle-feedback .battle-actions {
  margin-top: 4px;
}

/* 结算卡：站内主题化卡片，保存出的 PNG 保持固定深色画风 */
.battle-result-card {
  position: relative;
  display: grid;
  gap: 11px;
  padding: 18px;
  border: 1px solid var(--home-card-border);
  border-radius: 24px;
  background-color: var(--paper);
  background-image:
    radial-gradient(
      120% 120% at 0% 0%,
      color-mix(in srgb, var(--highlight) 12%, transparent) 0%,
      transparent 55%
    ),
    var(--home-card-face);
  box-shadow: var(--home-card-shadow);
  overflow: hidden;
}
.battle-result-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.battle-result-card__badge {
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--highlight);
  color: var(--on-highlight);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.03em;
}
.battle-result-card__brand {
  color: var(--muted);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.06em;
}
.battle-result-card__theme {
  margin: 2px 0 0;
  font-family: inherit;
  font-size: clamp(20px, 2.6vw, 25px);
  font-weight: 750;
  letter-spacing: -0.015em;
  line-height: 1.3;
  overflow-wrap: anywhere;
}
.battle-result-card__meta {
  margin: 0;
  color: var(--muted);
  font-size: var(--text-xs);
  line-height: 1.5;
}
.battle-result-card__hero {
  display: grid;
  grid-template-columns: minmax(0, 0.8fr) minmax(0, 1.5fr);
  align-items: center;
  gap: 12px;
  padding: 6px 0 2px;
}
.battle-result-card__score {
  display: grid;
  gap: 2px;
  min-width: 0;
}
.battle-result-card__score span {
  color: var(--muted);
  font-size: 10.5px;
  font-weight: 600;
}
.battle-result-card__score strong {
  color: var(--highlight);
  font-size: clamp(42px, 6vw, 58px);
  font-weight: 750;
  line-height: 1.05;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
}
.battle-result-card__score small {
  color: var(--ink);
  font-size: var(--text-xs);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.battle-result-card__stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  margin: 0;
}
.battle-result-card__stats > div {
  padding: 7px 9px;
  border: 1px solid color-mix(in srgb, var(--home-card-border) 75%, transparent);
  border-radius: 12px;
  background: color-mix(in srgb, var(--home-surface-dim) 65%, transparent);
  min-width: 0;
}
.battle-result-card__stats dt {
  color: var(--muted);
  font-size: 9.5px;
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.battle-result-card__stats dd {
  margin: 2px 0 0;
  color: var(--ink);
  font-size: 15px;
  font-weight: 700;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.battle-result-card__kp {
  display: grid;
  gap: 5px;
  padding-top: 9px;
  border-top: 1px solid color-mix(in srgb, var(--home-card-border) 75%, transparent);
}
.battle-result-card__kp > span {
  color: var(--muted);
  font-size: 10.5px;
  font-weight: 600;
}
.battle-result-card .battle-actions {
  padding-top: 2px;
}
.battle-result-detail {
  display: grid;
  gap: 2px;
}
.battle-result-items {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
}
.battle-result-item {
  border: 1px solid var(--home-card-border);
  border-radius: 14px;
  background: color-mix(in srgb, var(--home-surface-dim) 45%, transparent);
  padding: 0 12px;
}
.battle-result-item summary {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 0;
  cursor: pointer;
  list-style: none;
  min-width: 0;
}
.battle-result-item summary::-webkit-details-marker {
  display: none;
}
.battle-result-item summary::after {
  content: '+';
  flex: none;
  color: var(--muted);
  font-size: 14px;
  line-height: 1;
  width: 14px;
  text-align: center;
}
.battle-result-item[open] summary::after {
  content: '−';
}
.battle-result-item__index {
  flex: none;
  width: 20px;
  height: 20px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--home-highlight-soft);
  color: var(--highlight);
  font-size: 10px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.battle-result-item__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink);
}
.battle-result-item__time {
  flex: none;
  color: var(--muted);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.battle-result-item__body {
  display: grid;
  gap: 6px;
  padding: 2px 0 12px;
  border-top: 1px solid color-mix(in srgb, var(--home-card-border) 70%, transparent);
  padding-top: 9px;
}
.battle-result-item__body > .battle-feedback__summary {
  padding: 8px 10px;
  font-size: var(--text-xs);
}
.battle-explain__links {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 14px;
  font-size: var(--text-xs);
}
.battle-explain__links .agent-action {
  padding: 3px 0;
  font-size: var(--text-xs);
}

@media (max-width: 700px) {
  .battle-page {
    gap: 10px;
  }
  .battle-card {
    padding: 14px;
    border-radius: 20px;
  }
  .battle-result-card {
    padding: 15px;
    border-radius: 22px;
  }
  .battle-hero {
    align-items: flex-start;
    gap: 8px;
    padding: 2px 2px 0;
  }
  .battle-hero__links {
    gap: 4px;
  }
  .battle-pill-link {
    min-height: 28px;
    padding: 3px 9px;
    font-size: 10.5px;
  }
  .battle-field-grid {
    gap: 8px;
  }
  .battle-hud {
    gap: 5px;
  }
  .battle-hud__stat {
    padding: 7px 8px;
    border-radius: 12px;
  }
  .battle-hud__stat strong {
    font-size: 15.5px;
  }
  .battle-result-card__hero {
    grid-template-columns: minmax(0, 0.72fr) minmax(0, 1.45fr);
    gap: 9px;
  }
  .battle-result-card__stats {
    gap: 5px;
  }
  .battle-result-card__stats > div {
    padding: 6px 7px;
    border-radius: 10px;
  }
  .battle-result-card__stats dd {
    font-size: 13.5px;
  }
  .battle-actions .cta {
    min-height: 38px;
    padding: 8px 15px;
  }
  .battle-actions .button {
    min-height: 36px;
    padding: 7px 11px;
  }
}
@media (max-width: 380px) {
  .battle-hero {
    flex-direction: column;
  }
  .battle-hero__links {
    justify-content: flex-start;
  }
  .battle-field-grid {
    grid-template-columns: 1fr;
  }
  .battle-result-card__hero {
    grid-template-columns: 1fr;
  }
}
@media (prefers-reduced-motion: reduce) {
  .battle-progress__seg,
  .battle-chip,
  .battle-toggle,
  .battle-pill-link {
    transition: none;
  }
}
</style>
