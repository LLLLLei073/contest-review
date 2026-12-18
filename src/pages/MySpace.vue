<script setup lang="ts">
import { useSection } from '../sections';
import TrainingStatsBlock from '../components/mydata/TrainingStatsBlock.vue';
import ReviewRecordsBlock from '../components/mydata/ReviewRecordsBlock.vue';

/**
 * 我的：个人训练数据的存放点，也是移动端二级页面的可达入口。
 * 两段都是只读数据 —— 训练统计 / 复盘记录；
 * 写操作（复盘编辑）仍留在各自的详情页。
 */
const section = useSection(['stats', 'reviews'] as const, 'stats');
const tabs = [
  { id: 'stats', label: '训练统计' },
  { id: 'reviews', label: '复盘记录' },
] as const;
</script>
<template>
  <div class="page-head">
    <div>
      <h1>我的</h1>
      <p>个人训练数据都在这里，可随时查看。</p>
    </div>
  </div>

  <nav class="my-links" aria-label="常用入口">
    <RouterLink to="/problems">错题库 →</RouterLink>
    <RouterLink to="/contests">比赛复盘 →</RouterLink>
    <RouterLink to="/settings?view=backup">备份与恢复 →</RouterLink>
    <RouterLink to="/settings">设置与数据 →</RouterLink>
  </nav>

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
  <ReviewRecordsBlock v-else />

  <nav class="my-more" aria-label="更多入口">
    <span class="small subtle">更多入口</span>
    <RouterLink to="/">星澪教练</RouterLink>
    <RouterLink to="/statistics">训练统计</RouterLink>
    <RouterLink to="/insights">数据中心</RouterLink>
    <RouterLink to="/knowledge">知识中心</RouterLink>
  </nav>
</template>
<style scoped>
.my-links {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  margin-bottom: var(--space-4);
  font-size: var(--text-sm);
}
.my-links a {
  color: var(--highlight);
}
.my-links a:hover {
  text-decoration: underline;
}
.my-tabs {
  margin-bottom: var(--space-4);
}
.my-more {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-2) var(--space-4);
  margin-top: var(--space-5);
  padding-top: var(--space-3);
  border-top: 1px solid var(--line);
  color: var(--muted);
  font-size: var(--text-sm);
}
.my-more a {
  color: var(--muted);
}
.my-more a:hover {
  color: var(--highlight);
}
</style>
