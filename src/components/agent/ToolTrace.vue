<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{ name: string; summary?: string; href?: string | null }>();
/**
 * 一行式工具轨迹。
 *
 * 对话里只点出「调用了什么工具」和一句摘要；
 * 真实数据不铺在对话里，点链接去对应页面看。
 */
const brief = computed(() => {
  const text = (props.summary ?? '').trim();
  if (!text) return '';
  return text.length > 60 ? text.slice(0, 60) + '…' : text;
});
</script>
<template>
  <p class="agent-trace">
    <span class="agent-trace-name">{{ name }}</span>
    <span v-if="brief" class="subtle small">{{ brief }}</span>
    <RouterLink v-if="href" class="agent-trace-link" :to="href">查看数据</RouterLink>
  </p>
</template>
