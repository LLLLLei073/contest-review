<script setup lang="ts">
import AgentPanel from '../cards/AgentPanel.vue';
import Insights from './Insights.vue';
</script>

<template>
  <!-- 经典数据中心保持原样；Agent 视角卡片追加在页面之后。 -->
  <Insights />
  <AgentPanel tool="training_stats" />
</template>
