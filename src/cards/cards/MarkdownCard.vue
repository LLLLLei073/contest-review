<script setup lang="ts">
import { computed } from 'vue';
import Markdown from '../../components/Markdown.vue';

const props = defineProps<{ payload: { text?: string } | string }>();
const text = computed(() => (typeof props.payload === 'string' ? props.payload : props.payload?.text ?? ''));
</script>
<template>
  <div class="agent-card-body">
    <Markdown v-if="text" :text="text" />
    <p v-else class="quiet-empty">（空内容）</p>
  </div>
</template>
