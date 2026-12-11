<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Search, ArrowUpRight, X } from 'lucide-vue-next';
import { navigation, pageEntries } from '../navigation';
import { commands, runCommand } from '../agent/commands';
import { api } from '../api';

interface PaletteItem {
  id: string;
  label: string;
  caption: string;
  to: string;
  group: string;
  /** 命令 id：命中时直接调用同一个 runXxx()。 */
  command?: string;
}

const router = useRouter();
const dialog = ref<HTMLDialogElement>();
const search = ref<HTMLInputElement>();
const query = ref('');
const selected = ref(0);
const openState = ref(false);
let returnFocus: HTMLElement | null = null;
// 静态入口：底部导航三项 + 命令注册表；两者都指向同一套 runXxx()。
const commands2: { label: string; caption?: string; to: string; command?: string }[] = [
  ...navigation.map((item) => ({ label: item.label, caption: '常驻入口', to: item.to })),
  ...pageEntries.map((item) => ({ label: item.label, caption: '页面', to: item.to })),
  ...commands.map((command) => ({
    label: command.label,
    caption: command.caption,
    to: '#command:' + command.id,
    command: command.id,
  })),
];
// 动态结果：题目与知识点（输入防抖 250ms 后检索，随输随搜）。
const problemMatches = ref<{ key: string; name: string; rating: number | null }[]>([]);
const knowledgeMatches = ref<{ id: string; title: string; excerpt: string }[]>([]);
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let searchSerial = 0;

const matches = computed<PaletteItem[]>(() => {
  const q = query.value.trim().toLocaleLowerCase();
  const statics: PaletteItem[] = commands2
    .filter((item) => `${item.label} ${item.caption ?? ''}`.toLocaleLowerCase().includes(q))
    .sort(
      (a, b) => Number(b.label.includes(query.value.trim())) - Number(a.label.includes(query.value.trim())),
    )
    .map((item) => ({
      id: item.to,
      label: item.label,
      caption: item.caption ?? '',
      to: item.to,
      group: '页面与操作',
      command: 'command' in item ? item.command : undefined,
    }));
  return [
    ...statics,
    ...problemMatches.value.map((p) => ({
      id: 'problem:' + p.key,
      label: p.name,
      caption: `${p.key}${p.rating ? ` · ${p.rating}` : ''}`,
      to: '/problems/' + encodeURIComponent(p.key),
      group: '题目',
    })),
    ...knowledgeMatches.value.map((k) => ({
      id: 'knowledge:' + k.id,
      label: k.title,
      caption: k.excerpt.replace(/\s+/g, ' ').slice(0, 60),
      to: '/knowledge?card=' + k.id,
      group: '知识点',
    })),
  ];
});
const grouped = computed(() => {
  const order = ['页面与操作', '题目', '知识点'];
  return order
    .map((name) => ({
      name,
      items: matches.value
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => item.group === name),
    }))
    .filter((group) => group.items.length);
});

watch(query, (value) => {
  selected.value = 0;
  clearTimeout(searchTimer);
  const term = value.trim();
  if (!term) {
    problemMatches.value = [];
    knowledgeMatches.value = [];
    return;
  }
  const serial = ++searchSerial;
  searchTimer = setTimeout(async () => {
    try {
      const next = await api<{ items: { key: string; name: string; rating: number | null }[] }>(
        `/problems?q=${encodeURIComponent(term)}&size=8`,
      );
      if (serial === searchSerial) problemMatches.value = next.items;
    } catch {
      if (serial === searchSerial) problemMatches.value = [];
    }
    try {
      const next = await api<{ id: string; title: string; excerpt: string }[]>('/learning/search', {
        query: term,
      });
      if (serial === searchSerial) knowledgeMatches.value = next.slice(0, 4);
    } catch {
      if (serial === searchSerial) knowledgeMatches.value = [];
    }
  }, 250);
});

async function open() {
  if (dialog.value?.open) return;
  returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  query.value = '';
  selected.value = 0;
  openState.value = true;
  dialog.value?.showModal();
  await nextTick();
  search.value?.focus();
}
function close() {
  openState.value = false;
  dialog.value?.close();
}
function restoreFocus() {
  // Esc 触发原生 close 事件时面板已关闭，要复位打开态，
  // 否则隐藏的结果按钮会留在 DOM 里。
  // 但 close 事件是异步派发的：若此刻面板已被重新打开，则不能复位，
  // 否则第二次打开会拿不到结果列表。
  if (!dialog.value?.open) openState.value = false;
  returnFocus?.isConnected && returnFocus.focus();
}
async function choose(index: number) {
  const item = matches.value[index];
  if (!item) return;
  close();
  if (item.command) {
    // 命令：调用注册表里的同一个 runXxx()，与卡片 CTA 完全一致。
    await runCommand(item.command);
    return;
  }
  await router.push(item.to);
}
function navigate(event: KeyboardEvent) {
  if (event.isComposing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    void choose(selected.value);
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault();
  const length = matches.value.length;
  if (!length) return;
  selected.value = (selected.value + (event.key === 'ArrowDown' ? 1 : -1) + length) % length;
  void nextTick(() =>
    dialog.value?.querySelector(`#command-${selected.value}`)?.scrollIntoView({ block: 'nearest' }),
  );
}
function shortcut(event: KeyboardEvent) {
  if (
    event.isComposing ||
    event.altKey ||
    event.shiftKey ||
    (!event.metaKey && !event.ctrlKey) ||
    event.key.toLowerCase() !== 'k'
  )
    return;
  // Never layer a new modal over another confirmation or goal dialog.
  if (document.querySelector('dialog[open], [aria-modal="true"]') && !dialog.value?.open) return;
  event.preventDefault();
  if (dialog.value?.open) close();
  else void open();
}
onMounted(() => window.addEventListener('keydown', shortcut));
onBeforeUnmount(() => {
  window.removeEventListener('keydown', shortcut);
  clearTimeout(searchTimer);
  close();
});
// 顶部触发器已移除，⌘K 与详情页「更多」共用同一个打开入口。
defineExpose({ open });
</script>
<template>
  <Teleport to="body">
    <dialog
      ref="dialog"
      class="command-palette"
      aria-labelledby="command-title"
      @close="restoreFocus"
      @click="
        (event) => {
          if (event.target === dialog) close();
        }
      "
    >
      <template v-if="openState">
        <header>
          <h2 id="command-title">想从哪里继续？</h2>
          <button class="icon-button" aria-label="关闭快捷操作" @click="close"><X :size="18" /></button>
        </header>
        <div class="command-search">
          <Search :size="19" /><input
            ref="search"
            v-model="query"
            aria-label="搜索页面、题目与知识点"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded="true"
            :aria-controls="openState ? 'command-results' : undefined"
            :aria-activedescendant="matches.length ? `command-${selected}` : undefined"
            placeholder="搜索题目、知识点、页面入口…"
            @keydown="navigate"
          />
        </div>
        <div id="command-results" class="command-results" role="listbox" aria-label="搜索结果">
          <template v-for="group in grouped" :key="group.name">
            <p class="command-group" role="presentation">{{ group.name }}</p>
            <button
              v-for="{ item, index } in group.items"
              :id="`command-${index}`"
              :key="item.id"
              role="option"
              :aria-selected="index === selected"
              tabindex="-1"
              @mousemove="selected = index"
              @click="choose(index)"
            >
              <span
                ><strong>{{ item.label }}</strong
                ><small>{{ item.caption }}</small></span
              ><ArrowUpRight :size="17" />
            </button>
          </template>
          <p v-if="!matches.length" class="quiet-empty" role="status">没有匹配的结果，试试题号、算法名或页面名。</p>
        </div>
        <footer><span>↑ ↓ 选择 · Enter 打开</span><span>Esc 关闭</span></footer>
      </template>
    </dialog>
  </Teleport>
</template>
<style scoped>
.command-palette {
  width: min(560px, calc(100vw - 32px));
  max-height: min(600px, 80dvh);
  margin: 12dvh auto auto;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 16px;
  color: var(--ink);
  background: var(--paper);
  box-shadow: 0 28px 90px var(--shadow-color);
}
.command-palette::backdrop {
  background: var(--shadow-color);
  backdrop-filter: blur(4px);
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 20px 24px 10px;
}
header h2 {
  font-size: 17px;
}
.command-search {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 10px 24px 14px;
  color: var(--highlight);
}
.command-search input {
  flex: 1;
  min-width: 0;
  background: var(--canvas);
}
.command-results {
  max-height: 42dvh;
  overflow: auto;
  padding: 0 12px 12px;
}
.command-group {
  margin: 10px 12px 4px;
  font-size: 11px;
  color: var(--muted);
  letter-spacing: 0.05em;
}
.command-results button {
  display: flex;
  width: 100%;
  justify-content: space-between;
  text-align: left;
  padding: 12px;
  border-color: transparent;
}
.command-results button[aria-selected='true'] {
  background: var(--accent-soft);
  border-color: var(--line);
  color: var(--highlight);
}
.command-results button span {
  display: grid;
  gap: 4px;
}
.command-results small {
  color: var(--muted);
  font-weight: 400;
}
footer {
  padding: 12px 24px;
  border-top: 1px solid var(--line);
  display: flex;
  justify-content: space-between;
  color: var(--muted);
  font-size: 11px;
}
</style>
