<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { RefreshCw, Link2, ShieldCheck, ArrowRight, Search, DownloadCloud } from 'lucide-vue-next';
import { useSection } from '../sections';
import DataHealth from '../components/DataHealth.vue';
import AiConfiguration from '../components/settings/AiConfiguration.vue';
import AcmBridge from '../components/settings/AcmBridge.vue';
import AccountConnections from '../components/settings/AccountConnections.vue';
import SyncStatus from '../components/settings/SyncStatus.vue';
import BackupPanel from '../components/settings/BackupPanel.vue';
import { desktopUpdate, type DesktopUpdateEvent, type DesktopUpdateState } from '../desktop-bridge';
import {
  api,
  settings,
  loadSettings,
  loadJob,
  job,
  jobLoaded,
  notify,
  fullDate,
  browserMode,
  recentChecks,
} from '../api';
import type { XcpcCandidate } from '../../shared/xcpc';
import type { SyncJob } from '../../shared/domain';
import { appearance, toggleAppearance } from '../composables/useAppearance';
import { growth } from '../growth';
const savedSection = sessionStorage.getItem('contest-review:settings-section');
const savedPlatform = sessionStorage.getItem('contest-review:account-platform');
const settingsSection = useSection(
  ['accounts', 'sync', 'backup', 'ai', 'acm', 'about'] as const,
  'accounts',
  'view',
  savedSection === 'sync' ||
    savedSection === 'backup' ||
    savedSection === 'ai' ||
    savedSection === 'acm' ||
    savedSection === 'about'
    ? savedSection
    : 'accounts',
);
const accountPlatform = useSection(
  ['cf', 'atcoder', 'luogu', 'xcpc'] as const,
  'cf',
  'platform',
  savedPlatform === 'atcoder' || savedPlatform === 'xcpc' || savedPlatform === 'luogu' ? savedPlatform : 'cf',
);
const handle = ref(settings.value.activeHandle),
  busy = ref(false),
  error = ref('');
const xcpcName = ref(''),
  candidates = ref<XcpcCandidate[]>([]),
  xcpcBusy = ref(false);
const atcoderHandle = ref(settings.value.activeAtcoder ?? ''),
  atcoderJob = ref<SyncJob | null>(null),
  atcoderVerified = ref(false),
  atcoderVerifiedBy = ref('submissions');
const luoguUid = ref(settings.value.activeLuogu ?? ''),
  luoguJob = ref<SyncJob | null>(null),
  luoguName = ref(''),
  luoguError = ref('');
const handleError = computed(() =>
  handle.value && !/^[a-zA-Z0-9_.-]{1,64}$/.test(handle.value)
    ? '请输入 1–64 位字母、数字、下划线、点或连字符。'
    : '',
);
const atcoderHandleError = computed(() =>
  atcoderHandle.value && !/^[A-Za-z0-9_]{1,64}$/.test(atcoderHandle.value)
    ? '请输入 1–64 位字母、数字或下划线。'
    : '',
);
let atcoderTimer: ReturnType<typeof setInterval> | undefined;
watch(settingsSection, (value) => sessionStorage.setItem('contest-review:settings-section', value));
watch(accountPlatform, (value) => sessionStorage.setItem('contest-review:account-platform', value));
watch(
  () => settings.value.activeHandle,
  (value, previous) => {
    if (!handle.value || handle.value === previous) handle.value = value;
  },
);
watch(
  () => settings.value.activeAtcoder,
  (value, previous) => {
    if (!atcoderHandle.value || atcoderHandle.value === previous) atcoderHandle.value = value ?? '';
  },
);
watch(
  () => settings.value.activeLuogu,
  (value, previous) => {
    if (!luoguUid.value || luoguUid.value === previous) luoguUid.value = value ?? '';
  },
);
async function loadAtcoder() {
  const data = await api<{ job: SyncJob | null; verified: boolean; verifiedBy: string }>('/atcoder/binding');
  atcoderJob.value = data.job;
  atcoderVerified.value = data.verified;
  atcoderVerifiedBy.value = data.verifiedBy;
}
async function bindAtcoder(value = atcoderHandle.value) {
  busy.value = true;
  error.value = '';
  try {
    await api('/atcoder/binding', { handle: value });
    await loadSettings();
    atcoderHandle.value = settings.value.activeAtcoder ?? '';
    await loadAtcoder();
    notify('AtCoder 用户名已绑定，点击「同步 AtCoder 提交」导入公开提交');
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
async function syncAtcoder(mode: 'full' | 'incremental' = 'incremental', resume = false) {
  busy.value = true;
  error.value = '';
  try {
    await api('/atcoder/sync', { mode, resume });
    await loadAtcoder();
    notify('AtCoder 同步已开始');
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
const luoguUidError = computed(() =>
  luoguUid.value && !/^\d{1,10}$/.test(luoguUid.value) ? '请输入个人主页地址中的纯数字 UID。' : '',
);
async function loadLuogu() {
  const data = await api<{
    job: SyncJob | null;
    user: { uid: string; name: string; passedProblemCount: number } | null;
  }>('/luogu/binding');
  luoguJob.value = data.job;
  luoguName.value = data.user?.name ?? '';
}
async function bindLuogu(value = luoguUid.value) {
  busy.value = true;
  luoguError.value = '';
  try {
    const data = await api<{ user: { name: string } | null }>('/luogu/binding', { uid: value });
    await loadSettings();
    luoguUid.value = settings.value.activeLuogu ?? '';
    await loadLuogu();
    notify(`洛谷用户 ${data.user?.name ?? ''} 已绑定`);
  } catch (e) {
    luoguError.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
async function syncLuogu() {
  busy.value = true;
  luoguError.value = '';
  try {
    await api('/luogu/sync', { mode: 'incremental' });
    await loadLuogu();
    notify('洛谷同步已开始');
  } catch (e) {
    luoguError.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
const xcpcSyncing = ref(false),
  xcpcSyncError = ref(''),
  xcpcHealth = ref<{ lastAttempt?: string; lastSuccess?: string } | null>(null);
async function syncXcpc() {
  if (!settings.value.xcpcPlayer?.key || xcpcSyncing.value) return;
  xcpcSyncing.value = true;
  xcpcSyncError.value = '';
  try {
    await api('/xcpc/sync', {});
    notify('XCPC 比赛资料已更新');
  } catch (e) {
    xcpcSyncError.value = (e as Error).message;
    notify(xcpcSyncError.value);
  } finally {
    xcpcSyncing.value = false;
    await loadHealth();
  }
}
async function loadHealth() {
  try {
    const health = await api<{
      accounts?: { id: string; xcpc?: { lastAttempt?: string; lastSuccess?: string } | null }[];
    }>('/training/health');
    xcpcHealth.value =
      health.accounts?.find((a) => a.id === 'xcpc')?.xcpc ?? null;
  } catch {
    /* 状态展示失败不影响同步 */
  }
}
onMounted(() => {
  void loadLuogu().catch((e) => (luoguError.value = (e as Error).message));
  void loadAtcoder().catch((e) => (error.value = (e as Error).message));
  void loadHealth();
  // PlatformHealthPanel 的「更新比赛资料」链接落在这里。
  if (new URLSearchParams(window.location.search).get('platform') === 'xcpc')
    settingsSection.value = 'sync';
  atcoderTimer = setInterval(() => {
    if (atcoderJob.value?.status === 'running') void loadAtcoder();
    if (luoguJob.value?.status === 'running') void loadLuogu();
  }, 2000);
  if (updateBridge)
    void updateBridge
      .state()
      .then((state) => {
        updateState.value = state;
        if (state.downloadedVersion) updateStatus.value = 'downloaded';
      })
      .catch(() => {});
});
onUnmounted(() => {
  clearInterval(atcoderTimer);
  updateUnsubscribe?.();
});
// 主动更新：桌面安装版通过 preload 桥触发主进程检查（便携/开发/网页只展示说明）。
const updateBridge = desktopUpdate();
const updateState = ref<DesktopUpdateState | null>(null);
const updateStatus = ref<'idle' | 'checking' | 'downloading' | 'downloaded' | 'none' | 'error'>('idle');
const updatePercent = ref(0);
const updateError = ref('');
const updateBusy = ref(false);
let checkTimer: ReturnType<typeof setTimeout> | undefined;
const updateUnsubscribe = updateBridge?.onEvent((event: DesktopUpdateEvent) => {
  if (event.type === 'checking') updateStatus.value = 'checking';
  else if (event.type === 'available') updateStatus.value = 'downloading';
  else if (event.type === 'progress') {
    updateStatus.value = 'downloading';
    updatePercent.value = Math.round(event.percent ?? 0);
  } else if (event.type === 'downloaded') {
    updateStatus.value = 'downloaded';
    if (updateState.value) updateState.value.downloadedVersion = event.version ?? null;
  } else if (event.type === 'not-available') updateStatus.value = 'none';
  else {
    updateStatus.value = 'error';
    updateError.value = event.message || '检查失败，请稍后重试';
    clearTimeout(checkTimer);
  }
});
async function checkForUpdate() {
  if (!updateBridge || updateBusy.value) return;
  updateBusy.value = true;
  updateError.value = '';
  updateStatus.value = 'checking';
  clearTimeout(checkTimer);
  // 结果由主进程事件驱动；30 秒无事件按超时提示。
  checkTimer = setTimeout(() => {
    if (updateStatus.value === 'checking') {
      updateStatus.value = 'error';
      updateError.value = '检查超时：网络无法访问 GitHub Releases，可稍后重试或手动下载。';
    }
  }, 30000);
  try {
    await updateBridge.check();
  } catch (e) {
    updateStatus.value = 'error';
    updateError.value = (e as Error).message;
  } finally {
    updateBusy.value = false;
  }
}
async function installUpdate() {
  if (!updateBridge) return;
  try {
    await updateBridge.install();
    notify('正在退出并安装更新…');
  } catch (e) {
    notify((e as Error).message);
  }
}
async function bind(value = handle.value) {
  busy.value = true;
  error.value = '';
  try {
    await api('/settings/handle', { handle: value });
    await loadSettings();
    await loadJob();
    handle.value = settings.value.activeHandle;
    notify(job.value ? '用户名已绑定' : '用户名已绑定，点击下方「立即同步」导入提交记录');
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
async function searchXcpc() {
  xcpcBusy.value = true;
  error.value = '';
  try {
    candidates.value = await api<XcpcCandidate[]>(
      '/xcpc/search?name=' + encodeURIComponent(xcpcName.value.trim()),
    );
    if (!candidates.value.length) error.value = '未找到选手，请输入公开榜单中的中文姓名。';
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    xcpcBusy.value = false;
  }
}
async function bindXcpc(key: string) {
  xcpcBusy.value = true;
  error.value = '';
  try {
    await api('/xcpc/binding', { key });
    await loadSettings();
    candidates.value = [];
    notify('XCPC 选手已绑定，比赛已加入复盘列表');
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    xcpcBusy.value = false;
  }
}
async function sync(mode = 'incremental', resume = false) {
  error.value = '';
  busy.value = true;
  try {
    await api('/sync', { mode, resume });
    await loadJob();
    notify('同步已开始，可继续浏览其他页面');
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <div class="page-head">
    <div>
      <h1>设置与数据</h1>
      <p>浏览器存储 · 定期导出备份</p>
    </div>
    <span class="date-chip"><ShieldCheck :size="16" />本地优先</span>
  </div>
  <div v-if="error" class="alert error" role="alert">{{ error }}</div>
  <div class="settings-summary">
    <button
      class="appearance-toggle"
      :aria-label="appearance === 'light' ? '切换为深色模式' : '切换为明亮模式'"
      @click="toggleAppearance"
    >
      {{ appearance === 'light' ? '切换深色模式' : '切换明亮模式' }}
    </button>
    <span v-if="growth" class="small subtle">Lv.{{ growth.level }} · {{ growth.xp }} EXP</span>
  </div>
  <p v-if="recentChecks" class="alert" role="status">正在核对近期提交，完成后即可切换账号。</p>
  <div v-if="browserMode" class="alert">
    在线版的数据保存在当前浏览器中，不会上传到
    GitHub。清除网站数据或更换浏览器前，请导出备份；导入历史时请保持页面打开。
    已加载的页面和已缓存记录可离线使用；同步与 AI
    需要网络。遇到多标签页占用提示时，关闭其他工作台标签，再刷新当前页面。
  </div>
  <nav class="content-switcher" aria-label="设置分类">
    <button :class="{ active: settingsSection === 'accounts' }" @click="settingsSection = 'accounts'">
      账号连接
    </button>
    <button :class="{ active: settingsSection === 'sync' }" @click="settingsSection = 'sync'">
      同步状态
    </button>
    <button :class="{ active: settingsSection === 'backup' }" @click="settingsSection = 'backup'">
      备份与恢复
    </button>
    <button :class="{ active: settingsSection === 'ai' }" @click="settingsSection = 'ai'">AI 助手</button>
    <button :class="{ active: settingsSection === 'acm' }" @click="settingsSection = 'acm'">测评机联动</button>
    <button :class="{ active: settingsSection === 'about' }" @click="settingsSection = 'about'">检查更新</button>
  </nav>
  <nav v-show="settingsSection === 'accounts'" class="content-switcher sub-switcher" aria-label="账号平台">
    <button :class="{ active: accountPlatform === 'cf' }" @click="accountPlatform = 'cf'">Codeforces</button>
    <button :class="{ active: accountPlatform === 'atcoder' }" @click="accountPlatform = 'atcoder'">
      AtCoder
    </button>
    <button :class="{ active: accountPlatform === 'luogu' }" @click="accountPlatform = 'luogu'">洛谷</button>
    <button :class="{ active: accountPlatform === 'xcpc' }" @click="accountPlatform = 'xcpc'">XCPC</button>
  </nav>
  <div>
    <div class="settings-layout">
      <div>
        <AccountConnections
          v-if="settingsSection === 'accounts'"
          :platform="accountPlatform"
          @select="accountPlatform = $event"
        />
        <SyncStatus v-if="settingsSection === 'sync'" :atcoder="atcoderJob" />
        <section
          v-show="settingsSection === 'accounts' && accountPlatform === 'atcoder'"
          class="panel settings-card"
        >
          <div class="section-head">
            <div class="section-title">
              <span class="section-icon"><Link2 :size="20" /></span>
              <div>
                <h2>AtCoder 账号</h2>
                <p>使用公开用户名独立绑定；提交数据来自 AtCoder Problems 非官方接口。</p>
              </div>
            </div>
            <span v-if="settings.activeAtcoder" class="badge mastered">已绑定</span>
          </div>
          <form class="handle-form" @submit.prevent="bindAtcoder()">
            <label
              >AtCoder 用户名<input
                v-model="atcoderHandle"
                :aria-invalid="!!atcoderHandleError"
                aria-describedby="ac-handle-error"
                required
                pattern="[A-Za-z0-9_]+"
                maxlength="64"
                placeholder="例如 kenkoooo"
                :disabled="recentChecks > 0 || busy || atcoderJob?.status === 'running'" /></label
            ><button class="primary" :disabled="recentChecks > 0 || busy || atcoderJob?.status === 'running'">
              绑定 AtCoder <ArrowRight :size="16" />
            </button>
          </form>
          <p id="ac-handle-error" v-if="atcoderHandleError" class="field-error" role="alert">
            {{ atcoderHandleError }}
          </p>
          <div v-if="settings.atcoderHandles?.length" class="profile-switch">
            <span class="small subtle">AtCoder 账号分区</span
            ><button
              v-for="h in settings.atcoderHandles"
              :key="h"
              :disabled="
                recentChecks > 0 ||
                busy ||
                h.toLowerCase() === settings.activeAtcoder?.toLowerCase() ||
                atcoderJob?.status === 'running'
              "
              @click="bindAtcoder(h)"
            >
              {{ h }}
            </button>
          </div>
          <p v-if="settings.activeAtcoder" class="small subtle">
            {{
              atcoderVerified
                ? atcoderVerifiedBy === 'history'
                  ? '已从官方比赛历史验证该用户名'
                  : '已从公开提交验证该用户名'
                : '尚无法验证：无公开提交或尚未同步'
            }}<template v-if="atcoderJob">
              ·
              {{
                {
                  running: '正在同步',
                  completed: '同步完成',
                  failed: '同步未完成',
                  interrupted: '同步已中断',
                }[atcoderJob.status]
              }}
              · 已读取 {{ atcoderJob.processed }} 条 · {{ atcoderJob.message
              }}<template v-if="atcoderJob.finishedAt">
                · {{ fullDate(atcoderJob.finishedAt) }}</template
              ></template
            >
          </p>
          <RouterLink class="small-button" to="/settings?view=sync&platform=atcoder"
            >同步 AtCoder 提交 →</RouterLink
          >
        </section>
        <section
          v-show="settingsSection === 'accounts' && accountPlatform === 'luogu'"
          class="panel settings-card"
        >
          <div class="section-head">
            <div class="section-title">
              <span class="section-icon"><Link2 :size="20" /></span>
              <div>
                <h2>洛谷账号</h2>
                <p>使用个人主页的数字 UID 绑定，读取昵称与通过题数。</p>
              </div>
            </div>
            <span v-if="settings.activeLuogu" class="badge mastered">已绑定</span>
          </div>
          <form class="handle-form" @submit.prevent="bindLuogu()">
            <label
              >洛谷 UID<input
                v-model="luoguUid"
                :aria-invalid="!!luoguUidError"
                aria-describedby="lg-uid-error"
                required
                pattern="[0-9]+"
                maxlength="10"
                inputmode="numeric"
                placeholder="例如 109757"
                :disabled="busy || luoguJob?.status === 'running'" /></label
            ><button class="primary" :disabled="busy || luoguJob?.status === 'running'">
              {{ busy ? '处理中…' : '绑定洛谷' }}<ArrowRight :size="16" />
            </button>
          </form>
          <p id="lg-uid-error" v-if="luoguUidError" class="field-error" role="alert">
            {{ luoguUidError }}
          </p>
          <p v-if="luoguError" class="field-error" role="alert">{{ luoguError }}</p>
          <p v-if="settings.activeLuogu" class="small subtle">
            {{
              luoguName
                ? `已绑定 ${luoguName}（UID ${settings.activeLuogu}）`
                : `已绑定 UID ${settings.activeLuogu}`
            }}
            <template v-if="luoguJob">
              ·
              {{
                {
                  running: '正在同步',
                  completed: '同步完成',
                  failed: '同步未完成',
                  interrupted: '同步已中断',
                }[luoguJob.status]
              }}
              · 已读取 {{ luoguJob.processed }} 条 · {{ luoguJob.message
              }}<template v-if="luoguJob.finishedAt"> · {{ fullDate(luoguJob.finishedAt) }}</template>
            </template>
          </p>
          <button
            v-if="settings.activeLuogu"
            class="small-button"
            :disabled="busy || luoguJob?.status === 'running'"
            @click="syncLuogu()"
          >
            同步洛谷提交 →
          </button>
          <p v-if="browserMode" class="small subtle">在线版受浏览器跨域限制，洛谷同步仅本地模式可用。</p>
          <p class="small subtle">
            洛谷改版后，提交记录需要登录才能查看，目前无法自动同步，只能读取主页信息；如洛谷重新开放，同步会自动恢复。
          </p>
        </section>
        <section
          v-show="settingsSection === 'accounts' && accountPlatform === 'cf'"
          class="panel settings-card"
        >
          <div class="section-head">
            <div class="section-title">
              <span class="section-icon"><Link2 :size="20" /></span>
              <div>
                <h2>Codeforces 账号</h2>
                <p>只需要公开用户名，无需密码或 API 密钥。</p>
              </div>
            </div>
            <span v-if="settings.activeHandle" class="badge mastered">已绑定</span>
          </div>
          <form class="handle-form" @submit.prevent="bind()">
            <label
              >Codeforces Handle<input
                v-model="handle"
                :aria-invalid="!!handleError"
                aria-describedby="cf-handle-error"
                required
                pattern="[a-zA-Z0-9_.\-]+"
                maxlength="64"
                placeholder="例如 tourist"
                :disabled="recentChecks > 0 || busy || job?.status === 'running'" /></label
            ><button class="primary" :disabled="recentChecks > 0 || busy || job?.status === 'running'">
              {{ busy ? '处理中…' : '绑定用户名' }}<ArrowRight :size="16" />
            </button>
          </form>
          <p id="cf-handle-error" v-if="handleError" class="field-error" role="alert">{{ handleError }}</p>
          <template v-if="settings.activeHandle && jobLoaded && !job">
            <p class="small subtle" role="status">已绑定，还没有导入提交记录。</p>
            <button class="small-button" :disabled="recentChecks > 0 || busy" @click="sync()">
              立即同步 Codeforces 提交 →
            </button>
          </template>
          <div v-if="settings.handles.length > 1" class="profile-switch">
            <span class="small subtle">本机账号分区</span
            ><button
              v-for="h in settings.handles"
              :key="h"
              :disabled="recentChecks > 0 || busy || job?.status === 'running' || h === settings.activeHandle"
              @click="bind(h)"
            >
              {{ h }}
            </button>
          </div>
          <p class="small subtle">切换用户名会使用独立的数据分区；已有笔记和复习进度仍然保留。</p>
        </section>
        <section
          v-show="settingsSection === 'accounts' && accountPlatform === 'xcpc'"
          class="panel settings-card"
        >
          <div class="section-head">
            <div class="section-title">
              <span class="section-icon"><Link2 :size="20" /></span>
              <div>
                <h2>XCPC Rating 选手</h2>
                <p>按姓名搜索公开选手，同名时请核对学校或组织。</p>
              </div>
            </div>
            <span v-if="settings.xcpcPlayer" class="badge mastered">已绑定</span>
          </div>
          <p v-if="settings.xcpcPlayer" class="alert success">
            当前选手：{{ settings.xcpcPlayer.name }} · {{ settings.xcpcPlayer.org }} ·
            {{ settings.xcpcPlayer.contests }} 场比赛
          </p>
          <form class="handle-form" @submit.prevent="searchXcpc">
            <label
              >选手姓名<input
                v-model="xcpcName"
                required
                maxlength="80"
                placeholder="输入选手姓名"
                :disabled="recentChecks > 0 || xcpcBusy || busy"
            /></label>
            <button class="primary" :disabled="recentChecks > 0 || xcpcBusy || busy">
              <Search :size="16" />{{ xcpcBusy ? '搜索中…' : '搜索选手' }}
            </button>
          </form>
          <div v-if="candidates.length" class="profile-switch" aria-label="XCPC 候选选手">
            <button
              v-for="candidate in candidates"
              :key="candidate.key"
              :disabled="recentChecks > 0 || xcpcBusy || busy"
              @click="bindXcpc(candidate.key)"
            >
              {{ candidate.name }} · {{ candidate.org }} · {{ candidate.contests }} 场
            </button>
          </div>
          <p class="small subtle">
            只绑定选中的唯一档案。切换后旧选手的比赛报告和补充笔记仍保留在本机；XCPC 与 Codeforces
            可单独使用。
          </p>
          <a
            class="text-link"
            href="https://hei-maom.github.io/xcpcrating/#/"
            target="_blank"
            rel="noopener noreferrer"
            >打开 XCPC Rating 原站</a
          >
        </section>
        <section v-show="settingsSection === 'sync'" class="panel settings-card">
          <div class="section-head">
            <div class="section-title">
              <span class="section-icon"><RefreshCw :size="20" /></span>
              <div>
                <h2>Codeforces 提交同步</h2>
                <p>首次读取全部公开历史，之后可增量更新。</p>
              </div>
            </div>
          </div>
          <div v-if="job" :class="['sync-status', job.status]">
            <div>
              <span :class="['status-dot', job.status]"></span
              ><strong>{{
                {
                  running: '正在同步',
                  completed: '同步完成',
                  failed: '同步未完成',
                  interrupted: '同步已中断',
                }[job.status]
              }}</strong
              ><span class="mono">{{ job.processed.toLocaleString() }} 条</span>
            </div>
            <p>{{ job.message }}</p>
            <small
              >开始于 {{ fullDate(job.startedAt)
              }}{{ job.finishedAt ? ' · 结束于 ' + fullDate(job.finishedAt) : '' }}</small
            >
            <div v-if="job.status === 'running'" class="progress-indeterminate"></div>
          </div>
          <div v-else class="quiet-empty align-left">
            <template v-if="settings.activeHandle">尚未同步。点击“开始首次同步”导入公开提交。</template>
            <template v-else
              >尚未同步。<RouterLink to="/settings?view=accounts&platform=cf"
                >绑定 Codeforces 用户名</RouterLink
              >后开始导入。</template
            >
          </div>
          <div class="button-row">
            <button
              class="primary"
              :disabled="recentChecks > 0 || busy || !settings.activeHandle || job?.status === 'running'"
              @click="sync()"
            >
              <RefreshCw :size="15" />{{ job ? '增量同步' : '开始首次同步' }}</button
            ><button
              :disabled="recentChecks > 0 || busy || !settings.activeHandle || job?.status === 'running'"
              @click="sync('full')"
            >
              全量重新核对</button
            ><button
              v-if="job && ['failed', 'interrupted'].includes(job.status)"
              :disabled="busy"
              @click="sync(job.mode, true)"
            >
              继续上次同步
            </button>
          </div>
          <p class="small subtle">
            公开 API
            按至少两秒的间隔请求。历史较多时需要等待；已读取数据会分页保存。全量核对用于更新较早的判题变化。
          </p>
        </section>
        <section v-show="settingsSection === 'sync'" class="panel settings-card">
          <h2>AtCoder 提交同步</h2>
          <p>同步公开提交及官方比赛历史，与 Codeforces 独立保存。</p>
          <p v-if="!settings.activeAtcoder">
            请先<RouterLink to="/settings?view=accounts&platform=atcoder">绑定 AtCoder 用户名</RouterLink>。
          </p>
          <p v-if="atcoderJob" role="status">
            <strong>{{
              { running: '正在同步', completed: '同步完成', failed: '同步未完成', interrupted: '同步已中断' }[
                atcoderJob.status
              ]
            }}</strong>
            · {{ atcoderJob.message }} · 已读取 {{ atcoderJob.processed }} 条
          </p>
          <div class="button-row">
            <button
              class="primary"
              :disabled="
                recentChecks > 0 || busy || !settings.activeAtcoder || atcoderJob?.status === 'running'
              "
              @click="syncAtcoder()"
            >
              <RefreshCw :size="15" />{{ atcoderJob ? '增量同步' : '首次同步' }}</button
            ><button
              :disabled="
                recentChecks > 0 || busy || !settings.activeAtcoder || atcoderJob?.status === 'running'
              "
              @click="syncAtcoder('full')"
            >
              全量核对</button
            ><button
              v-if="atcoderJob && ['failed', 'interrupted'].includes(atcoderJob.status)"
              :disabled="busy"
              @click="syncAtcoder(atcoderJob.mode, true)"
            >
              继续同步
            </button>
          </div>
          <p class="small subtle">
            请求间隔至少一秒。来源可能延迟或中断；失败时保留已导入数据，离线仍可复盘。
          </p>
        </section>
        <section v-show="settingsSection === 'sync'" id="xcpc-sync" class="panel settings-card">
          <h2>XCPC 比赛资料</h2>
          <p>从公开榜单刷新当前选手的比赛历史与 Rating（绑定后不会自动更新，可在此手动同步）。</p>
          <p v-if="!settings.xcpcPlayer?.key">
            请先到<RouterLink to="/settings?view=accounts&platform=xcpc">账号连接 · XCPC</RouterLink
            >搜索并绑定选手。
          </p>
          <template v-else>
            <p role="status">
              当前选手：{{ settings.xcpcPlayer.name }}
              <span v-if="xcpcHealth" class="small subtle">
                · 上次尝试 {{ xcpcHealth.lastAttempt ? fullDate(xcpcHealth.lastAttempt) : '—' }}<template v-if="xcpcHealth.lastSuccess"
                  >· 上次成功 {{ fullDate(xcpcHealth.lastSuccess) }}</template
              ></span
              >
            </p>
            <p v-if="xcpcSyncError" role="alert" class="alert error">{{ xcpcSyncError }}</p>
            <div class="button-row">
              <button class="primary" :disabled="xcpcSyncing" @click="syncXcpc">
                <RefreshCw :size="15" :class="{ spin: xcpcSyncing }" />{{ xcpcSyncing ? '正在同步…' : '立即更新比赛资料' }}
              </button>
              <a
                class="small-button"
                href="https://github.com/AAAArcana/xcpcrating/releases"
                target="_blank"
                rel="noreferrer"
                >查看榜单来源</a
              >
            </div>
            <p class="small subtle">来源为静态公开榜单，只在点击时拉取；失败保留已有资料，可重试。</p>
          </template>
        </section>
        <DataHealth v-if="settingsSection === 'sync'" />
        <div v-show="settingsSection === 'backup'"><BackupPanel /></div>
        <div v-show="settingsSection === 'ai'">
          <AiConfiguration :visible="settingsSection === 'ai'" />
        </div>
        <AcmBridge v-if="settingsSection === 'acm'" :visible="settingsSection === 'acm'" />
        <section v-if="settingsSection === 'about'" class="panel settings-card">
          <div class="section-head">
            <div class="section-title">
              <span class="section-icon"><DownloadCloud :size="20" /></span>
              <div>
                <h2>软件更新</h2>
                <p>安装版在启动后自动检查 GitHub Releases（每 6 小时复查、后台静默下载）；也可以在这里主动检查并立即安装。</p>
              </div>
            </div>
          </div>
          <div v-if="!updateBridge || !updateState" class="quiet-empty">
            网页版没有应用更新机制。桌面版安装包请到
            <a
              href="https://github.com/LLLLLei073/contest-review/releases/latest"
              target="_blank"
              rel="noreferrer"
              >GitHub Releases</a
            >
            下载。
          </div>
          <div v-else-if="updateState.channel === 'dev'" class="quiet-empty">
            开发模式不提供自动更新。当前版本 v{{ updateState.currentVersion }}。
          </div>
          <template v-else>
            <div v-if="updateState.channel === 'portable'" class="alert">
              便携版无法自我替换。请到
              <a
                href="https://github.com/LLLLLei073/contest-review/releases/latest"
                target="_blank"
                rel="noreferrer"
                >GitHub Releases</a
              >
              手动下载新版替换当前文件。
            </div>
            <template v-else>
              <p class="small subtle">
                当前版本 v{{ updateState.currentVersion }}（安装版 · 自动更新已开启）。{{
                  updateState.lastCheckAt ? `上次检查：${fullDate(updateState.lastCheckAt)}。` : ''
                }}
              </p>
              <div
                v-if="updateStatus === 'downloading'"
                class="daily-progress settings-update-progress"
                role="progressbar"
                aria-label="更新下载进度"
                :aria-valuenow="updatePercent"
                aria-valuemin="0"
                aria-valuemax="100"
              >
                <span :style="{ transform: `scaleX(${updatePercent / 100})` }"></span>
              </div>
              <p v-if="updateStatus === 'downloading'" class="small">
                发现新版本，正在下载 {{ updatePercent }}%…
              </p>
              <p v-else-if="updateStatus === 'none'" class="small subtle">已是最新版本。</p>
              <div v-else-if="updateStatus === 'error'" class="alert error" role="alert">
                {{ updateError }}
              </div>
              <div class="button-row">
                <button class="small-button" :disabled="updateBusy" @click="checkForUpdate">
                  <RefreshCw :size="14" :class="{ spin: updateStatus === 'checking' }" />
                  {{ updateStatus === 'checking' ? '正在检查…' : '检查更新' }}
                </button>
                <button
                  v-if="updateStatus === 'downloaded' && updateState.downloadedVersion"
                  class="button primary"
                  @click="installUpdate"
                >
                  重启并安装 v{{ updateState.downloadedVersion }}
                </button>
              </div>
            </template>
          </template>
        </section>
      </div>
      <section class="settings-note">
        <ShieldCheck :size="30" />
        <h2>让记录留在自己手里。</h2>
        <p>
          {{
            browserMode
              ? '数据保存在当前浏览器的 IndexedDB 中，不会跨设备自动同步。页面缓存完成后，离线也能查看笔记、整理错因和复习。'
              : '数据保存在本机的 SQLite 数据库中。即使没有网络，也能查看笔记、整理错因和完成复习。'
          }}
        </p>
        <hr />
        <h3>同步会带来什么？</h3>
        <ul>
          <li>题目名称、难度与算法标签</li>
          <li>每次提交的时间、语言与判题结果</li>
          <li>关联比赛与公开评级变化</li>
        </ul>
        <h3>需要你留下什么？</h3>
        <p>当时的思路、真正的错因、解法与代码。通过评测之后，仍值得再独立做一次。</p>
      </section>
    </div>
  </div>
</template>
