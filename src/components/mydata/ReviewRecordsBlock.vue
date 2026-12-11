<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '../../api';
import Metric from '../Metric.vue';

/**
 * 复盘记录（只读）。
 * 数据源与比赛复盘页同源：/api/review/contests 返回全部关联比赛（含 CF 与 AtCoder）。
 * 写操作（复盘编辑、批量复盘、筛选）仍留在 /contests。
 */
type ContestRow = {
  key: string;
  source: string;
  id: number | string;
  name: string;
  startTimeSeconds?: number;
  analysisStatus: string;
  analysisScore: number | null;
};

const rows = ref<ContestRow[]>([]);
const loading = ref(true);
const error = ref('');

const sourceLabel: Record<string, string> = { cf: 'CF', atcoder: 'AtCoder', xcpc: 'XCPC' };
const statusLabel: Record<string, string> = {
  analyzed: '已写复盘',
  pending: '待写复盘',
  missing: '缺少记录',
};

function day(seconds?: number) {
  if (!seconds) return '时间待补全';
  return new Date(seconds * 1000).toISOString().slice(0, 10);
}

onMounted(async () => {
  try {
    rows.value = await api<ContestRow[]>('/review/contests');
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
});
</script>
<template>
  <div class="review-records">
    <p v-if="loading" class="quiet-empty" role="status">正在读取复盘记录…</p>
    <p v-else-if="error" class="alert error" role="alert">{{ error }}</p>
    <p v-else-if="!rows.length" class="quiet-empty">还没有关联比赛；同步提交记录后会自动归集。</p>
    <template v-else>
      <div class="metrics">
        <Metric label="关联比赛" :value="rows.length" unit="场" />
        <Metric label="已写复盘" :value="rows.filter((r) => r.analysisStatus === 'analyzed').length" unit="场" />
        <Metric
          label="待写复盘"
          :value="rows.filter((r) => r.analysisStatus !== 'analyzed').length"
          unit="场"
        />
      </div>
      <ul class="review-record-list">
        <li v-for="row in rows" :key="row.key">
          <span class="review-record__source">{{ sourceLabel[row.source] ?? row.source }}</span>
          <span class="review-record__name">{{ row.name }}</span>
          <span class="review-record__day">{{ day(row.startTimeSeconds) }}</span>
          <span class="review-record__status">{{
            statusLabel[row.analysisStatus] ?? row.analysisStatus
          }}</span>
          <span class="review-record__score num">{{
            row.analysisScore == null ? '—' : row.analysisScore + '/100'
          }}</span>
        </li>
      </ul>
    </template>
  </div>
</template>
<style scoped>
.review-record-list {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
.review-record-list li {
  display: flex;
  align-items: baseline;
  gap: var(--space-3);
  flex-wrap: wrap;
  padding: var(--space-2) 0;
  border-bottom: 1px solid var(--line);
}
.review-record__source {
  color: var(--highlight);
  font-size: var(--text-xs);
  min-width: 48px;
}
.review-record__name {
  flex: 1;
  min-width: 160px;
}
.review-record__day,
.review-record__status {
  color: var(--muted);
  font-size: var(--text-xs);
}
.review-record__score {
  font-variant-numeric: tabular-nums;
}
</style>
