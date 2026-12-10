<script setup lang="ts">
import { computed } from 'vue';

interface PlanProblem {
  key: string;
  name: string;
  rating: number | null;
}
interface PlanPayload {
  date: string;
  budget: number | null;
  review: { key: string; kind: string }[];
  newProblems: PlanProblem[];
  warnings: string[];
}
const props = defineProps<{ payload: PlanPayload }>();
const plan = computed(() => props.payload);
</script>
<template>
  <div v-if="plan" class="agent-card-body">
    <p class="subtle small">
      {{ plan.date }} · 复习 {{ plan.review.length }} 题 · 新知 {{ plan.newProblems.length }} 题
      <template v-if="plan.budget"> · 预算 {{ plan.budget }} 分钟</template>
    </p>
    <ul class="agent-card-list">
      <li v-for="p in plan.newProblems" :key="p.key">
        <span>{{ p.name }}</span>
        <span class="mono">{{ p.rating ?? '—' }}</span>
      </li>
    </ul>
    <p v-if="!plan.newProblems.length" class="quiet-empty">本次预览没有安排新题。</p>
    <p v-for="w in plan.warnings" :key="w" class="subtle small">提示：{{ w }}</p>
    <p class="subtle small">这是预览，尚未写入题单；需要落地请在对话中提出方案并确认。</p>
  </div>
  <p v-else class="quiet-empty">暂时没有可用的计划预览。</p>
</template>
