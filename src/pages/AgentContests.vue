<script setup lang="ts">
import AgentPanel from '../cards/AgentPanel.vue';
import Contests from './Contests.vue';
</script>

<template>
  <!-- 经典复盘页面保持原样；Agent 视角卡片追加在页面之后。 -->
  <Contests />
  <AgentPanel tool="contest_report" />
</template>
