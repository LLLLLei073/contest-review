<script setup lang="ts">
import { computed } from 'vue';

interface KnowledgePayload {
  query: string;
  results: { id: string; title: string; url: string; excerpt: string }[];
}
const props = defineProps<{ payload: KnowledgePayload }>();
const results = computed(() => props.payload?.results ?? []);
</script>
<template>
  <div class="agent-card-body">
    <p class="subtle small">「{{ props.payload?.query }}」命中 {{ results.length }} 条</p>
    <ul class="agent-card-list">
      <li v-for="r in results" :key="r.id">
        <RouterLink v-if="r.url.startsWith('/')" :to="r.url">{{ r.title }}</RouterLink>
        <a v-else :href="r.url" target="_blank" rel="noopener noreferrer">{{ r.title }}</a>
        <p v-if="r.excerpt" class="subtle small">{{ r.excerpt }}</p>
      </li>
    </ul>
    <p v-if="!results.length" class="quiet-empty">没有找到相关资料。</p>
  </div>
</template>
