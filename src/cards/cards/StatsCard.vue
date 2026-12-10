<script setup lang="ts">
import { computed } from 'vue';

interface StatsPayload {
  evidence: { id: string; text: string }[];
  reasons: [string, number][];
}
const props = defineProps<{ payload: StatsPayload }>();
const evidence = computed(() => props.payload?.evidence ?? []);
const reasons = computed(() => props.payload?.reasons ?? []);
</script>
<template>
  <div class="agent-card-body">
    <p class="subtle small">学习证据 {{ evidence.length }} 条</p>
    <ul v-if="reasons.length" class="agent-card-list">
      <li v-for="[reason, count] in reasons" :key="reason">
        <span>{{ reason }}</span>
        <span class="mono">{{ count }}</span>
      </li>
    </ul>
    <p v-else class="quiet-empty">还没有错因数据，记录一次复盘后会出现。</p>
    <details v-if="evidence.length">
      <summary>查看证据摘要</summary>
      <ul class="agent-card-list">
        <li v-for="e in evidence.slice(0, 20)" :key="e.id">{{ e.text }}</li>
      </ul>
    </details>
  </div>
</template>
