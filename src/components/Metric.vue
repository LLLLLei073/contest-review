<script setup lang="ts">
/**
 * 指标块：收敛散落在 .metrics / .agent-stats 里的重复标记。
 * 保留 `.metric` 类名，兼容既有按文本定位的断言。
 */
withDefaults(
  defineProps<{
    label: string;
    value: string | number;
    unit?: string;
    hint?: string;
    accent?: boolean;
  }>(),
  { unit: '', hint: '', accent: false },
);
</script>
<template>
  <div class="metric" :class="{ accent }">
    <span>{{ label }}</span>
    <strong class="num">{{ value }}<small v-if="unit">{{ unit }}</small></strong>
    <p v-if="hint">{{ hint }}</p>
  </div>
</template>
