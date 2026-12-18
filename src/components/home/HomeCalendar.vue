<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-vue-next';
import {
  goalCategoriesLabel,
  monthGridRange,
  type CalendarContest,
  type CalendarDay,
  type CalendarTask,
  type HomeCalendarPayload,
} from '../../../shared/home-calendar';

const props = defineProps<{
  payload: HomeCalendarPayload | null;
  loading: boolean;
  error: string;
  month: Date;
}>();
const emit = defineEmits<{
  (e: 'update:month', value: Date): void;
  (e: 'retry'): void;
}>();

const open = ref(false);
const selectedDate = ref('');
const trigger = ref<HTMLButtonElement | null>(null);
const closeButton = ref<HTMLButtonElement | null>(null);
const panel = ref<HTMLElement | null>(null);

const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
const taskKindLabels: Record<CalendarTask['kind'], string> = {
  due: '到期复习',
  pending: '待复盘',
  reflection: '首轮反思',
  evaluation: '待评价',
  new: '新知',
};
const eventKindLabels: Record<string, string> = {
  review: '复习',
  new: '新知',
  due: '到期复习',
  program: '长期计划',
  transfer: '迁移',
  contest: '比赛',
};
const contestStatusLabels: Record<CalendarContest['status'], string> = {
  upcoming: '即将开始',
  ongoing: '进行中',
  recent: '近期',
};
const weekdayLabels = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function pad(value: number) {
  return String(value).padStart(2, '0');
}
function dateOf(year: number, monthIndex: number, day: number) {
  return `${year}-${pad(monthIndex + 1)}-${pad(day)}`;
}
function localToday() {
  const now = new Date();
  return dateOf(now.getFullYear(), now.getMonth(), now.getDate());
}
const today = computed(() => props.payload?.today ?? localToday());
const monthLabel = computed(() => `${props.month.getFullYear()} 年 ${props.month.getMonth() + 1} 月`);
const todayCount = computed(() => {
  const s = props.payload?.todaySummary;
  return s ? s.totalCount + s.dueCount : 0;
});
const triggerLabel = computed(() => {
  const s = props.payload?.todaySummary;
  return s ? `日历与活动，今日 ${s.totalCount + s.dueCount} 项安排` : '日历与活动';
});

const dayMap = computed(() => {
  const map = new Map<string, CalendarDay>();
  for (const day of props.payload?.days ?? []) map.set(day.date, day);
  return map;
});

const cells = computed(() => {
  const { from } = monthGridRange(props.month.getFullYear(), props.month.getMonth());
  const [year, month, day] = from.split('-').map(Number);
  const start = new Date(year, month - 1, day, 12, 0, 0, 0);
  const list: {
    date: string;
    dayNumber: number;
    outside: boolean;
    isToday: boolean;
    events: CalendarDay['events'];
    label: string;
  }[] = [];
  for (let i = 0; i < 42; i++) {
    const cursor = new Date(start);
    cursor.setDate(start.getDate() + i);
    const date = dateOf(cursor.getFullYear(), cursor.getMonth(), cursor.getDate());
    const info = dayMap.value.get(date);
    const events = info?.events ?? [];
    const summary = events.length
      ? events.map((e) => `${eventKindLabels[e.kind] ?? e.kind} ${e.count}`).join('，')
      : '无安排';
    list.push({
      date,
      dayNumber: cursor.getDate(),
      outside: cursor.getMonth() !== props.month.getMonth(),
      isToday: date === today.value,
      events,
      label: `${cursor.getMonth() + 1} 月 ${cursor.getDate()} 日 ${weekdayLabels[cursor.getDay()]}，${summary}`,
    });
  }
  return list;
});

const selectedDay = computed(() => dayMap.value.get(selectedDate.value) ?? null);
const selectedTitle = computed(() => {
  const [y, m, d] = (selectedDate.value || today.value).split('-').map(Number);
  const date = new Date(y, m - 1, d, 12, 0, 0, 0);
  return `${m} 月 ${d} 日 · ${weekdayLabels[date.getDay()]}`;
});
const hasDayContent = computed(() => {
  const d = selectedDay.value;
  if (!d) return false;
  return !!(
    d.review.length ||
    d.newProblems.length ||
    d.dueReviews.length ||
    d.program ||
    d.transfers.length ||
    d.contests.length
  );
});

function syncSelection() {
  const prefix = `${props.month.getFullYear()}-${pad(props.month.getMonth() + 1)}-`;
  if (!selectedDate.value || !selectedDate.value.startsWith(prefix))
    selectedDate.value = today.value.startsWith(prefix) ? today.value : prefix + '01';
}
function openAt(date?: string) {
  if (date) {
    const [year, month, day] = date.split('-').map(Number);
    if (year && month && day) {
      selectedDate.value = date;
      const target = new Date(year, month - 1, 1, 12);
      if (
        target.getFullYear() !== props.month.getFullYear() ||
        target.getMonth() !== props.month.getMonth()
      )
        emit('update:month', target);
    }
  } else {
    syncSelection();
    if (today.value.startsWith(`${props.month.getFullYear()}-${pad(props.month.getMonth() + 1)}-`))
      selectedDate.value = today.value;
  }
  open.value = true;
  void nextTick(() => closeButton.value?.focus());
}
function openPanel() {
  openAt();
}
defineExpose({ openAt });
function close() {
  if (!open.value) return;
  open.value = false;
  void nextTick(() => trigger.value?.focus());
}
function shiftMonth(delta: number) {
  emit('update:month', new Date(props.month.getFullYear(), props.month.getMonth() + delta, 1, 12));
}
function goToday() {
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth(), 1, 12);
  selectedDate.value = today.value;
  if (
    target.getFullYear() !== props.month.getFullYear() ||
    target.getMonth() !== props.month.getMonth()
  )
    emit('update:month', target);
}

function kindLabel(kind: CalendarTask['kind']) {
  return taskKindLabels[kind] ?? kind;
}
function stateLabel(task: CalendarTask) {
  if (task.completed) return '已完成';
  if (task.phase === 'reflection') return '待反思';
  if (task.phase === 'evaluation') return '待评价';
  return '待完成';
}
function formatTime(seconds: number) {
  const d = new Date(seconds * 1000);
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function contestStatus(status: CalendarContest['status']) {
  return contestStatusLabels[status] ?? status;
}
function percent(done: number, total: number) {
  if (!total) return 0;
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
}

function onPanelKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    close();
    return;
  }
  if (event.key !== 'Tab') return;
  const root = panel.value;
  if (!root) return;
  const focusables = Array.from(
    root.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((el) => el.offsetParent !== null || el === document.activeElement);
  if (!focusables.length) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function onWindowKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && open.value) {
    event.preventDefault();
    close();
  }
}

let previousOverflow = '';
watch(open, (value) => {
  if (typeof document === 'undefined') return;
  if (value) {
    previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onWindowKeydown);
  } else {
    document.body.style.overflow = previousOverflow;
    window.removeEventListener('keydown', onWindowKeydown);
  }
});
watch(
  () => props.month,
  () => syncSelection(),
);
watch(
  () => props.payload?.today,
  () => {
    if (open.value && !selectedDate.value) syncSelection();
  },
);
onBeforeUnmount(() => {
  if (typeof document !== 'undefined') document.body.style.overflow = previousOverflow;
  if (typeof window !== 'undefined') window.removeEventListener('keydown', onWindowKeydown);
});
</script>

<template>
  <button
    ref="trigger"
    type="button"
    class="hc-trigger"
    :class="{ 'is-open': open }"
    :aria-expanded="open"
    aria-haspopup="dialog"
    :aria-label="triggerLabel"
    data-testid="home-calendar-trigger"
    @click="openPanel"
  >
    <CalendarDays :size="16" aria-hidden="true" />
    <span class="hc-trigger__text">日历</span>
    <span v-if="todayCount" class="hc-trigger__count" aria-hidden="true">{{ todayCount }}</span>
  </button>
  <Teleport to="body">
    <Transition name="hc-fade">
      <div v-if="open" class="hc-overlay" @click.self="close">
        <section
          ref="panel"
          class="hc-panel"
          role="dialog"
          aria-modal="true"
          aria-label="日历与活动"
          tabindex="-1"
          @keydown="onPanelKeydown"
        >
          <header class="hc-head">
            <div class="hc-head__title">
              <p class="hc-eyebrow">训练日历与活动</p>
              <div class="hc-month-nav">
                <button type="button" class="hc-icon-btn" aria-label="上个月" @click="shiftMonth(-1)">
                  <ChevronLeft :size="17" />
                </button>
                <h2>{{ monthLabel }}</h2>
                <button type="button" class="hc-icon-btn" aria-label="下个月" @click="shiftMonth(1)">
                  <ChevronRight :size="17" />
                </button>
                <button type="button" class="hc-today-btn" @click="goToday">回到今天</button>
              </div>
            </div>
            <button
              ref="closeButton"
              type="button"
              class="hc-icon-btn hc-close"
              aria-label="关闭日历"
              @click="close"
            >
              <X :size="17" />
            </button>
          </header>

          <div class="hc-body">
            <div v-if="!payload && loading" class="hc-loading" role="status">正在读取日历与训练安排…</div>
            <div v-else-if="!payload && error" class="hc-error" role="alert">
              <p>日历读取失败：{{ error }}</p>
              <button type="button" class="button small" @click="emit('retry')">重试</button>
            </div>
            <template v-else>
              <div class="hc-weekdays" aria-hidden="true">
                <span v-for="w in weekdays" :key="w">{{ w }}</span>
              </div>
              <div class="hc-grid" role="group" aria-label="月历">
                <button
                  v-for="cell in cells"
                  :key="cell.date"
                  type="button"
                  class="hc-cell"
                  :class="{
                    'is-outside': cell.outside,
                    'is-today': cell.isToday,
                    'is-selected': selectedDate === cell.date,
                  }"
                  :aria-label="cell.label"
                  :aria-pressed="selectedDate === cell.date"
                  @click="selectedDate = cell.date"
                >
                  <span class="hc-cell__num">{{ cell.dayNumber }}</span>
                  <span class="hc-cell__dots" aria-hidden="true">
                    <span
                      v-for="e in cell.events.slice(0, 4)"
                      :key="e.kind"
                      class="hc-dot"
                      :class="'hc-dot--' + e.kind"
                    ></span>
                  </span>
                </button>
              </div>

              <p v-if="payload && !payload.hasOwner" class="hc-note">
                绑定学习账号后，日历会显示每日题单、到期复习、长期计划与比赛活动。
                <RouterLink to="/settings?view=accounts" @click="close">去绑定账号 →</RouterLink>
              </p>
              <section v-else-if="payload" class="hc-day" aria-label="选中日期详情">
                <header class="hc-day__head">
                  <h3>{{ selectedTitle }}</h3>
                  <span v-if="selectedDate === payload.today" class="hc-chip">今天</span>
                  <span v-if="selectedDay?.program" class="hc-day__program">
                    {{ selectedDay.program.phaseLabel }} · 第 {{ selectedDay.program.index }}/{{
                      selectedDay.program.total
                    }}
                    天
                  </span>
                </header>

                <template v-if="selectedDay && hasDayContent">
                  <div
                    v-if="selectedDay.review.length || selectedDay.newProblems.length"
                    class="hc-group"
                  >
                    <h4>当日题单</h4>
                    <ul class="hc-list">
                      <li
                        v-for="t in selectedDay.review"
                        :key="'r-' + t.key"
                        :class="{ 'is-done': t.completed }"
                      >
                        <RouterLink :to="t.href" @click="close">
                          <span v-if="t.overdue" class="hc-tag hc-tag--warn">逾期</span>
                          <span class="hc-tag hc-tag--review">{{ kindLabel(t.kind) }}</span>
                          <span class="hc-item-name">{{ t.name }}</span>
                          <small v-if="t.rating">{{ t.rating }}</small>
                        </RouterLink>
                        <span class="hc-state">{{ stateLabel(t) }}</span>
                      </li>
                      <li
                        v-for="t in selectedDay.newProblems"
                        :key="'n-' + t.key"
                        :class="{ 'is-done': t.completed }"
                      >
                        <RouterLink :to="t.href" @click="close">
                          <span class="hc-tag hc-tag--new">新知</span>
                          <span class="hc-item-name">{{ t.name }}</span>
                          <small v-if="t.rating">{{ t.rating }}</small>
                        </RouterLink>
                        <span class="hc-state">{{ t.completed ? '已完成' : '待完成' }}</span>
                      </li>
                    </ul>
                  </div>

                  <div v-if="selectedDay.dueReviews.length" class="hc-group">
                    <h4>
                      到期复习 <span class="hc-count">{{ selectedDay.dueReviews.length }}</span>
                    </h4>
                    <ul class="hc-list">
                      <li v-for="t in selectedDay.dueReviews" :key="'d-' + t.key">
                        <RouterLink :to="t.href" @click="close">
                          <span v-if="t.overdue" class="hc-tag hc-tag--warn">逾期</span>
                          <span class="hc-tag hc-tag--review">到期</span>
                          <span class="hc-item-name">{{ t.name }}</span>
                          <small v-if="t.rating">{{ t.rating }}</small>
                        </RouterLink>
                      </li>
                    </ul>
                  </div>

                  <div v-if="selectedDay.program" class="hc-group">
                    <h4>长期计划 · {{ selectedDay.program.theme }}</h4>
                    <p class="hc-subtle">
                      {{ selectedDay.program.phaseLabel }} ·
                      {{ selectedDay.program.focus.join('、') }}
                    </p>
                    <ul class="hc-list">
                      <li
                        v-for="p in selectedDay.program.problems"
                        :key="'p-' + p.key"
                      >
                        <RouterLink :to="p.href" @click="close">
                          <span class="hc-tag hc-tag--program">{{ p.roleLabel }}</span>
                          <span class="hc-item-name">{{ p.name }}</span>
                          <small v-if="p.rating">{{ p.rating }}</small>
                        </RouterLink>
                      </li>
                    </ul>
                  </div>

                  <div v-if="selectedDay.transfers.length" class="hc-group">
                    <h4>迁移任务</h4>
                    <ul class="hc-list">
                      <li v-for="t in selectedDay.transfers" :key="'t-' + t.key">
                        <RouterLink :to="t.href" @click="close">
                          <span class="hc-tag hc-tag--transfer">迁移</span>
                          <span class="hc-item-name">{{ t.sourceName }} → {{ t.name }}</span>
                        </RouterLink>
                      </li>
                    </ul>
                  </div>

                  <div v-if="selectedDay.contests.length" class="hc-group">
                    <h4>比赛</h4>
                    <ul class="hc-list">
                      <li v-for="c in selectedDay.contests" :key="'c-' + c.id">
                        <RouterLink :to="c.href" @click="close">
                          <span class="hc-tag hc-tag--contest">{{ contestStatus(c.status) }}</span>
                          <span class="hc-item-name">{{ c.name }}</span>
                          <small>{{ formatTime(c.startTimeSeconds) }}</small>
                        </RouterLink>
                      </li>
                    </ul>
                  </div>
                </template>

                <div v-else class="hc-empty">
                  <p>这一天没有排定训练或活动。</p>
                  <div class="hc-empty__links">
                    <RouterLink to="/today" @click="close">去今日训练 →</RouterLink>
                    <RouterLink to="/today?view=plan" @click="close">计划工作台 →</RouterLink>
                  </div>
                </div>
              </section>

              <section v-if="payload && payload.hasOwner" class="hc-cards" aria-label="训练概览">
                <article class="hc-card">
                  <header class="hc-card__head">
                    <h4>本周目标</h4>
                    <RouterLink to="/today?view=plan" @click="close">调整 →</RouterLink>
                  </header>
                  <template v-if="payload.weekly.goal">
                    <p class="hc-card__main">
                      {{ payload.weekly.goal.mode === 'focus' ? '专注' : '均衡' }} ·
                      {{ goalCategoriesLabel(payload.weekly.goal.categories) }}
                    </p>
                    <div
                      class="hc-progress"
                      role="progressbar"
                      aria-label="本周目标进度"
                      :aria-valuenow="payload.weekly.completed"
                      :aria-valuemax="Math.max(payload.weekly.assigned, payload.weekly.completed, 1)"
                    >
                      <span
                        :style="{
                          width: percent(payload.weekly.completed, payload.weekly.assigned) + '%',
                        }"
                      ></span>
                    </div>
                    <p class="hc-subtle">
                      已完成 {{ payload.weekly.completed }} 题 · 已安排 {{ payload.weekly.assigned }} 题
                    </p>
                  </template>
                  <p v-else class="hc-subtle">还没有设定本周目标。</p>
                </article>

                <article class="hc-card">
                  <header class="hc-card__head">
                    <h4>长期训练计划</h4>
                    <RouterLink to="/today?view=plan" @click="close">计划工作台 →</RouterLink>
                  </header>
                  <template v-if="payload.program">
                    <p class="hc-card__main">
                      {{ payload.program.duration }} 天 · 每日 {{ payload.program.dailyCount }} 题
                    </p>
                    <div
                      class="hc-progress"
                      role="progressbar"
                      aria-label="长期计划进度"
                      :aria-valuenow="payload.program.percent"
                      aria-valuemin="0"
                      aria-valuemax="100"
                    >
                      <span :style="{ width: payload.program.percent + '%' }"></span>
                    </div>
                    <p class="hc-subtle">
                      主攻 {{ goalCategoriesLabel(payload.program.focus) }} · 已过
                      {{ payload.program.doneDays }} 天（{{ payload.program.percent }}%）
                    </p>
                    <p v-if="payload.program.currentTheme" class="hc-subtle">
                      今日主题：{{ payload.program.currentTheme }}
                    </p>
                  </template>
                  <p v-else class="hc-subtle">尚未开启长期训练计划。</p>
                </article>

                <article class="hc-card">
                  <header class="hc-card__head">
                    <h4>即将开始与近期比赛</h4>
                    <RouterLink to="/contests" @click="close">比赛复盘 →</RouterLink>
                  </header>
                  <ul v-if="payload.upcomingContests.length" class="hc-mini-list">
                    <li v-for="c in payload.upcomingContests" :key="'u-' + c.id">
                      <RouterLink :to="c.href" @click="close">{{ c.name }}</RouterLink>
                      <span class="hc-subtle">{{ formatTime(c.startTimeSeconds) }}</span>
                    </li>
                  </ul>
                  <p v-else class="hc-subtle">近期没有即将开始的比赛。</p>
                </article>

                <article class="hc-card">
                  <header class="hc-card__head">
                    <h4>待补题</h4>
                    <RouterLink to="/contests?view=upsolve" @click="close">补题清单 →</RouterLink>
                  </header>
                  <ul v-if="payload.upsolve.length" class="hc-mini-list">
                    <li v-for="item in payload.upsolve" :key="'up-' + item.key">
                      <RouterLink :to="item.href" @click="close">{{ item.name }}</RouterLink>
                      <span class="hc-subtle">{{ item.contestName || item.source }}</span>
                    </li>
                  </ul>
                  <p v-else class="hc-subtle">补题队列已清空。</p>
                </article>
              </section>

              <p v-if="loading" class="hc-refreshing" role="status">正在更新日历…</p>
              <p v-else-if="error" class="hc-refreshing is-error">更新失败：{{ error }}，显示的是上次数据。</p>
            </template>
          </div>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.hc-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  padding: 7px 12px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--paper);
  color: var(--ink);
  font-size: var(--text-sm);
  font-weight: 600;
}
.hc-trigger:hover,
.hc-trigger.is-open {
  border-color: var(--highlight);
  background: var(--accent-soft);
  color: var(--highlight);
}
.hc-trigger__count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--highlight);
  color: var(--on-highlight);
  font-size: 10px;
  line-height: 1;
}
.hc-overlay {
  position: fixed;
  inset: 0;
  z-index: 90;
  background: color-mix(in srgb, var(--ink) 28%, transparent);
}
.hc-panel {
  position: fixed;
  top: 60px;
  right: max(16px, calc((100vw - 1486px) / 2 + 42px));
  display: flex;
  flex-direction: column;
  width: min(440px, calc(100vw - 24px));
  max-height: calc(100dvh - 96px);
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--paper);
  color: var(--ink);
  box-shadow: 0 18px 48px color-mix(in srgb, var(--shadow-color) 70%, transparent);
  overflow: hidden;
}
.hc-panel:focus {
  outline: none;
}
.hc-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 16px 12px;
  border-bottom: 1px solid var(--line);
}
.hc-eyebrow {
  margin: 0 0 6px;
  color: var(--muted);
  font-size: var(--text-xs);
  letter-spacing: 0.04em;
}
.hc-month-nav {
  display: flex;
  align-items: center;
  gap: 6px;
}
.hc-month-nav h2 {
  margin: 0;
  font-size: var(--text-lg);
  font-weight: 600;
  white-space: nowrap;
}
.hc-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  min-height: 32px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--paper);
  color: var(--ink);
}
.hc-icon-btn:hover {
  background: var(--surface-raised);
}
.hc-close {
  flex: none;
}
.hc-today-btn {
  min-height: 28px;
  margin-left: 4px;
  padding: 4px 9px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: transparent;
  color: var(--highlight);
  font-size: var(--text-xs);
}
.hc-today-btn:hover {
  background: var(--accent-soft);
  border-color: var(--highlight);
}
.hc-body {
  padding: 12px 16px 18px;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.hc-loading,
.hc-error {
  padding: 28px 8px;
  text-align: center;
  color: var(--muted);
  font-size: var(--text-sm);
}
.hc-error {
  display: grid;
  gap: 10px;
  justify-items: center;
  color: var(--danger);
}
.hc-error p {
  margin: 0;
}
.hc-weekdays,
.hc-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 3px;
}
.hc-weekdays {
  margin-bottom: 4px;
  color: var(--muted);
  font-size: var(--text-xs);
  text-align: center;
}
.hc-cell {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-start;
  gap: 3px;
  min-width: 0;
  min-height: 44px;
  padding: 5px 0 3px;
  border: 1px solid transparent;
  border-radius: 9px;
  background: transparent;
  color: var(--ink);
  font-size: var(--text-sm);
}
.hc-cell:hover {
  background: var(--surface-raised);
  border-color: transparent;
}
.hc-cell.is-outside {
  color: var(--muted);
  opacity: 0.55;
}
.hc-cell.is-today .hc-cell__num {
  color: var(--highlight);
  font-weight: 700;
}
.hc-cell.is-selected {
  border-color: var(--highlight);
  background: var(--accent-soft);
}
.hc-cell__num {
  line-height: 1.2;
}
.hc-cell__dots {
  display: flex;
  align-items: center;
  gap: 2px;
  min-height: 5px;
}
.hc-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--highlight);
}
.hc-dot--new {
  background: var(--highlight);
}
.hc-dot--due,
.hc-dot--review {
  background: var(--reward);
}
.hc-dot--program {
  background: var(--diff-2);
}
.hc-dot--transfer {
  background: var(--diff-4);
}
.hc-dot--contest {
  background: var(--danger);
}
.hc-note {
  margin: 14px 0 0;
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface-raised);
  color: var(--muted);
  font-size: var(--text-sm);
  line-height: 1.7;
}
.hc-note a {
  color: var(--highlight);
  white-space: nowrap;
}
.hc-day {
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
}
.hc-day__head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
}
.hc-day__head h3 {
  margin: 0;
  font-size: var(--text-base);
  font-weight: 600;
}
.hc-chip {
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--highlight);
  font-size: var(--text-xs);
  font-weight: 600;
}
.hc-day__program {
  margin-left: auto;
  color: var(--muted);
  font-size: var(--text-xs);
}
.hc-group {
  margin-top: 12px;
}
.hc-group h4 {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 6px;
  color: var(--muted);
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: 0.02em;
}
.hc-count {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--surface-raised);
  color: var(--ink);
}
.hc-subtle {
  margin: 0;
  color: var(--muted);
  font-size: var(--text-sm);
  line-height: 1.6;
}
.hc-list {
  display: grid;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.hc-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  font-size: var(--text-sm);
}
.hc-list li a {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  min-width: 0;
  color: var(--ink);
  line-height: 1.5;
}
.hc-list li a:hover .hc-item-name {
  color: var(--highlight);
  text-decoration: underline;
}
.hc-list li.is-done .hc-item-name {
  color: var(--muted);
  text-decoration: line-through;
}
.hc-item-name {
  overflow-wrap: anywhere;
}
.hc-list small {
  color: var(--muted);
  font-size: var(--text-xs);
}
.hc-state {
  flex: none;
  color: var(--muted);
  font-size: var(--text-xs);
  white-space: nowrap;
}
.hc-list li.is-done .hc-state {
  color: var(--highlight);
}
.hc-tag {
  flex: none;
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--surface-raised);
  color: var(--muted);
  font-size: 10px;
  line-height: 1.5;
  white-space: nowrap;
}
.hc-tag--review,
.hc-tag--due {
  background: var(--reward-soft);
  color: var(--reward);
}
.hc-tag--new {
  background: var(--accent-soft);
  color: var(--highlight);
}
.hc-tag--program {
  background: color-mix(in srgb, var(--diff-2) 12%, var(--paper));
  color: var(--diff-2);
}
.hc-tag--transfer {
  background: color-mix(in srgb, var(--diff-4) 14%, var(--paper));
  color: var(--diff-4);
}
.hc-tag--contest {
  background: color-mix(in srgb, var(--danger) 12%, var(--paper));
  color: var(--danger);
}
.hc-tag--warn {
  background: var(--danger-soft);
  color: var(--danger);
}
.hc-empty {
  padding: 10px 0 2px;
}
.hc-empty p {
  margin: 0 0 8px;
  color: var(--muted);
  font-size: var(--text-sm);
}
.hc-empty__links {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: var(--text-sm);
}
.hc-empty__links a {
  color: var(--highlight);
}
.hc-cards {
  display: grid;
  gap: 10px;
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
}
.hc-card {
  padding: 11px 12px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: color-mix(in srgb, var(--surface-raised) 45%, var(--paper));
}
.hc-card__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}
.hc-card__head h4 {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}
.hc-card__head a {
  flex: none;
  color: var(--highlight);
  font-size: var(--text-xs);
}
.hc-card__main {
  margin: 0 0 6px;
  font-size: var(--text-sm);
  font-weight: 600;
  line-height: 1.5;
}
.hc-progress {
  height: 5px;
  margin: 0 0 6px;
  border-radius: 999px;
  background: var(--surface-raised);
  overflow: hidden;
}
.hc-progress span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--highlight);
}
.hc-mini-list {
  display: grid;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: var(--text-sm);
}
.hc-mini-list li {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.hc-mini-list a {
  color: var(--ink);
  overflow-wrap: anywhere;
  line-height: 1.5;
}
.hc-mini-list a:hover {
  color: var(--highlight);
  text-decoration: underline;
}
.hc-mini-list .hc-subtle {
  flex: none;
  font-size: var(--text-xs);
  white-space: nowrap;
}
.hc-refreshing {
  margin: 12px 0 0;
  color: var(--muted);
  font-size: var(--text-xs);
  text-align: right;
}
.hc-refreshing.is-error {
  color: var(--danger);
}
.hc-fade-enter-active,
.hc-fade-leave-active {
  transition: opacity var(--motion-fast) var(--motion-out);
}
.hc-fade-enter-from,
.hc-fade-leave-to {
  opacity: 0;
}
@media (max-width: 700px) {
  .hc-panel {
    top: 8px;
    left: 8px;
    right: 8px;
    width: auto;
    max-height: calc(100dvh - 16px);
    border-radius: 14px;
  }
  .hc-head {
    padding: 12px 12px 10px;
  }
  .hc-body {
    padding: 10px 12px 14px;
  }
  .hc-cell {
    min-height: 42px;
  }
  .hc-day__program {
    margin-left: 0;
    flex-basis: 100%;
  }
}
@media (prefers-reduced-motion: reduce) {
  .hc-fade-enter-active,
  .hc-fade-leave-active {
    transition: none;
  }
}
</style>
