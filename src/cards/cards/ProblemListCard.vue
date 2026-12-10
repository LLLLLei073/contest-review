<script setup lang="ts">
import { computed } from 'vue';
import type { ProblemRow } from '../../../shared/domain';
import ProblemTable from '../../components/ProblemTable.vue';

const props = withDefaults(
  defineProps<{ payload: { items: ProblemRow[]; total: number }; compact?: boolean }>(),
  { compact: false },
);
const items = computed(() => props.payload?.items ?? []);
const total = computed(() => props.payload?.total ?? items.value.length);
</script>
<template>
  <div class="agent-card-body">
    <p class="subtle small">
      共命中 {{ total }} 题{{ total > items.length ? `，显示前 ${items.length} 题` : '' }}
    </p>
    <ul v-if="compact" class="agent-card-list">
      <li v-for="p in items.slice(0, 12)" :key="p.key">
        <RouterLink :to="'/problems/' + encodeURIComponent(p.key)">{{ p.name }}</RouterLink>
        <span class="mono">{{ p.rating ?? '—' }}</span>
        <span class="subtle small">{{ p.review.status === 'mastered' ? '已掌握' : p.review.status === 'reviewing' ? '复习中' : '待复盘' }}</span>
      </li>
    </ul>
    <ProblemTable v-else-if="items.length" :items="items" />
    <p v-if="!items.length" class="quiet-empty">没有符合条件的题目。</p>
  </div>
</template>
