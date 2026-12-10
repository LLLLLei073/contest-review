<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import AgentPanel from '../cards/AgentPanel.vue';
import Problems from './Problems.vue';
import ProblemDetail from './ProblemDetail.vue';

const route = useRoute();
const key = computed(() => (typeof route.params.key === 'string' ? route.params.key : ''));

function filtersFromQuery() {
  const q = route.query;
  const str = (key_: string) => (typeof q[key_] === 'string' ? (q[key_] as string).trim() : '');
  const num = (key_: string) => {
    const value = str(key_);
    return /^\d+$/.test(value) ? Number(value) : undefined;
  };
  return {
    q: str('q') || undefined,
    source: (['all', 'cf', 'atcoder', 'luogu'] as const).includes(str('source') as never)
      ? (str('source') as 'all' | 'cf' | 'atcoder' | 'luogu')
      : undefined,
    tag: str('tag') || undefined,
    status: (['pending', 'reviewing', 'mastered'] as const).includes(str('status') as never)
      ? (str('status') as 'pending' | 'reviewing' | 'mastered')
      : undefined,
    solved: (['yes', 'no'] as const).includes(str('solved') as never)
      ? (str('solved') as 'yes' | 'no')
      : undefined,
    due: str('due') === 'yes' ? ('yes' as const) : undefined,
    min: num('min'),
    max: num('max'),
  };
}
/** 题目详情走单题工具，错题库走批量检索；两者都由 Agent 面板直调只读工具。 */
const tool = computed(() => (key.value ? 'problem_detail' : 'problem_query'));
const input = computed(() => (key.value ? { problemKey: key.value } : filtersFromQuery()));
</script>
<template>
  <ProblemDetail v-if="key" :key="'detail-' + key" />
  <Problems v-else />
  <AgentPanel :tool="tool" :input="input" :compact="!key" />
</template>
