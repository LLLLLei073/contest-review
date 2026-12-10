<script setup lang="ts">
import { computed, ref } from 'vue';
import type { TrainingDay, TrainingTask } from '../../../shared/training';
import { api, dataRevision, notify, settings } from '../../api';
import TrainingLane from '../../components/training/TrainingLane.vue';
import AttemptForm, { type AttemptResult } from '../../components/training/AttemptForm.vue';

const props = defineProps<{ payload: { day: TrainingDay } }>();
const emit = defineEmits<{ refresh: [] }>();
const activeKey = ref('');
const busy = ref(false);
const day = computed(() => props.payload?.day ?? null);
const cf = computed(() => !!settings.value.activeHandle);
const goal = computed(() => day.value?.weeklyGoal ?? null);

function openAttempt(task: TrainingTask) {
  activeKey.value = activeKey.value === task.key ? '' : task.key;
}
async function saveAttempt(key: string, payload: { result: AttemptResult; minutes: number; note: string }) {
  busy.value = true;
  try {
    await api('/problems/' + encodeURIComponent(key) + '/attempts', payload);
    activeKey.value = '';
    dataRevision.value++;
    notify('结果已记录，复习日期已更新');
    emit('refresh');
  } catch (e) {
    notify((e as Error).message);
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <div class="agent-card-body">
    <p v-if="goal" class="subtle small">
      本周目标：{{ goal.mode === 'focus' ? '专注' : '均衡' }} · {{ goal.categories.join('、') }}
    </p>
    <p v-else class="subtle small">尚未选择本周目标，今天只会安排复习题。</p>
    <div class="daily-columns">
      <TrainingLane
        lane="review"
        :day="day"
        :loading="false"
        :plan-loading-notice="false"
        :cf="cf"
        @attempt="openAttempt"
      >
        <template #attempt="{ task }">
          <AttemptForm
            v-if="activeKey === task.key"
            inline
            :can-independent="task.redoAccepted"
            :default-result="task.redoAccepted || task.acmRedo ? 'independent' : 'hint'"
            :busy="busy"
            @submit="saveAttempt(task.key, $event)"
          />
        </template>
      </TrainingLane>
      <TrainingLane
        lane="new"
        :day="day"
        :loading="false"
        :plan-loading-notice="false"
        :cf="cf"
      />
    </div>
  </div>
</template>
