<script setup lang="ts">
import { computed } from 'vue';
import type { AgentRecord } from '../../../shared/agent-domain';
import {
  proposalActionLabels,
  proposalResultView,
  proposalStatusLabels,
  proposalView,
  type ProposalField,
} from '../../../shared/proposal-view';
const props = defineProps<{
  proposal: Extract<AgentRecord, { kind: 'proposal' }>;
  busy: boolean;
}>();
const emit = defineEmits<{ decide: [id: string, approve: boolean] }>();

/** 标题、摘要与前后对照都来自共享呈现层：原始 JSON 只留在折叠区。 */
const title = computed(() => proposalActionLabels[props.proposal.action] ?? '数据变更');
const status = computed(() => proposalStatusLabels[props.proposal.status] ?? props.proposal.status);
const view = computed(() => proposalView(props.proposal.action, props.proposal.preview));
const result = computed(() =>
  props.proposal.result ? proposalResultView(props.proposal.action, props.proposal.result) : null,
);
const changed = computed(() => new Set(view.value.changedFields));
const isChanged = (field: ProposalField) => changed.value.has(field.label);
</script>
<template>
  <article class="astra-proposal" :aria-label="title" data-testid="proposal-card">
    <header class="astra-proposal__head">
      <h3>{{ title }} · {{ status }}</h3>
      <span v-if="view.changed" class="astra-proposal__tag">有改动</span>
    </header>
    <div class="astra-proposal__view" data-testid="proposal-view">
      <p class="astra-proposal__summary">{{ view.summary }}</p>
      <div v-if="view.before.length || view.after.length" class="astra-proposal__diff">
        <section v-if="view.before.length" class="astra-proposal__side">
          <h4>修改前</h4>
          <dl>
            <template v-for="field in view.before" :key="'before-' + field.label">
              <dt>{{ field.label }}</dt>
              <dd :class="{ 'is-changed': isChanged(field) }">
                <span v-if="field.value">{{ field.value }}</span>
                <ul v-if="field.items?.length" class="astra-proposal__items">
                  <li v-for="(item, index) in field.items" :key="index">{{ item }}</li>
                </ul>
              </dd>
            </template>
          </dl>
        </section>
        <section v-if="view.after.length" class="astra-proposal__side">
          <h4>修改后</h4>
          <dl>
            <template v-for="field in view.after" :key="'after-' + field.label">
              <dt>{{ field.label }}</dt>
              <dd :class="{ 'is-changed': isChanged(field) }">
                <span v-if="field.value">{{ field.value }}</span>
                <ul v-if="field.items?.length" class="astra-proposal__items">
                  <li v-for="(item, index) in field.items" :key="index">{{ item }}</li>
                </ul>
              </dd>
            </template>
          </dl>
        </section>
      </div>
      <p v-else class="small subtle">方案细节已折叠在下方「查看原始数据」。</p>
    </div>
    <p v-if="proposal.status === 'pending'" class="small subtle">
      核对变更前后内容；确认时会再次检查当前学习数据。
    </p>

    <div v-if="proposal.status === 'pending'" class="button-row">
      <button class="button primary" :disabled="busy" @click="emit('decide', proposal.id, true)">
        {{ proposal.action === 'battle' ? '确认并开战' : '确认执行' }}</button
      ><button class="button" :disabled="busy" @click="emit('decide', proposal.id, false)">拒绝</button>
    </div>
    <div v-if="result?.link" class="button-row">
      <RouterLink class="button primary" :to="result.link.href">{{ result.link.label }}</RouterLink>
    </div>
    <p v-if="proposal.status === 'expired'" class="small">资料或流程已变化，请重新生成方案。</p>

    <div v-if="result" class="astra-proposal__result" data-testid="proposal-result">
      <h4>执行结果</h4>
      <p v-if="result.summary" class="astra-proposal__summary">{{ result.summary }}</p>
      <dl v-if="result.fields.length">
        <template v-for="field in result.fields" :key="'result-' + field.label">
          <dt>{{ field.label }}</dt>
          <dd>
            <span v-if="field.value">{{ field.value }}</span>
            <ul v-if="field.items?.length" class="astra-proposal__items">
              <li v-for="(item, index) in field.items" :key="index">{{ item }}</li>
            </ul>
          </dd>
        </template>
      </dl>
    </div>

    <details class="astra-proposal__raw" data-testid="proposal-raw">
      <summary>查看原始数据</summary>
      <pre>{{ view.raw }}</pre>
      <pre v-if="result?.raw">{{ result.raw }}</pre>
    </details>
  </article>
</template>
