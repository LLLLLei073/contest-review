<script setup lang="ts">
import { computed } from 'vue';
import { useSection } from '../sections';
import DataCenterTabs from '../components/DataCenterTabs.vue';
import TrainingStatsBlock from '../components/mydata/TrainingStatsBlock.vue';

const source = useSection(['all', 'cf', 'atcoder', 'luogu'] as const, 'all', 'source');
const activeSection = useSection(
  ['overview', 'monthly', 'activity', 'diagnosis', 'battles'] as const,
  'overview',
);
const activityPart = useSection(['records', 'distribution', 'reasons'] as const, 'records', 'chart');

function showSection(id: string) {
  activeSection.value = id as typeof activeSection.value;
}
function showActivityPart(id: string) {
  activityPart.value = id as typeof activityPart.value;
}
const sections = [
  { id: 'overview', label: '训练概览' },
  { id: 'monthly', label: '月度报告' },
  { id: 'activity', label: '练习趋势' },
  { id: 'diagnosis', label: '学情诊断' },
  { id: 'battles', label: '连战记录' },
];
const activitySections = [
  { id: 'records', label: '重做与题单' },
  { id: 'distribution', label: '错因与算法分布' },
  { id: 'reasons', label: '错因变化' },
] as const;
const showActivity = computed(() => activeSection.value === 'activity');
</script>
<template>
  <div class="page-head statistics-head">
    <div>
      
      <h1>训练统计</h1>
      <p>找到反复出现的问题，让下一次练习更有方向。</p>
    </div>
    <div class="contest-filter statistics-source">
      <label
        >统计来源
        <select v-model="source">
          <option value="all">全部来源</option>
          <option value="cf">Codeforces</option>
          <option value="atcoder">AtCoder</option>
          <option value="luogu">洛谷</option>
        </select></label
      >
    </div>
  </div>
  <DataCenterTabs />
  <nav class="content-switcher" aria-label="训练统计内容">
    <button
      v-for="item in sections"
      :key="item.id"
      :class="{ active: activeSection === item.id }"
      :aria-current="activeSection === item.id ? 'page' : undefined"
      @click="showSection(item.id)"
    >
      {{ item.label }}
    </button>
  </nav>
  <nav v-if="showActivity" class="content-switcher sub-switcher" aria-label="练习趋势分区">
    <button
      v-for="item in activitySections"
      :key="item.id"
      :class="{ active: activityPart === item.id }"
      :aria-pressed="activityPart === item.id"
      @click="activityPart = item.id"
    >
      {{ item.label }}
    </button>
  </nav>
  <TrainingStatsBlock
    :active-section="activeSection"
    :activity-part="activityPart"
    :source="source"
    @update:active-section="showSection"
    @update:activity-part="showActivityPart"
  />
</template>

<style scoped>
.content-switcher {
  flex-wrap: nowrap;
}
.content-switcher button {
  white-space: nowrap;
}
</style>
