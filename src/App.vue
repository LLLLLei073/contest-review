<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Check, X } from 'lucide-vue-next';
import CommandPalette from './components/CommandPalette.vue';
import ConfirmDialog from './components/ConfirmDialog.vue';
import { loadSettings, loadJob, settings, toasts, dismissToast, browserMode } from './api';
import { startUpdateWatcher } from './app-version';
import { navigation } from './navigation';
import { MARK_STROKE, MARK_VIEWBOX, navMarks } from './brand/marks';
import { useSpringValues } from './motion';

const route = useRoute();
const router = useRouter();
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
const palette = ref<InstanceType<typeof CommandPalette> | null>(null);
let poll: ReturnType<typeof setInterval>;
let stopUpdateWatcher: (() => void) | undefined;

onMounted(async () => {
  await nextTick();
  // 导航不等待初始化：底部三段先出现，用户随时可以换页。
  measureTab(true);
  // 平台浮标让位：窄屏底部导航要先知道右下角被占了多宽。
  syncPlatformBadgeSafeArea();
  window.addEventListener('resize', syncPlatformBadgeSafeArea);
  // 字体落地后浮标文字宽度才最终确定，量一次再校准。
  if (document.fonts) document.fonts.ready.then(() => syncPlatformBadgeSafeArea()).catch(() => {});
  // 版本自检：发现自己不是最新版时提示刷新（离线时静默）。
  stopUpdateWatcher = startUpdateWatcher();
  try {
    // 两份初始化数据互不依赖，并行拉取让首屏更早渲染
    await Promise.all([loadSettings(), loadJob()]);
  } catch (e) {
    initError.value = (e as Error).message;
  } finally {
    initialized.value = true;
  }
  poll = setInterval(() => loadJob().catch(() => {}), 2500);
});

/**
 * 其他页面触发只读工具时（例如在「错题」页按 ⌘K 读比赛复盘），
 * 回到星澪教练页再执行，产物仍然出现在对话流里。
 */
function onRunTool(event: Event) {
  const detail = (event as CustomEvent<{ name: string; input?: Record<string, unknown> }>).detail;
  if (!detail?.name) return;
  void router.push({ path: '/', query: { tool: detail.name } });
}onMounted(() => window.addEventListener('astra:run-tool', onRunTool));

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
onUnmounted(() => {
  stopUpdateWatcher?.();
  clearInterval(poll);
  window.removeEventListener('astra:run-tool', onRunTool);
  window.removeEventListener('resize', syncPlatformBadgeSafeArea);
  badgeObserver?.disconnect();
});

/* ---- 底部三段导航：今日 / 连战 / 我的 ---- */
const tabRoutes = navigation.map((item) => item.to);
const showTabBar = () => tabRoutes.includes(route.path);
const tabGroup = ref<HTMLElement | null>(null);
const tabVisible = ref(false);
// 指示条只需要两维（x 与宽度）；维度不可变，弹簧实例因此全生命周期保持一致。
const tabSpring = useSpringValues([0, 0]);
let tabObserver: ResizeObserver | undefined;

function isTabActive(to: string) {
  return to === '/' ? route.path === '/' : route.path === to;
}
function measureTab(immediate = false) {
  const group = tabGroup.value;
  const active = group?.querySelector<HTMLElement>('a.active');
  if (!group || !active) {
    tabVisible.value = false;
    return;
  }
  const parent = group.getBoundingClientRect();
  const rect = active.getBoundingClientRect();
  tabSpring.setTarget(
    [rect.left - parent.left, rect.width],
    immediate || !tabVisible.value,
  );
  tabVisible.value = true;
}
// 视口尺寸变化会改变激活项的位置与宽度：指示条必须跟着重算，否则会停在旧坐标。
watch(tabGroup, (group) => {
  tabObserver?.disconnect();
  tabObserver = undefined;
  if (!group) return;
  tabObserver = new ResizeObserver(() => measureTab(true));
  tabObserver.observe(group);
});
onUnmounted(() => tabObserver?.disconnect());

/* ---- 平台浮标让位：窄屏底部导航给右下角的固定浮标留出宽度 ----
   托管平台会在页面右下角注入一个固定浮标（「Created by MiniMax Code」署名）。
   浮标删不掉也不改形，而窄屏上它正好落在底部导航右侧两项上。这里只量出它实际
   从右边缘占掉多宽，写进 CSS 变量让导航在右侧让出这段；平台没有注入浮标时
   变量会被清掉，布局与改动前完全一致（桌面宽度下这条规则本来也不生效）。 */
const PLATFORM_BADGE_ID = 'minimax-floating-ball';
let badgeObserver: ResizeObserver | undefined;

function syncPlatformBadgeSafeArea() {
  const root = document.documentElement;
  badgeObserver?.disconnect();
  badgeObserver = undefined;
  const badge = document.getElementById(PLATFORM_BADGE_ID);
  if (!badge) {
    root.style.removeProperty('--platform-badge-safe');
    return;
  }
  const apply = () => {
    const rect = badge.getBoundingClientRect();
    if (!rect.width) {
      root.style.removeProperty('--platform-badge-safe');
      return;
    }
    // 浮标从右边缘往左占了多宽，导航就在右侧让出多宽，再留 8px 间隙。
    const reserved = Math.ceil(Math.max(0, window.innerWidth - rect.left + 8));
    root.style.setProperty('--platform-badge-safe', `${reserved}px`);
  };
  apply();
  // 浮标文字宽度随字体变化，尺寸变了要重新让位。
  badgeObserver = new ResizeObserver(apply);
  badgeObserver.observe(badge);
}

watch(
  () => route.path,
  () => {
    void nextTick(() => measureTab());
  },
);
watch(initialized, (ready) => {
  if (ready) void nextTick(() => measureTab(true));
});

/* ---- 详情页的轻量页头：返回 + 标题 + 更多 ---- */
const detailTitles: Record<string, string> = {
  '/': '星澪教练',
  '/today': '今日训练',
  '/battle': '连战',
  '/contests': '比赛复盘',
  '/problems': '错题库',
  '/knowledge': '知识中心',
  '/statistics': '训练统计',
  '/insights': '数据中心',
  '/settings': '设置与数据',
};
const detailTitle = () => {
  const path = route.path.startsWith('/problems') ? '/problems' : route.path;
  return detailTitles[path] ?? '回解';
};
function goBack() {
  if (window.history.length > 1) router.back();
  else void router.push('/');
}
</script>
<template>
  <div class="app-shell">
    <a class="skip-link" href="#main-content">跳到主要内容</a>
    <div class="workspace">
      <header v-if="initialized && !showTabBar()" class="view-header">
        <button class="icon-button" aria-label="返回" @click="goBack">
          <svg
            class="view-header__icon"
            :viewBox="MARK_VIEWBOX"
            fill="none"
            :stroke-width="MARK_STROKE"
            stroke="currentColor"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M14.5 5.5 8 12l6.5 6.5" />
          </svg>
        </button>
        <strong class="view-header__title">{{ detailTitle() }}</strong>
        <div class="view-header__actions">
          <RouterLink to="/settings?view=accounts" class="profile-chip">
            <span class="avatar">{{
              settings.activeHandle
                ? settings.activeHandle[0].toUpperCase()
                : settings.activeAtcoder
                  ? 'A'
                  : settings.xcpcPlayer
                    ? 'X'
                    : 'CF'
            }}</span>
            <svg
              class="profile-chip__glyph"
              :viewBox="MARK_VIEWBOX"
              fill="none"
              :stroke-width="MARK_STROKE"
              stroke="currentColor"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path v-for="(d, index) in navMarks.me" :key="index" :d="d" />
            </svg>
            <span :title="accountScope">{{ accountScope || '绑定账号' }}</span>
          </RouterLink>
          <button class="icon-button view-header__more" aria-label="更多入口" @click="palette?.open()">
            <svg
              class="view-header__icon"
              :viewBox="MARK_VIEWBOX"
              fill="none"
              :stroke-width="MARK_STROKE"
              stroke="currentColor"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M6 12h.01M12 12h.01M18 12h.01" />
            </svg>
          </button>
        </div>
      </header>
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
        <nav v-if="showTabBar()" class="tab-bar" aria-label="底部导航">
          <div ref="tabGroup" class="tab-bar__group">
            <span
              v-if="tabVisible"
              class="tab-indicator"
              aria-hidden="true"
              :style="{
                transform: `translate3d(${tabSpring.values.value[0]}px, 0, 0)`,
                width: `${tabSpring.values.value[1]}px`,
              }"
            ></span>
            <RouterLink
              v-for="item in navigation"
              :key="item.to"
              :to="item.to"
              class="tab-item"
              :class="{ active: isTabActive(item.to) }"
            >
              <svg
                class="tab-icon"
                :viewBox="MARK_VIEWBOX"
                fill="none"
                :stroke-width="MARK_STROKE"
                stroke="currentColor"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path
                  v-for="(d, index) in navMarks[item.icon as keyof typeof navMarks]"
                  :key="index"
                  :d="d"
                  pathLength="1"
                />
              </svg>
              <span>{{ item.label }}</span>
            </RouterLink>
          </div>
        </nav>
      </main>
    </div>
    <CommandPalette ref="palette" />
    <ConfirmDialog />
    <div class="toast-stack">
      <TransitionGroup name="notice">
        <div v-for="t in toasts" :key="t.id" class="toast" role="status">
          <Check :size="17" />{{ t.text
          }}<button class="icon-button" aria-label="关闭通知" @click="dismissToast(t.id)">
            <X :size="15" />
          </button>
        </div>
      </TransitionGroup>
    </div>
  </div>
</template>
<style>
/* 底部三段导航：通栏贴底，顶部一条发丝线分隔内容与导航。 */
.tab-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 20;
  height: calc(var(--tab-bar-height) + var(--tab-bar-safe));
  border-top: 1px solid var(--line);
  background: var(--paper);
}
/* 窄屏：右下角的平台浮标是固定层，会压住导航右侧两项。
   浮标本身不隐藏也不改形，改由导航在右侧让出它实际占掉的宽度（量测见脚本部分）。 */
@media (max-width: 650px) {
  .tab-bar {
    padding-right: var(--platform-badge-safe, 0px);
  }
}
/* 三项在导航条内居中成组：窄屏铺满整宽，宽屏收成一段不散开的入口。 */
.tab-bar__group {
  position: relative;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  align-items: center;
  gap: var(--space-2);
  width: min(560px, 100%);
  height: 100%;
  margin: 0 auto;
  padding: 0 var(--space-3);
}
.tab-indicator {
  position: absolute;
  top: -1px;
  left: 0;
  height: 2px;
  background: var(--highlight);
  will-change: transform, width;
}
.tab-item {
  display: grid;
  justify-items: center;
  gap: 2px;
  padding: var(--space-1) 0;
  color: var(--muted);
  font-size: var(--text-sm);
  transition: color var(--motion-fast) var(--motion-out);
}
.tab-item.active {
  color: var(--highlight);
}
/* 深色主题贴近 Sigma 首页：近黑底栏、纯文字 Tab、激活项提亮加粗。 */
:root[data-theme='dark'] .tab-bar {
  border-top-color: color-mix(in srgb, var(--line) 45%, transparent);
  background: color-mix(in srgb, var(--canvas) 94%, transparent);
}
:root[data-theme='dark'] .tab-item {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  font-size: 15px;
  font-weight: 500;
  color: var(--muted);
}
:root[data-theme='dark'] .tab-item.active {
  color: var(--ink);
  font-weight: 700;
}
:root[data-theme='dark'] .tab-icon {
  display: none;
}
:root[data-theme='dark'] .tab-indicator {
  height: 2px;
  background: var(--highlight);
  opacity: 0.9;
}
.tab-icon {
  width: 20px;
  height: 20px;
  transition: transform var(--motion-standard) var(--motion-out);
}
/* 缩放落在图标上：导航项的盒子保持不动，指示条才能与文字严格对齐。 */
.tab-item.active .tab-icon {
  transform: scale(1.12);
}
/* 首笔描边：pathLength=1 把路径长度归一化，CSS 直接驱动 dashoffset。 */
.tab-icon path {
  stroke-dasharray: 1;
  stroke-dashoffset: 1;
  animation: tab-draw var(--motion-standard) var(--motion-out) forwards;
}
.tab-item:nth-child(2) .tab-icon path {
  animation-delay: 40ms;
}
.tab-item:nth-child(3) .tab-icon path {
  animation-delay: 80ms;
}
@keyframes tab-draw {
  to {
    stroke-dashoffset: 0;
  }
}
/* 详情页轻量页头：返回 + 标题 + 更多 */
.view-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-3) 0 var(--space-2);
}
/* 页名在窄屏是唯一可见的标题：过长时截断，不把返回键挤出屏幕。 */
.view-header__title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 右侧动作收成一组：窄屏整组隐藏，宽屏仍按原来的左右分栏排布。 */
.view-header__actions {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex: none;
}
/* 窄屏用的账号图形：宽屏仍显示账号首字母与账号名，图形只在窄屏出现。 */
.profile-chip__glyph {
  display: none;
  width: 20px;
  height: 20px;
}
.view-header__icon {
  width: 20px;
  height: 20px;
}
@media (prefers-reduced-motion: reduce) {
  .tab-item {
    transition: none;
  }
  .tab-icon path {
    animation: none;
    stroke-dashoffset: 0;
  }
}
</style>
