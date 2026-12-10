<script setup lang="ts">
import { computed } from 'vue';
import type { AgentRecord } from '../../shared/agent-domain';
import { cardDefinition } from './registry';
const props = withDefaults(
  defineProps<{ artifact: Extract<AgentRecord, { kind: 'artifact' }>; compact?: boolean }>(),
  { compact: false },
);
const emit = defineEmits<{ refresh: [] }>();
const definition = computed(() => cardDefinition(props.artifact.artifactKind));
</script>
<template>
  <section class="agent-card" :aria-label="artifact.title">
    <header class="agent-card-head">
      <!-- 标题不用 heading 角色：卡片常与经典页面同页出现，重复的标题会让
           「按标题取元素」的无障碍定位器命中多个节点。区域名称由 aria-label 提供。 -->
      <p class="agent-card-title">{{ artifact.title }}</p>
      <span v-if="artifact.subtitle" class="subtle small">{{ artifact.subtitle }}</span>
    </header>
    <component
      :is="definition.component"
      v-if="definition"
      :payload="artifact.payload"
      :actions="artifact.actions"
      :compact="compact"
      @refresh="emit('refresh')"
    />
    <p v-else class="subtle small">该卡片类型暂未实现：{{ artifact.artifactKind }}</p>
  </section>
</template>
