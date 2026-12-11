<script setup lang="ts">
import { computed, ref } from 'vue';
import type { AgentRecord } from '../../shared/agent-domain';
import { cardDefinition } from './registry';
import { runAction, type ArtifactAction } from '../agent/commands';
import { useConfirm } from '../composables/useConfirm';

const props = withDefaults(
  defineProps<{ artifact: Extract<AgentRecord, { kind: 'artifact' }>; compact?: boolean }>(),
  { compact: false },
);
const emit = defineEmits<{ refresh: [] }>();
const definition = computed(() => cardDefinition(props.artifact.artifactKind));
const { confirmDialog } = useConfirm();

const actions = computed<ArtifactAction[]>(() => props.artifact.actions ?? []);
/** read：只读结果；draft：可采用的草稿；commit：必须人点确认的写操作。 */
const kind = computed<'read' | 'draft' | 'commit'>(() => {
  if (!actions.value.length) return 'read';
  return actions.value.some((action) => action.confirm) ? 'commit' : 'draft';
});
const statusLine = computed(() =>
  kind.value === 'read' ? `已读取 ${props.artifact.title} · 思考完成` : '',
);
const receipt = ref('');
const busy = ref(false);

async function invoke(action: ArtifactAction) {
  if (busy.value) return;
  busy.value = true;
  receipt.value = '';
  try {
    if (action.confirm && !(await confirmDialog(action.confirm))) return;
    await runAction(action);
    receipt.value = `${action.label} 已完成`;
    emit('refresh');
  } catch (error) {
    receipt.value = `${action.label} 失败：${(error as Error).message}`;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <section class="agent-card" :data-kind="kind" :aria-label="artifact.title">
    <header class="agent-card-head">
      <!-- 标题不用 heading 角色：卡片常与经典页面同页出现，重复的标题会让
           「按标题取元素」的无障碍定位器命中多个节点。区域名称由 aria-label 提供。 -->
      <p class="agent-card-title">{{ artifact.title }}</p>
      <span v-if="artifact.subtitle" class="subtle small">{{ artifact.subtitle }}</span>
    </header>
    <p v-if="statusLine" class="agent-status">{{ statusLine }}</p>
    <component
      :is="definition.component"
      v-if="definition"
      :payload="artifact.payload"
      :actions="artifact.actions"
      :compact="compact"
      @refresh="emit('refresh')"
    />
    <p v-else class="subtle small">该卡片类型暂未实现：{{ artifact.artifactKind }}</p>
    <footer v-if="actions.length" class="agent-card-actions">
      <button
        v-for="(action, index) in actions"
        :key="action.id"
        type="button"
        :class="index === 0 ? 'cta' : 'agent-action'"
        :disabled="busy"
        @click="invoke(action)"
      >
        {{ action.label }}
      </button>
      <span v-if="receipt" class="agent-receipt">{{ receipt }}</span>
    </footer>
  </section>
</template>
