<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { api } from '../api';
import CardHost from './CardHost.vue';
import type { AgentRecord } from '../../shared/agent-domain';

type Artifact = Extract<AgentRecord, { kind: 'artifact' }>;
type Status = { configured: boolean; hasOwner: boolean; mode: 'agent' | 'classic' };

const props = withDefaults(
  defineProps<{
    /** 直调的工具名（只读白名单内）。 */
    tool: string;
    input?: Record<string, unknown>;
    compact?: boolean;
  }>(),
  { input: () => ({}), compact: false },
);

const status = ref<Status | null>(null);
const artifact = ref<Artifact | null>(null);
const error = ref('');
const loading = ref(false);
const agentReady = computed(() => status.value?.mode === 'agent');

async function load() {
  artifact.value = null;
  error.value = '';
  if (!agentReady.value) return;
  loading.value = true;
  try {
    artifact.value = await api<Artifact>('/agent/tool', {
      name: props.tool,
      input: props.input,
    });
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}

onMounted(async () => {
  try {
    status.value = await api<Status>('/agent/status');
  } catch {
    status.value = null;
  }
  await load();
});
watch(
  () => [props.tool, JSON.stringify(props.input)],
  () => void load(),
);
</script>

<template>
  <!-- Agent 视角放在经典页面之后：不改变既有页面的布局与首屏位置。 -->
  <section v-if="agentReady" class="agent-view-panel">
    <p class="eyebrow">ASTRA VIEW</p>
    <p v-if="loading" class="subtle small" role="status">星澪正在读取真实记录…</p>
    <CardHost v-else-if="artifact" :artifact="artifact" :compact="compact" />
    <p v-else-if="error" class="subtle small">{{ error }}</p>
    <RouterLink class="subtle small" to="/">在对话中继续 →</RouterLink>
  </section>
</template>
