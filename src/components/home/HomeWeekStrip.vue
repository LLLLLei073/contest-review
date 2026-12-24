<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue';
import { Check, Snowflake, Trophy } from 'lucide-vue-next';
import type { HomeWeekDay } from '../../../shared/home-overview';

const props = defineProps<{
  days: HomeWeekDay[];
  loading?: boolean;
}>();
const emit = defineEmits<{
  (e: 'select', date: string): void;
}>();

const track = ref<HTMLElement | null>(null);
const RING_RADIUS = 7;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const RING_DASH = `${RING_CIRCUMFERENCE} ${RING_CIRCUMFERENCE}`;

function centerToday() {
  const el = track.value;
  if (!el || el.scrollWidth <= el.clientWidth) return;
  const active = el.querySelector<HTMLElement>('.week-day.is-today');
  if (!active) return;
  // 今天已完整可见时不滚动：避免把周一到周四挤出视口（移动端默认从周一开始显示）。
  const view = el.getBoundingClientRect();
  const rect = active.getBoundingClientRect();
  const margin = 4;
  if (rect.left >= view.left + margin && rect.right <= view.right - margin) return;
  el.scrollLeft = Math.max(0, active.offsetLeft - (el.clientWidth - active.clientWidth) / 2);
}

onMounted(() => void nextTick(centerToday));
watch(
  () => props.days.map((day) => day.date).join(','),
  () => void nextTick(centerToday),
);

function ringOffset(day: HomeWeekDay) {
  return RING_CIRCUMFERENCE * (1 - Math.max(0, Math.min(100, day.percent)) / 100);
}
</script>

<template>
  <section class="week-strip" aria-label="本周训练安排">
    <div v-if="loading && !days.length" class="week-strip__track" aria-hidden="true">
      <span v-for="i in 7" :key="i" class="week-day week-day--skeleton"></span>
    </div>
    <div v-else ref="track" class="week-strip__track" role="group" aria-label="本周七天">
      <button
        v-for="day in days"
        :key="day.date"
        type="button"
        class="week-day"
        :class="{
          'is-today': day.isToday,
          'is-past': day.isPast,
          'is-rest': day.restDay,
          'has-contest': day.contestCount > 0,
          ['state-' + day.state]: true,
        }"
        :aria-label="day.ariaLabel"
        :aria-current="day.isToday ? 'date' : undefined"
        :data-date="day.date"
        @click="emit('select', day.date)"
      >
        <span class="week-day__label">{{ day.isToday ? '今' : day.weekdayShort }}</span>
        <span class="week-day__date">{{ day.dayNumber }}</span>

        <template v-if="day.isToday">
          <Snowflake
            v-if="day.restDay"
            class="week-day__snow"
            :size="15"
            aria-hidden="true"
          />
          <Trophy v-else-if="day.contestCount" class="week-day__trophy" :size="14" aria-hidden="true" />
          <span class="week-day__badge" :class="{ 'is-rest': day.restDay, 'is-contest': day.contestCount }">
            {{ day.badge }}
          </span>
        </template>

        <template v-else-if="day.isPast">
          <span class="week-day__result">
            <svg
              v-if="day.planned > 0"
              class="week-ring"
              viewBox="0 0 18 18"
              role="img"
              :aria-label="`完成 ${day.completed}/${day.planned}`"
            >
              <circle class="week-ring__track" cx="9" cy="9" r="7" />
              <circle
                class="week-ring__fill"
                cx="9"
                cy="9"
                r="7"
                :stroke-dasharray="RING_DASH"
                :stroke-dashoffset="ringOffset(day)"
                transform="rotate(-90 9 9)"
              />
            </svg>
            <span v-else-if="day.hasTraining" class="week-day__trained">
              <Check :size="12" aria-hidden="true" />
            </span>
            <Trophy v-else-if="day.contestCount" class="week-day__trophy" :size="14" aria-hidden="true" />
            <Snowflake v-else class="week-day__snow" :size="14" aria-hidden="true" />
            <Check
              v-if="day.planned > 0 && day.completed >= day.planned"
              class="week-day__check"
              :size="10"
              aria-hidden="true"
            />
          </span>
        </template>

        <template v-else>
          <span class="week-day__result">
            <Trophy v-if="day.contestCount" class="week-day__trophy" :size="14" aria-hidden="true" />
            <Snowflake v-else-if="day.restDay" class="week-day__snow" :size="14" aria-hidden="true" />
          </span>
          <span
            v-if="!day.restDay"
            class="week-day__badge"
            :class="{ 'is-contest': day.contestCount > 0 }"
          >
            {{ day.badge }}
          </span>
        </template>
      </button>
    </div>
  </section>
</template>

<style scoped>
.week-strip {
  padding: 0 0 6px;
}
.week-strip__track {
  display: flex;
  align-items: stretch;
  justify-content: space-between;
  gap: 3px;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  padding: 4px 2px 6px;
  -webkit-overflow-scrolling: touch;
}
.week-strip__track::-webkit-scrollbar {
  display: none;
}
.week-day {
  position: relative;
  flex: 1 0 52px;
  max-width: 92px;
  min-width: 52px;
  min-height: 78px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  padding: 8px 2px 10px;
  border: 1px solid transparent;
  border-radius: 18px;
  background: transparent;
  color: var(--muted);
  font-weight: 500;
  transition:
    background var(--motion-fast) var(--motion-out),
    border-color var(--motion-fast) var(--motion-out),
    color var(--motion-fast) var(--motion-out);
}
.week-day:hover {
  background: var(--home-surface-dim);
  border-color: transparent;
}
.week-day__label {
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--muted);
  line-height: 1.2;
}
.week-day__date {
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--ink);
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}
.week-day.is-past .week-day__date {
  color: var(--ink);
}
.week-day__result {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 18px;
}
.week-ring {
  width: 18px;
  height: 18px;
}
.week-ring__track {
  fill: none;
  stroke: var(--home-ring-track);
  stroke-width: 2.4;
}
.week-ring__fill {
  fill: none;
  stroke: var(--home-ring-fill);
  stroke-width: 2.4;
  stroke-linecap: round;
}
.week-day__check {
  position: absolute;
  color: var(--highlight);
}
.week-day__trained {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--home-highlight-soft);
  color: var(--highlight);
}
.week-day__snow {
  color: color-mix(in srgb, var(--muted) 78%, transparent);
}
.week-day__trophy {
  color: var(--reward);
}
.week-day__badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  max-width: 100%;
  padding: 3px 7px;
  border-radius: 999px;
  background: var(--home-highlight-soft);
  color: var(--highlight);
  font-size: 10px;
  font-weight: 600;
  line-height: 1.2;
  white-space: nowrap;
}
.week-day__badge.is-contest {
  background: var(--reward-soft);
  color: var(--reward);
}
.week-day__badge.is-rest {
  background: var(--home-surface-dim);
  color: var(--muted);
}
.week-day.is-today {
  flex-basis: 56px;
  min-width: 56px;
  max-width: 96px;
  min-height: 96px;
  border-color: var(--home-week-today-border);
  background: var(--home-week-today);
  background-image: var(--home-card-face);
  color: var(--ink);
  box-shadow: var(--home-card-shadow);
  padding-top: 7px;
}
.week-day.is-today .week-day__label {
  color: var(--muted);
  font-size: 11px;
}
.week-day.is-today .week-day__date {
  font-size: 23px;
}
.week-day__snow,
.week-day__trophy {
  flex: none;
}
.week-day.is-today .week-day__snow {
  position: absolute;
  top: 7px;
  right: 7px;
}
.week-day.is-today .week-day__trophy {
  position: absolute;
  top: 8px;
  right: 8px;
}
.week-day.is-today .week-day__badge {
  margin-top: auto;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}
.week-day--skeleton {
  flex: 1 0 52px;
  max-width: 92px;
  min-height: 84px;
  border-radius: 18px;
  background: var(--home-surface-dim);
  animation: week-pulse 1.2s ease-in-out infinite alternate;
}
/*
 * 窄屏把七日条压成一行（约 64px）：手机顶部要留给内容，
 * 星期与日期保留，题量徽标缩小到一行以内。
 */
@media (max-width: 700px) {
  .week-strip {
    padding: 0 0 2px;
  }
  .week-strip__track {
    padding: 2px 2px 4px;
  }
  .week-day {
    min-height: 50px;
    gap: 2px;
    padding: 3px 2px 5px;
    border-radius: 14px;
  }
  .week-day.is-today {
    min-height: 56px;
    padding-top: 4px;
    border-radius: 16px;
  }
  .week-day__label {
    font-size: 10px;
  }
  .week-day.is-today .week-day__label {
    font-size: 10px;
  }
  .week-day__date {
    font-size: 17px;
  }
  .week-day.is-today .week-day__date {
    font-size: 19px;
  }
  .week-day__badge {
    padding: 1px 5px;
    font-size: 9px;
  }
  .week-day__result {
    min-height: 13px;
  }
  .week-ring {
    width: 13px;
    height: 13px;
  }
  .week-day.is-today .week-day__snow {
    top: 4px;
    right: 4px;
  }
  .week-day.is-today .week-day__trophy {
    top: 5px;
    right: 4px;
  }
}
@keyframes week-pulse {
  to {
    opacity: 0.45;
  }
}
@media (prefers-reduced-motion: reduce) {
  .week-day {
    transition: none;
  }
  .week-day--skeleton {
    animation: none;
  }
}
</style>
