<script setup lang="ts">
import { computed } from 'vue';
import type { BattleItemView } from '../../../shared/battle-service';

/**
 * 连战作答后的简要讲解：只展示仓库里真实存在的复盘记录与 AI 错因分析，
 * 没有沉淀时明确提示去详情页补充或打开解题助手，不编造评测结论。
 */
const props = defineProps<{
  item: BattleItemView;
  showLinks?: boolean;
}>();

const statusLabels: Record<string, string> = {
  pending: '待复盘',
  reviewing: '复习中',
  mastered: '已掌握',
};
const review = computed(() => props.item.review);
const ai = computed(() => props.item.ai);
const hasReview = computed(
  () =>
    !!review.value &&
    !!(review.value.wrongIdea || review.value.rootCause || review.value.solution || review.value.complexity),
);
const hasAi = computed(
  () =>
    !!ai.value &&
    !!(ai.value.errorAnalysis || ai.value.approachEvaluation || ai.value.knowledgePoints.length),
);
const statusLabel = computed(() => {
  const status = props.item.feedback?.status ?? review.value?.status;
  return status ? (statusLabels[status] ?? status) : '';
});
</script>

<template>
  <section class="battle-explain" aria-label="简要讲解">
    <h3>简要讲解</h3>
    <template v-if="review && hasReview">
      <div class="battle-explain__meta">
        <span v-if="statusLabel">当前状态：{{ statusLabel }}</span>
        <span v-if="item.feedback?.nextReviewDay">下次复习：{{ item.feedback.nextReviewDay }}</span>
        <span v-if="item.feedback?.reasons?.length">错因：{{ item.feedback.reasons.join('、') }}</span>
      </div>
      <dl class="battle-explain__list">
        <template v-if="review.wrongIdea">
          <dt>当时的思路</dt>
          <dd>{{ review.wrongIdea }}</dd>
        </template>
        <template v-if="review.rootCause">
          <dt>问题根源</dt>
          <dd>{{ review.rootCause }}</dd>
        </template>
        <template v-if="review.solution">
          <dt>正确解法</dt>
          <dd>{{ review.solution }}</dd>
        </template>
        <template v-if="review.complexity">
          <dt>复杂度</dt>
          <dd>{{ review.complexity }}</dd>
        </template>
      </dl>
    </template>
    <template v-else-if="ai && hasAi">
      <dl class="battle-explain__list">
        <template v-if="ai.approachEvaluation">
          <dt>思路评价</dt>
          <dd>{{ ai.approachEvaluation }}</dd>
        </template>
        <template v-if="ai.errorAnalysis">
          <dt>错误分析</dt>
          <dd>{{ ai.errorAnalysis }}</dd>
        </template>
        <template v-if="ai.knowledgePoints.length">
          <dt>知识点</dt>
          <dd>{{ ai.knowledgePoints.join('、') }}</dd>
        </template>
      </dl>
    </template>
    <p v-else class="battle-explain__empty">
      这道题还没有沉淀复盘或 AI 讲解；可以到题目详情补充错因，或打开解题助手获取提示。
    </p>
    <div v-if="showLinks" class="battle-explain__links">
      <RouterLink :to="item.detailHref" class="agent-action">查看题目详情 →</RouterLink>
      <RouterLink :to="item.assistantHref" class="agent-action">打开解题助手 →</RouterLink>
      <a
        :href="item.problem.url"
        target="_blank"
        rel="noopener noreferrer"
        class="agent-action"
      >
        打开原题 ↗
      </a>
    </div>
  </section>
</template>

<style scoped>
.battle-explain {
  display: grid;
  gap: 8px;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--home-card-border);
}
.battle-explain h3 {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 650;
  color: var(--ink);
}
.battle-explain__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  color: var(--muted);
  font-size: var(--text-xs);
  line-height: 1.5;
}
.battle-explain__list {
  display: grid;
  gap: 8px;
  margin: 0;
}
.battle-explain__list dt {
  color: var(--muted);
  font-size: var(--text-xs);
  font-weight: 600;
}
.battle-explain__list dd {
  margin: 2px 0 0;
  color: color-mix(in srgb, var(--ink) 88%, var(--muted));
  font-size: 12.5px;
  line-height: 1.65;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.battle-explain__empty {
  margin: 0;
  color: var(--muted);
  font-size: var(--text-xs);
  line-height: 1.6;
}
.battle-explain__links {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  font-size: var(--text-sm);
}
</style>
