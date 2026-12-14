<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { fullDay } from '../../api';
import type { AgentRecord } from '../../../shared/agent-domain';

type Session = Extract<AgentRecord, { kind: 'session' }> & {
  messageCount?: number;
  lastActivityAt?: string;
};

/**
 * 历史会话抽屉。
 *
 * 对话记录一直存在本地库里，这里是翻回它们的入口：
 * 按首条消息命名的标题、消息数与最后活动时间都在一行里，
 * 可以切换、重命名、删除，也可以直接开一段新对话。
 */
const open = defineModel<boolean>({ required: true });
const props = defineProps<{ sessions: Session[]; selected: string; busy: boolean }>();
const emit = defineEmits<{
  select: [id: string];
  create: [];
  rename: [id: string, title: string];
  remove: [id: string];
}>();
const dialog = ref<HTMLDialogElement>();
const query = ref('');
const editing = ref('');
const draft = ref('');
watch(
  open,
  async (value) => {
    await nextTick();
    if (value) dialog.value?.showModal();
    else dialog.value?.close();
  },
  { immediate: true },
);
/** 新会话还没起名字时的占位标题；服务端会用首条消息把它换掉。 */
const DEFAULT_TITLE = '与星澪的对话';
/** 上下文会话的固定名字：题号 / 比赛 / 月份 / 知识点。 */
function contextTitle(s: Session): string {
  if (s.context.kind === 'problem') return s.context.problemKey;
  if (s.context.kind === 'contest')
    return s.context.source.toUpperCase() + ' · ' + s.context.contestId;
  if (s.context.kind === 'monthly') return s.context.month + ' 月报';
  if (s.context.kind === 'skill') return '知识点 · ' + s.context.skillId;
  return '';
}
/**
 * 标题优先用会话自己的名字：首条消息带出来的，或者用户改过的。
 * 还没有名字的上下文会话退回题号 / 比赛这类固定名字。
 */
function title(s: Session) {
  if (s.title && s.title !== DEFAULT_TITLE) return s.title;
  return contextTitle(s) || s.title;
}
/** 检索时上下文名也算进去：题号、比赛名照样找得到。 */
function haystack(s: Session) {
  return [s.title, contextTitle(s)].join(' ').toLowerCase();
}
const filtered = computed(() =>
  props.sessions
    .slice()
    .sort((a, b) =>
      (b.lastActivityAt ?? b.createdAt).localeCompare(a.lastActivityAt ?? a.createdAt),
    )
    .filter((s) => haystack(s).includes(query.value.toLowerCase())),
);
function startRename(s: Session) {
  editing.value = s.id;
  draft.value = s.title;
}
function commitRename() {
  const id = editing.value;
  const value = draft.value.trim();
  editing.value = '';
  if (id && value) emit('rename', id, value);
}
</script>
<template>
  <dialog
    v-if="open"
    ref="dialog"
    class="session-drawer"
    aria-labelledby="session-title"
    @close="open = false"
  >
    <div class="section-head">
      <h2 id="session-title">历史对话</h2>
      <button class="small-button" @click="open = false">关闭历史对话</button>
    </div>
    <p class="subtle small">对话只存在这台设备上。点一段就能接着聊。</p>
    <div class="button-row">
      <button class="button small" :disabled="busy" @click="emit('create')">新对话</button>
    </div>
    <label class="small subtle"
      >检索对话<input v-model="query" placeholder="题号、比赛或名称"
    /></label>
    <div class="astra-session-list" aria-label="会话列表">
      <article
        v-for="s in filtered"
        :key="s.id"
        class="session-item"
        :class="{ active: selected === s.id }"
      >
        <template v-if="editing === s.id">
          <label class="sr-only" :for="'session-rename-' + s.id">重命名会话</label>
          <input
            :id="'session-rename-' + s.id"
            v-model="draft"
            maxlength="60"
            @keydown.enter.prevent="commitRename"
            @keydown.esc.prevent="editing = ''"
          />
          <div class="button-row">
            <button class="button small" @click="commitRename">保存</button>
            <button class="button small" @click="editing = ''">取消</button>
          </div>
        </template>
        <template v-else>
          <button
            class="session-open"
            type="button"
            :aria-pressed="selected === s.id"
            :disabled="busy"
            @click="emit('select', s.id)"
          >
            <span class="session-name">{{ title(s) }}</span>
            <small class="subtle">
              {{ contextTitle(s) && contextTitle(s) !== title(s) ? contextTitle(s) + ' · ' : ''
              }}{{ fullDay(s.lastActivityAt ?? s.createdAt) }} · {{ s.messageCount ?? 0 }} 条消息
            </small>
          </button>
          <div class="button-row">
            <button class="button small" :disabled="busy" @click="startRename(s)">重命名</button>
            <button class="button small" :disabled="busy" @click="emit('remove', s.id)">删除</button>
          </div>
        </template>
      </article>
      <p v-if="!filtered.length" class="small subtle">没有匹配的对话。</p>
    </div>
  </dialog>
</template>
<style scoped>
.session-drawer {
  position: fixed;
  inset: 16px 16px 16px auto;
  margin: 0;
  width: min(430px, calc(100vw - 32px));
  max-height: calc(100dvh - 32px);
  border: 1px solid var(--line);
  border-radius: 16px;
  padding: 24px;
  background: var(--paper);
  color: var(--ink);
  overflow: auto;
}
.session-drawer::backdrop {
  background: var(--shadow-color);
}
.session-drawer > label {
  display: block;
  margin: 16px 0;
}
.session-item {
  display: grid;
  gap: 8px;
  padding: 12px 0;
  border-bottom: 1px solid var(--line);
}
.session-item.active .session-name {
  color: var(--highlight);
}
.session-open {
  display: grid;
  gap: 2px;
  /* 全局按钮样式把内容居中，这里改回左对齐：标题与时间都贴左。 */
  justify-content: stretch;
  width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ink);
  font-size: var(--text-base);
  text-align: left;
  cursor: pointer;
}
.session-name {
  font-weight: 600;
}
</style>
