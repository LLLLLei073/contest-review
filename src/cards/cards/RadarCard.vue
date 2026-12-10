<script setup lang="ts">
import { computed } from 'vue';
import type { MasteryArea } from '../../../shared/training';
import RadarChart from '../../components/charts/RadarChart.vue';

const props = defineProps<{ payload: { mastery: MasteryArea[] } }>();
const mastery = computed(() => props.payload?.mastery ?? []);
const axes = computed(() => mastery.value.map((m) => m.name));
const series = computed(() => [
  { name: '掌握度', values: mastery.value.map((m) => Math.round(m.score)) },
]);
const ranked = computed(() => [...mastery.value].sort((a, b) => b.score - a.score));
</script>
<template>
  <div class="agent-card-body">
    <RadarChart
      :key="axes.join('|')"
      :axes="axes"
      :series="series"
      labels
      variant="card"
      aria-label="八领域掌握度雷达图"
      :tooltip="(axis) => `${axes[axis]}：${Math.round(mastery[axis]?.score ?? 0)} 分（样本 ${mastery[axis]?.samples ?? 0}）`"
    />
    <ul class="agent-card-list">
      <li v-for="m in ranked" :key="m.name">
        <span>{{ m.name }}</span>
        <span class="mono">{{ Math.round(m.score) }}</span>
        <span class="subtle small">样本 {{ m.samples }}</span>
      </li>
    </ul>
    <p class="subtle small">无样本的领域按中性 50 分计入，不代表已掌握。</p>
  </div>
</template>
