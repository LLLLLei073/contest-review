<script setup lang="ts">
import { computed } from 'vue';
import type { ProblemRow } from '../../../shared/domain';
import type { CFSubmission, Attempt } from '../../../shared/domain';
import { statusLabels } from '../../api';

interface DetailPayload {
  problem: ProblemRow;
  submissions: CFSubmission[];
  attempts: Attempt[];
}
const props = defineProps<{ payload: DetailPayload }>();
const problem = computed(() => props.payload?.problem);
const submissions = computed(() => props.payload?.submissions ?? []);
const attempts = computed(() => props.payload?.attempts ?? []);
const failures = computed(() => submissions.value.filter((s) => s.verdict && s.verdict !== 'OK').length);
</script>
<template>
  <div v-if="problem" class="agent-card-body">
    <div class="agent-card-title-row">
      <strong>{{ problem.name }}</strong>
      <span class="rating">{{ problem.rating ?? '—' }}</span>
      <span class="badge" :class="problem.review.status">{{ statusLabels[problem.review.status] }}</span>
    </div>
    <p class="subtle small">
      {{ problem.source === 'atcoder' ? 'AtCoder · ' + problem.key.slice(8) : problem.key.replace(':', '') }}
      · 提交 {{ submissions.length }} 次 · 失败 {{ failures }} 次 · 重做记录 {{ attempts.length }} 条
    </p>
    <div class="tag-line">
      <span v-for="tag in (problem.source === 'atcoder' ? problem.review.categories : problem.tags).slice(0, 6)" :key="tag">{{ tag }}</span>
      <span v-if="!(problem.source === 'atcoder' ? problem.review.categories : problem.tags).length">暂无标签</span>
    </div>
    <p v-if="problem.review.reasons.length" class="subtle small">错因：{{ problem.review.reasons.join('、') }}</p>
    <RouterLink class="small-button" :to="'/problems/' + encodeURIComponent(problem.key)">打开完整复盘</RouterLink>
  </div>
  <p v-else class="quiet-empty">题目不存在或不属于当前账号。</p>
</template>
