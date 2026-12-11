<script setup lang="ts">
import { computed } from 'vue';
import { useSection } from '../sections';
import TrainingStatsBlock from '../components/mydata/TrainingStatsBlock.vue';
import ReviewRecordsBlock from '../components/mydata/ReviewRecordsBlock.vue';
import GrowthBlock from '../components/mydata/GrowthBlock.vue';
import { growth } from '../growth';

/**
 * 我的：个人训练数据的存放点。
 * 三段都是只读数据 —— 训练统计 / 复盘记录 / 成长与里程碑；
 * 写操作（收藏、装备、复盘编辑）仍留在各自的详情页。
 */
const section = useSection(['stats', 'reviews', 'growth'] as const, 'stats');
const tabs = [
  { id: 'stats', label: '训练统计' },
  { id: 'reviews', label: '复盘记录' },
  { id: 'growth', label: '成长与里程碑' },
] as const;
const growthLine = computed(() => (growth.value ? `Lv.${growth.value.level} · ${growth.value.xp} EXP` : ''));
</script>
<template>
  <div class="page-head">
    <div>
      <h1>我的</h1>
      <p>个人训练数据都在这里，可随时查看。</p>
    </div>
    <span v-if="growthLine" class="small subtle">{{ growthLine }}</span>
  </div>

  <nav class="content-switcher my-tabs" aria-label="我的数据分区">
    <button
      v-for="tab in tabs"
      :key="tab.id"
      :class="{ active: section === tab.id }"
      :aria-current="section === tab.id ? 'page' : undefined"
      @click="section = tab.id"
    >
      {{ tab.label }}
    </button>
  </nav>

  <TrainingStatsBlock
    v-if="section === 'stats'"
    active-section="overview"
    activity-part="records"
    source="all"
  />
  <ReviewRecordsBlock v-else-if="section === 'reviews'" />
  <GrowthBlock v-else />

  <RouterLink class="my-settings-link" to="/settings">设置与数据 →</RouterLink>
</template>
<style scoped>
.my-tabs {
  margin-bottom: var(--space-4);
}
.my-settings-link {
  display: inline-block;
  margin-top: var(--space-5);
  color: var(--muted);
  font-size: var(--text-sm);
}
.my-settings-link:hover {
  color: var(--highlight);
}
</style>
