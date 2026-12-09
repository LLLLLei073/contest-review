<script setup lang="ts">
// 数据中心两页（/insights 数据总览、/statistics 训练统计）共用的子视图切换条。
// 与各页 content-switcher 同一套排版语言；跨页切换保留统计来源参数。
import { computed } from 'vue';
import { useRoute } from 'vue-router';
const route = useRoute();
const tabs = computed(() => {
  const source = typeof route.query.source === 'string' ? { source: route.query.source } : {};
  return [
    { to: '/insights', label: '数据总览', query: source },
    { to: '/statistics', label: '训练统计', query: source },
  ];
});
</script>
<template>
  <nav class="content-switcher data-center-tabs" aria-label="数据中心内容">
    <RouterLink
      v-for="tab in tabs"
      :key="tab.to"
      :to="{ path: tab.to, query: tab.query }"
      :class="{ active: route.path === tab.to }"
      :aria-current="route.path === tab.to ? 'page' : undefined"
    >
      {{ tab.label }}
    </RouterLink>
  </nav>
</template>
