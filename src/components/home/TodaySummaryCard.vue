<script setup lang="ts">
import { computed, ref } from 'vue';
import { Check, ChevronDown, ChevronRight } from 'lucide-vue-next';
import type { TodaySummaryCard as TodaySummaryCardPayload } from '../../../shared/home-overview';

const props = defineProps<{
  card: TodaySummaryCardPayload;
}>();

const expanded = ref(false);
const RING_RADIUS = 23;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const ringDash = `${RING_CIRCUMFERENCE} ${RING_CIRCUMFERENCE}`;
const ringOffset = computed(
  () => RING_CIRCUMFERENCE * (1 - Math.max(0, Math.min(100, props.card.percent)) / 100),
);
const deltaClass = computed(() => `is-${props.card.delta.direction}`);
const reasonMax = computed(() => Math.max(1, ...props.card.reasons.map((reason) => reason.count)));
function reasonWidth(count: number) {
  return `${Math.max(8, Math.round((count / reasonMax.value) * 100))}%`;
}
</script>

<template>
  <article
    class="summary-card"
    :class="{ 'is-expanded': expanded }"
    aria-label="今日训练小结"
    data-testid="today-summary-card"
  >
    <div class="summary-card__body">
      <div class="summary-card__head">
        <div class="summary-card__thumb" aria-hidden="true">
          <svg viewBox="0 0 64 64" fill="none">
            <path
              class="thumb-grid"
              d="M0 16h64M0 32h64M0 48h64M16 0v64M32 0v64M48 0v64"
            />
            <path
              class="thumb-route"
              d="M12 46c6-2 8-9 14-10 5-1 6 5 12 1 5-3 6-11 13-14"
            />
            <circle class="thumb-dot" cx="12" cy="46" r="2.6" />
            <circle class="thumb-dot" cx="51" cy="23" r="2.6" />
          </svg>
        </div>
        <div class="summary-card__titles">
          <h2 class="summary-card__title">{{ card.title }}</h2>
          <p class="summary-card__subtitle">{{ card.subtitle }}</p>
        </div>
        <div class="summary-card__score">
          <div class="summary-card__ring" role="img" :aria-label="`今日完成率 ${card.percent}%`">
            <svg viewBox="0 0 56 56" fill="none" aria-hidden="true">
              <circle class="summary-ring__track" cx="28" cy="28" :r="RING_RADIUS" />
              <circle
                class="summary-ring__fill"
                cx="28"
                cy="28"
                :r="RING_RADIUS"
                :stroke-dasharray="ringDash"
                :stroke-dashoffset="ringOffset"
                transform="rotate(-90 28 28)"
              />
            </svg>
            <span class="summary-card__percent">{{ card.percent }}<small>%</small></span>
          </div>
          <span class="summary-card__delta" :class="deltaClass">较上次 {{ card.delta.label }}</span>
        </div>
      </div>

      <div class="summary-card__divider" aria-hidden="true"></div>
      <p class="summary-card__preview" :class="{ 'is-clamped': !expanded }">{{ card.preview }}</p>

      <button
        type="button"
        class="summary-card__expand"
        :aria-expanded="expanded"
        aria-controls="today-summary-details"
        :aria-label="expanded ? '收起今日训练小结' : '展开今日训练小结'"
        @click="expanded = !expanded"
      >
        <ChevronDown :size="18" aria-hidden="true" />
      </button>
    </div>

    <div v-if="expanded" id="today-summary-details" class="summary-card__details">
      <section class="tsc-section" aria-label="今日题单完成情况">
        <header class="tsc-section__head">
          <h3>今日题单</h3>
          <span>复习 {{ card.reviewCompleted }}/{{ card.reviewTotal }} · 新知 {{ card.newCompleted }}/{{ card.newTotal }}</span>
        </header>
        <ul v-if="card.checklist.length" class="tsc-checklist">
          <li
            v-for="item in card.checklist"
            :key="item.kind + ':' + item.key"
            :class="{ 'is-done': item.completed }"
          >
            <RouterLink :to="item.href" class="tsc-checklist__link">
              <span class="tsc-check" aria-hidden="true">
                <Check v-if="item.completed" :size="11" />
              </span>
              <span class="tsc-checklist__name">{{ item.name }}</span>
              <span class="tsc-checklist__meta">
                {{ item.kindLabel }}<template v-if="item.overdue"> · 逾期</template>
              </span>
              <span class="tsc-checklist__status">{{ item.statusLabel }}</span>
            </RouterLink>
          </li>
        </ul>
        <p v-else class="tsc-empty">今天没有排定题单。</p>
      </section>

      <div class="tsc-stats">
        <div class="tsc-stat">
          <span>今日 AC</span>
          <strong>{{ card.acceptedToday }}</strong>
        </div>
        <div class="tsc-stat">
          <span>重做</span>
          <strong>{{ card.attempts.total }}</strong>
        </div>
        <div class="tsc-stat">
          <span>到期未排</span>
          <strong>{{ card.dueCount }}</strong>
        </div>
        <div class="tsc-stat">
          <span>逾期复习</span>
          <strong>{{ card.overdueCount }}</strong>
        </div>
      </div>

      <section class="tsc-section" aria-label="重做结果">
        <header class="tsc-section__head">
          <h3>重做结果</h3>
          <span>
            独立 {{ card.attempts.independent }} · 提示 {{ card.attempts.hint }} · 未做出
            {{ card.attempts.failed }}
          </span>
        </header>
        <ul v-if="card.attempts.items.length" class="tsc-attempts">
          <li v-for="(attempt, index) in card.attempts.items" :key="index">
            <span class="tsc-attempts__name">{{ attempt.name }}</span>
            <span class="tsc-attempts__result" :class="'is-' + attempt.result">
              {{ attempt.resultLabel }}
            </span>
            <span class="tsc-attempts__minutes">{{ attempt.minutes }} 分钟</span>
          </li>
        </ul>
        <p v-else class="tsc-empty">今天还没有重做记录。</p>
      </section>

      <section class="tsc-section" aria-label="今日连战">
        <header class="tsc-section__head">
          <h3>今日连战</h3>
          <span v-if="card.battle.sessions">
            {{ card.battle.sessions }} 场 · 完成 {{ card.battle.answered }}/{{ card.battle.questions }} 题 ·
            得分 {{ card.battle.score }}
          </span>
          <RouterLink v-else to="/battle" class="tsc-section__link">去连战 →</RouterLink>
        </header>
        <template v-if="card.battle.sessions">
          <ul class="tsc-battles">
            <li v-for="item in card.battle.items" :key="item.id">
              <RouterLink :to="{ path: '/battle', query: { session: item.id } }" class="tsc-battles__link">
                <span class="tsc-battles__name">{{ item.theme }}</span>
                <span class="tsc-battles__meta">
                  {{ item.answered }}/{{ item.questions }} 题 · 连对 {{ item.maxStreak }}
                </span>
                <span class="tsc-battles__score">{{ item.score }} 分</span>
                <ChevronRight :size="13" aria-hidden="true" />
              </RouterLink>
            </li>
          </ul>
          <p class="tsc-battle-summary">
            独立 {{ card.battle.independent }} · 提示 {{ card.battle.hint }} · 没做出来
            {{ card.battle.failed }}<template v-if="card.battle.unanswered">
              · 未作答 {{ card.battle.unanswered }}</template
            >
            · 用时 {{ card.battle.minutes }} 分钟
          </p>
        </template>
        <p v-else class="tsc-empty">
          今天还没有已结算的连战；<RouterLink to="/battle">去连战</RouterLink> 按错题本与今日题单开一局。
        </p>
      </section>

      <section class="tsc-section" aria-label="错因分布">
        <header class="tsc-section__head">
          <h3>错因分布</h3>
          <span>今日题单、AC 与重做的复盘记录</span>
        </header>
        <ul v-if="card.reasons.length" class="tsc-reasons">
          <li v-for="reason in card.reasons" :key="reason.name">
            <div class="tsc-reasons__row">
              <span>{{ reason.name }}</span>
              <strong>{{ reason.count }}</strong>
            </div>
            <div class="tsc-reasons__bar">
              <span :style="{ width: reasonWidth(reason.count) }"></span>
            </div>
          </li>
        </ul>
        <p v-else class="tsc-empty">今天还没有可归因的错因记录。</p>
      </section>

      <section class="tsc-section tsc-next" aria-label="下一步建议">
        <h3>下一步建议</h3>
        <p>{{ card.nextStep }}</p>
      </section>
    </div>
  </article>
</template>

<style scoped>
.summary-card {
  position: relative;
  margin: 4px 0 28px;
  border: 1px solid var(--home-card-border);
  border-radius: 24px;
  background-color: var(--paper);
  background-image: var(--home-card-face);
  box-shadow: var(--home-card-shadow);
  color: var(--ink);
}
.summary-card__body {
  position: relative;
  padding: 16px 16px 20px;
}
.summary-card__head {
  display: flex;
  align-items: center;
  gap: 12px;
}
.summary-card__thumb {
  width: 64px;
  height: 64px;
  flex: none;
  border-radius: 16px;
  border: 1px solid var(--home-card-border);
  background: var(--home-thumb-bg);
  overflow: hidden;
}
.summary-card__thumb svg {
  display: block;
  width: 100%;
  height: 100%;
}
.thumb-grid {
  stroke: color-mix(in srgb, var(--ink) 10%, transparent);
  stroke-width: 1;
}
.thumb-route {
  stroke: var(--highlight);
  stroke-width: 2.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.thumb-dot {
  fill: var(--highlight);
}
.summary-card__titles {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 4px;
}
.summary-card__title {
  margin: 0;
  font-family: inherit;
  font-size: 15px;
  font-weight: 650;
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.summary-card__subtitle {
  margin: 0;
  color: var(--muted);
  font-size: var(--text-xs);
  line-height: 1.45;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.summary-card__score {
  flex: none;
  display: grid;
  justify-items: end;
  gap: 4px;
}
.summary-card__ring {
  position: relative;
  width: 52px;
  height: 52px;
  display: grid;
  place-items: center;
}
.summary-card__ring svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.summary-ring__track {
  fill: none;
  stroke: var(--home-ring-track);
  stroke-width: 4.5;
}
.summary-ring__fill {
  fill: none;
  stroke: var(--home-ring-fill);
  stroke-width: 4.5;
  stroke-linecap: round;
}
.summary-card__percent {
  position: relative;
  color: var(--highlight);
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
}
.summary-card__percent small {
  margin-left: 1px;
  font-size: 9px;
  font-weight: 600;
}
.summary-card__delta {
  color: var(--muted);
  font-size: 10px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.summary-card__delta.is-up {
  color: var(--highlight);
}
.summary-card__delta.is-down {
  color: var(--danger);
}
.summary-card__divider {
  height: 1px;
  margin: 12px 0 10px;
  background: var(--home-card-border);
}
.summary-card__preview {
  margin: 0;
  color: color-mix(in srgb, var(--ink) 86%, var(--muted));
  font-size: var(--text-base);
  line-height: 1.65;
}
.summary-card__preview.is-clamped {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.summary-card__expand {
  position: absolute;
  left: 50%;
  bottom: -17px;
  z-index: 1;
  width: 34px;
  height: 34px;
  min-height: 0;
  padding: 0;
  border-radius: 50%;
  display: grid;
  place-items: center;
  transform: translateX(-50%);
  background: var(--home-chip-bg);
  border: 1px solid var(--home-card-border);
  color: var(--ink);
  box-shadow: 0 6px 16px color-mix(in srgb, var(--shadow-color) 60%, transparent);
  transition:
    background var(--motion-fast) var(--motion-out),
    border-color var(--motion-fast) var(--motion-out);
}
.summary-card__expand:hover {
  background: var(--home-surface-dim);
  border-color: var(--home-card-border);
}
.summary-card__expand svg {
  transition: transform var(--motion-standard) var(--motion-out);
}
.summary-card.is-expanded .summary-card__expand svg {
  transform: rotate(180deg);
}
.summary-card__details {
  display: grid;
  gap: 18px;
  padding: 22px 16px 18px;
}
.tsc-section__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px 10px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}
.tsc-section h3 {
  margin: 0;
  font-family: inherit;
  font-size: var(--text-sm);
  font-weight: 650;
  line-height: 1.4;
  color: var(--ink);
}
.tsc-section__head > span {
  color: var(--muted);
  font-size: var(--text-xs);
  line-height: 1.4;
}
.tsc-checklist,
.tsc-attempts,
.tsc-reasons,
.tsc-battles {
  list-style: none;
  margin: 0;
  padding: 0;
}
.tsc-checklist li + li,
.tsc-attempts li + li,
.tsc-battles li + li {
  border-top: 1px solid color-mix(in srgb, var(--home-card-border) 70%, transparent);
}
.tsc-section__link,
.tsc-empty a {
  color: var(--highlight);
  font-size: var(--text-xs);
  font-weight: 600;
}
.tsc-battles__link {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 0;
  color: var(--ink);
  font-size: 12.5px;
  line-height: 1.45;
}
.tsc-battles__link:hover .tsc-battles__name {
  color: var(--highlight);
}
.tsc-battles__link svg {
  color: var(--muted);
}
.tsc-battles__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color var(--motion-fast) var(--motion-out);
}
.tsc-battles__meta {
  flex: none;
  color: var(--muted);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
}
.tsc-battles__score {
  flex: none;
  color: var(--highlight);
  font-size: var(--text-xs);
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}
.tsc-battle-summary {
  margin: 6px 0 0;
  color: var(--muted);
  font-size: var(--text-xs);
  line-height: 1.55;
}
.tsc-checklist__link {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 0;
  color: var(--ink);
  font-size: 12.5px;
  line-height: 1.45;
}
.tsc-checklist__link:hover .tsc-checklist__name {
  color: var(--highlight);
}
.tsc-check {
  flex: none;
  width: 16px;
  height: 16px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  border: 1.5px solid var(--line);
  color: transparent;
}
.tsc-checklist li.is-done .tsc-check {
  border-color: var(--highlight);
  background: var(--highlight);
  color: var(--on-highlight);
}
.tsc-checklist__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color var(--motion-fast) var(--motion-out);
}
.tsc-checklist__meta {
  flex: none;
  color: var(--muted);
  font-size: var(--text-xs);
}
.tsc-checklist__status {
  flex: none;
  color: var(--muted);
  font-size: var(--text-xs);
}
.tsc-checklist li.is-done .tsc-checklist__status {
  color: var(--highlight);
}
.tsc-stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
.tsc-stat {
  display: grid;
  gap: 2px;
  padding: 8px 10px;
  border-radius: 12px;
  border: 1px solid color-mix(in srgb, var(--home-card-border) 70%, transparent);
  background: color-mix(in srgb, var(--home-surface-dim) 65%, transparent);
}
.tsc-stat span {
  color: var(--muted);
  font-size: 10px;
  line-height: 1.3;
}
.tsc-stat strong {
  font-size: 16px;
  font-weight: 700;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}
.tsc-attempts__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
}
.tsc-attempts li {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 0;
}
.tsc-attempts__result {
  flex: none;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  line-height: 1.4;
}
.tsc-attempts__result.is-independent {
  background: var(--home-highlight-soft);
  color: var(--highlight);
}
.tsc-attempts__result.is-hint {
  background: var(--reward-soft);
  color: var(--reward);
}
.tsc-attempts__result.is-failed {
  background: var(--danger-soft);
  color: var(--danger);
}
.tsc-attempts__minutes {
  flex: none;
  color: var(--muted);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
}
.tsc-reasons li + li {
  margin-top: 9px;
}
.tsc-reasons__row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 4px;
  font-size: var(--text-sm);
  line-height: 1.4;
}
.tsc-reasons__row strong {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.tsc-reasons__bar {
  height: 6px;
  border-radius: 999px;
  background: var(--home-ring-track);
  overflow: hidden;
}
.tsc-reasons__bar span {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--highlight);
  opacity: 0.82;
}
.tsc-next p {
  margin: 6px 0 0;
  color: color-mix(in srgb, var(--ink) 86%, var(--muted));
  font-size: 12.5px;
  line-height: 1.65;
}
.tsc-empty {
  margin: 0;
  color: var(--muted);
  font-size: var(--text-xs);
  line-height: 1.6;
}
@media (max-width: 700px) {
  .summary-card {
    margin-bottom: 24px;
  }
  .summary-card__body {
    padding: 14px 14px 18px;
  }
}
@media (max-width: 380px) {
  .summary-card__thumb {
    width: 54px;
    height: 54px;
  }
  .tsc-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (prefers-reduced-motion: reduce) {
  .summary-card__expand,
  .summary-card__expand svg,
  .tsc-checklist__name,
  .tsc-battles__name {
    transition: none;
  }
}
</style>
