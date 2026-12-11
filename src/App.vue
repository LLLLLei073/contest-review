<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ArrowUpRight, RefreshCw, Check, X, Moon, Sun } from 'lucide-vue-next';
import { appearance, toggleAppearance } from './composables/useAppearance';
import CommandPalette from './components/CommandPalette.vue';
import ConfirmDialog from './components/ConfirmDialog.vue';
import { startGrowth } from './growth';
import { astraSuggestion, checkAstraSuggestion } from './agent';
import { loadSettings, loadJob, settings, job, toasts, dismissToast, browserMode, dataRevision } from './api';
const route = useRoute();
const accountScope = computed(() =>
  [
    settings.value.activeHandle ? settings.value.activeHandle + ' · CF' : '',
    settings.value.activeAtcoder ? settings.value.activeAtcoder + ' · AtCoder' : '',
    settings.value.xcpcPlayer ? settings.value.xcpcPlayer.name + ' · XCPC' : '',
  ]
    .filter(Boolean)
    .join(' / '),
);
const initError = ref('');
const initialized = ref(false);
let poll: ReturnType<typeof setInterval>;
let stopGrowth: (() => void) | undefined;
onMounted(async () => {
  await nextTick();
  try {
    // 两份初始化数据互不依赖，并行拉取让首屏更早渲染
    await Promise.all([loadSettings(), loadJob()]);
  } catch (e) {
    initError.value = (e as Error).message;
  } finally {
    initialized.value = true;
    stopGrowth = startGrowth();
  }
  poll = setInterval(() => loadJob().catch(() => {}), 2500);
});
let pendingFocusPath: string | null = null;
watch([() => route.path, initialized], async ([path, ready], [previousPath]) => {
  if (path !== previousPath) pendingFocusPath = path;
  await nextTick();
  // Navigation is usable while storage opens; focus the destination once it mounts.
  if (!ready || pendingFocusPath !== route.path) return;
  const heading = document.querySelector<HTMLElement>('.workspace main h1');
  if (heading) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    pendingFocusPath = null;
  }
});
let suggestionTimer: ReturnType<typeof setTimeout>;
watch(
  [() => route.path, dataRevision, () => settings.value.activeHandle, () => settings.value.activeAtcoder],
  () => {
    astraSuggestion.value = null;
    clearTimeout(suggestionTimer);
    if (route.path === '/' && (settings.value.activeHandle || settings.value.activeAtcoder))
      suggestionTimer = setTimeout(() => void checkAstraSuggestion(), 1000);
  },
  { immediate: true },
);
onUnmounted(() => {
  clearTimeout(suggestionTimer);
  stopGrowth?.();
  clearInterval(poll);
});
</script>
<template>
  <div class="app-shell">
    <a class="skip-link" href="#main-content">跳到主要内容</a>
    <div class="workspace">
      <main id="main-content" tabindex="-1">
        <p v-if="!initialized" role="status">正在打开训练空间…</p>
        <div v-if="initError" class="alert error">
          {{ browserMode ? '无法打开浏览器错题库：' : '无法连接本地服务：' }}{{ initError }}
        </div>
        <RouterView
          v-if="initialized"
          :key="
            ($route.params.key ? '/problems/' + String($route.params.key) : $route.path) +
            '|' +
            settings.activeHandle +
            '|' +
            (settings.activeAtcoder || '') +
            '|' +
            (settings.xcpcPlayer?.key || '')
          "
        />
      <div class="topbar-actions workspace-tools">
        <button
          class="appearance-toggle icon-button"
          :aria-label="appearance === 'light' ? '切换为深色模式' : '切换为明亮模式'"
          @click="toggleAppearance"
        >
          <Moon v-if="appearance === 'light'" :size="18" /><Sun v-else :size="18" />
        </button>
        <RouterLink to="/settings?view=accounts" class="profile-chip"
          ><span class="avatar">{{
            settings.activeHandle
              ? settings.activeHandle[0].toUpperCase()
              : settings.activeAtcoder
                ? 'A'
                : settings.xcpcPlayer
                  ? 'X'
                  : 'CF'
          }}</span
          ><span :title="accountScope">{{ accountScope || '绑定账号' }}</span
          ><RefreshCw v-if="job?.status === 'running'" class="spin" :size="14" /><ArrowUpRight
            v-else
            :size="14"
        /></RouterLink>
      </div>
      <CommandPalette />
      <ConfirmDialog />
      </main>
    </div>
    <div class="toast-stack">
      <TransitionGroup name="notice">
        <div v-for="t in toasts" :key="t.id" class="toast" role="status">
          <Check :size="17" />{{ t.text
          }}<button class="icon-button" aria-label="关闭通知" @click="dismissToast(t.id)">
            <X :size="15" /></button>
        </div>
      </TransitionGroup>
    </div>
  </div>
</template>
