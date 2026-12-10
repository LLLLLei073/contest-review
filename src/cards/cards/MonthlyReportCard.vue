<script setup lang="ts">
import { computed } from 'vue';
import type { MonthlyReportPayload } from '../../../shared/agent-tools';
import type { MonthlyAlgorithmReport } from '../../../shared/monthly-report';

type ChangeKey = keyof MonthlyAlgorithmReport['comparison']['changes'];

const props = defineProps<{ payload: MonthlyReportPayload }>();
const report = computed(() => props.payload?.report ?? null);
const metrics = computed(() => report.value?.metrics ?? null);
const changes = computed(() => report.value?.comparison.changes ?? {});
const days = computed(() => report.value?.days ?? []);
const maxDay = computed(() => Math.max(1, ...days.value.map((d) => d.submissions)));
const changeText = (key: ChangeKey) => {
  const change = changes.value[key];
  if (!change) return '—';
  const sign = change.delta > 0 ? '+' : '';
  return change.percent == null ? sign + change.delta : `${sign}${change.delta}（${change.percent > 0 ? '+' : ''}${change.percent}%）`;
};
</script>

<template>
  <div v-if="report" class="agent-card-body">
    <div class="agent-stats">
      <div class="agent-stat"><small>尝试</small><strong>{{ metrics?.attempted ?? 0 }}</strong></div>
      <div class="agent-stat"><small>AC</small><strong>{{ metrics?.accepted ?? 0 }}</strong></div>
      <div class="agent-stat"><small>首次通过</small><strong>{{ metrics?.firstAccepted ?? 0 }}</strong></div>
      <div class="agent-stat"><small>提交</small><strong>{{ metrics?.submissions ?? 0 }}</strong></div>
      <div class="agent-stat"><small>活跃天数</small><strong>{{ metrics?.activeDays ?? 0 }}</strong></div>
      <div class="agent-stat"><small>比赛</small><strong>{{ metrics?.contests ?? 0 }}</strong></div>
    </div>

    <section v-if="report.comparison.hasBaseline" aria-label="与上月对比">
      <p class="subtle small">
        对比 {{ report.comparison.month }}：尝试 {{ changeText('attempted') }} · 提交 {{ changeText('submissions') }} · 比赛
        {{ changeText('contests') }} · 活跃 {{ changeText('activeDays') }}
      </p>
    </section>

    <section v-if="days.length" aria-label="每日提交">
      <p class="subtle small">每日提交（近 {{ days.length }} 天）</p>
      <ul class="agent-card-list">
        <li v-for="d in days" :key="d.date">
          <span>{{ d.date.slice(5) }}</span>
          <span class="mono">{{ d.submissions }}</span>
          <span class="agent-bar-line">
            <span class="agent-bar" :style="{ width: Math.round((d.submissions / maxDay) * 100) + '%' }"></span>
          </span>
        </li>
      </ul>
    </section>

    <section v-if="report.contests.length" aria-label="当月比赛">
      <ul class="agent-card-list">
        <li v-for="c in report.contests" :key="c.key">
          <span>{{ c.name }}</span>
          <span class="mono">{{ c.solved ?? '—' }}</span>
          <span class="subtle small">
            {{ c.source.toUpperCase() }} · {{ c.rank ? '第 ' + c.rank + ' 名' : '未排名' }}
            <template v-if="c.rating?.new != null"> · Rating {{ c.rating.new }}</template>
          </span>
        </li>
      </ul>
    </section>

    <section v-if="report.findings.length" aria-label="月报发现">
      <ul class="agent-card-list">
        <li v-for="f in report.findings" :key="f.title">
          <span>{{ f.title }}</span>
          <span class="subtle small">{{ f.cause }}</span>
          <span class="subtle small">{{ f.action }}</span>
        </li>
      </ul>
    </section>

    <section v-if="report.warnings.length" aria-label="数据提示">
      <p v-for="w in report.warnings" :key="w" class="subtle small">{{ w }}</p>
    </section>

    <details v-if="report.evidence.length">
      <summary>查看证据（{{ report.evidence.length }} 条）</summary>
      <ul class="agent-card-list">
        <li v-for="e in report.evidence.slice(0, 20)" :key="e.id">{{ e.text }}</li>
      </ul>
    </details>
  </div>
  <p v-else class="quiet-empty">暂无月报数据。</p>
</template>
