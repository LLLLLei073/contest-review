<script lang="ts">
export type AttemptResult = 'independent' | 'hint' | 'failed';
</script>
<script setup lang="ts">
import { ref, watch } from 'vue';

const props = withDefaults(
  defineProps<{
    /** 「独立做对」是否可用：需要当天 AC 证据（CF 同步或 AcM 判题）。 */
    canIndependent?: boolean;
    /** 打开表单时的默认结果。 */
    defaultResult?: AttemptResult;
    busy?: boolean;
    /** 提交按钮前的附加禁用条件（如复盘笔记未保存）。 */
    blocked?: boolean;
    /** 提交按钮文案；缺省按是否有 AC 证据显示「保存评价/记录尝试」。 */
    label?: string;
    /** 紧凑布局：题单内嵌使用（选择与耗时同行）。 */
    inline?: boolean;
  }>(),
  {
    canIndependent: false,
    defaultResult: 'hint',
    busy: false,
    blocked: false,
    label: '',
    inline: false,
  },
);
const emit = defineEmits<{
  'update:result': [value: AttemptResult];
  submit: [payload: { result: AttemptResult; minutes: number; note: string }];
}>();

const result = ref<AttemptResult>(props.defaultResult);
const minutes = ref(0);
const note = ref('');

watch(
  () => props.defaultResult,
  (value) => {
    result.value = value;
  },
);
watch(result, (value) => emit('update:result', value));

function reset() {
  result.value = props.defaultResult;
  minutes.value = 0;
  note.value = '';
}
defineExpose({ reset });

function submit() {
  emit('submit', { result: result.value, minutes: minutes.value, note: note.value });
}
</script>
<template>
  <form :class="['attempt-form', { inline }]" @submit.prevent="submit">
    <label
      >重做结果<select v-model="result">
        <option value="independent" :disabled="!canIndependent">独立做对（需当天 AC）</option>
        <option value="hint">借助提示</option>
        <option value="failed">仍未做出</option>
      </select></label
    ><label
      >耗时（分钟）<input v-model.number="minutes" required type="number" min="0" step="0.5"
    /></label>
    <textarea
      v-model="note"
      rows="3"
      aria-label="补充笔记"
      placeholder="补充笔记（可选）"
      maxlength="100000"
    ></textarea>
    <slot />
    <button class="primary" :class="{ wide: !inline }" :disabled="busy || blocked">
      {{ label || (canIndependent ? '保存评价' : '记录尝试') }}
    </button>
  </form>
</template>
<style scoped>
.attempt-form {
  display: grid;
  gap: 10px;
}
.attempt-form label {
  display: grid;
  gap: 5px;
  font-size: var(--text-xs);
  color: var(--muted);
}
.attempt-form.inline {
  margin-top: 16px;
  padding: 15px;
  border-radius: 8px;
  background: var(--paper);
  grid-template-columns: 1fr 100px;
}
.attempt-form.inline label {
  font-size: 10px;
  gap: 3px;
}
.attempt-form.inline textarea {
  grid-column: 1 / -1;
  width: 100%;
}
</style>
