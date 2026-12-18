<script setup lang="ts">
import { computed } from 'vue';
import type { AgentRecord } from '../../../shared/agent-domain';
const props = defineProps<{
  proposal: Extract<AgentRecord, { kind: 'proposal' }>;
  busy: boolean;
}>();
const emit = defineEmits<{ decide: [id: string, approve: boolean] }>();
const labels = {
  review: '保存复盘笔记',
  card: '修改或确认经验卡',
  delete: '删除学习记录',
  weekly: '更新本周目标',
  transfer: '安排迁移任务',
  agent: '调整未来题单',
  plan: '调整每日题单',
  program: '启用长期训练计划',
  battle: '开启连战',
};
const statuses = { pending: '待确认', applied: '已执行', expired: '已失效', rejected: '已拒绝' };
const entry = computed(() => {
  if (props.proposal.action !== 'battle' || props.proposal.status !== 'applied' || !props.proposal.result)
    return null;
  try {
    const data = JSON.parse(props.proposal.result) as Record<string, unknown>;
    return typeof data['入口'] === 'string' && data['入口'].startsWith('/battle') ? data['入口'] : null;
  } catch {
    return null;
  }
});
</script>
<template>
  <article class="astra-proposal" :aria-label="labels[proposal.action]">
    <h3>{{ labels[proposal.action] }} · {{ statuses[proposal.status] }}</h3>
    <p v-if="proposal.status === 'pending'" class="small subtle">
      核对变更前后内容；确认时会再次检查当前学习数据。
    </p>
    <pre>{{ proposal.preview }}</pre>
    <div v-if="proposal.status === 'pending'" class="button-row">
      <button class="button primary" :disabled="busy" @click="emit('decide', proposal.id, true)">
        {{ proposal.action === 'battle' ? '确认并开战' : '确认执行' }}</button
      ><button class="button" :disabled="busy" @click="emit('decide', proposal.id, false)">拒绝</button>
    </div>
    <div v-if="entry" class="button-row">
      <RouterLink class="button primary" :to="entry">进入这局连战</RouterLink>
    </div>
    <p v-if="proposal.status === 'expired'" class="small">资料或流程已变化，请重新生成方案。</p>
    <details v-if="proposal.result">
      <summary>执行结果</summary>
      <pre>{{ proposal.result }}</pre>
    </details>
  </article>
</template>
