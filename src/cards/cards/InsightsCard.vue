<script setup lang="ts">
import { computed } from 'vue';
import type { TrainingStatsPayload } from '../../../shared/agent-tools';

const props = defineProps<{ payload: TrainingStatsPayload }>();
const accounts = computed(() => props.payload?.accounts ?? []);
const totals = computed(() => props.payload?.totals ?? { solved: 0, submissions: 0, activeDays: 0 });
const mastery = computed(() => props.payload?.mastery.all ?? []);
const statistics = computed(() => props.payload?.statistics ?? null);
const difficulty = computed(() =>
  (props.payload?.difficulty ?? []).map((d) => ({
    label: d.label,
    total: d.cf + d.atcoder + d.luogu,
  })),
);
const maxDifficulty = computed(() => Math.max(1, ...difficulty.value.map((d) => d.total)));
const battles = computed(() => props.payload?.battles ?? null);
const forecast = computed(() => props.payload?.forecast ?? null);
const axes = computed(() => mastery.value.map((m) => m.name));
const rankedMastery = computed(() => [...mastery.value].sort((a, b) => b.score - a.score));
</script>

<template>
  <div class="agent-card-body">
    <div class="agent-stats">
      <div class="agent-stat"><small>累计通过</small><strong>{{ totals.solved }}</strong></div>
      <div class="agent-stat"><small>提交记录</small><strong>{{ totals.submissions }}</strong></div>
      <div class="agent-stat"><small>活跃天数</small><strong>{{ totals.activeDays }}</strong></div>
      <div class="agent-stat">
        <small>待复盘</small>
        <strong>{{ statistics?.pending ?? '—' }}</strong>
      </div>
    </div>

    <section aria-label="平台成绩">
      <ul class="agent-card-list">
        <li v-for="a in accounts" :key="a.platform">
          <span>{{ a.platform.toUpperCase() }} · {{ a.handle }}</span>
          <span class="mono">{{ a.rating ?? '未评级' }}</span>
          <span class="subtle small">
            通过 {{ a.solved }} 题 · 提交 {{ a.submissions }} 次{{ a.lastSync ? ' · 最近同步 ' + a.lastSync.slice(0, 10) : '' }}
          </span>
        </li>
      </ul>
      <p v-if="!accounts.some((a) => a.bound)" class="quiet-empty">还没有绑定平台账号，数据中心会保持空白。</p>
    </section>

    <section v-if="axes.length" aria-label="八领域掌握度">
      <!-- 不重复渲染雷达图：经典数据中心页面已有权威雷达，卡片只列排名，避免同页出现两张图。 -->
      <p class="subtle small">八领域掌握度（按得分排序）</p>
      <ul class="agent-card-list">
        <li v-for="m in rankedMastery" :key="m.name">
          <span>{{ m.name }}</span>
          <span class="mono">{{ Math.round(m.score) }}</span>
          <span class="subtle small">样本 {{ m.samples }}</span>
        </li>
      </ul>
    </section>

    <section v-if="difficulty.some((d) => d.total)" aria-label="难度分布">
      <ul class="agent-card-list">
        <li v-for="d in difficulty" :key="d.label">
          <span>{{ d.label }}</span>
          <span class="mono">{{ d.total }}</span>
          <span class="agent-bar-line">
            <span class="agent-bar" :style="{ width: Math.round((d.total / maxDifficulty) * 100) + '%' }"></span>
          </span>
        </li>
      </ul>
    </section>

    <section v-if="statistics?.reasons.length" aria-label="高频错因">
      <p class="subtle small">高频错因</p>
      <ul class="agent-card-list">
        <li v-for="[reason, count] in statistics.reasons" :key="reason">
          <span>{{ reason }}</span>
          <span class="mono">{{ count }}</span>
        </li>
      </ul>
    </section>

    <section v-if="battles?.total" aria-label="连战摘要">
      <p class="subtle small">
        连战 {{ battles.total }} 场 · AC {{ battles.solvedProblems }} 题 · 用时 {{ Math.round(battles.totalMinutes / 60) }} 小时
      </p>
    </section>

    <section v-if="forecast" aria-label="目标线预测">
      <p class="subtle small">{{ forecast.basis }}</p>
    </section>
  </div>
</template>
