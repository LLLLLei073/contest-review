<script setup lang="ts">
import { ref, watch } from 'vue';
import { MonitorCheck } from 'lucide-vue-next';
import { api, notify } from '../../api';

const props = defineProps<{ visible: boolean }>();

const url = ref('');
const token = ref('');
const syncEnabled = ref(false);
const autoConfirmEval = ref(false);
const configured = ref(false);
const lastSyncAt = ref<string | null>(null);
const lastIngested = ref(0);
const syncing = ref(false);
const saving = ref(false);
const discovering = ref(false);
const error = ref('');
const loaded = ref(false);

async function load() {
  error.value = '';
  try {
    const next = await api<{
      configured: boolean;
      url: string;
      token: string;
      syncEnabled: boolean;
      autoConfirmEval?: boolean;
      lastSyncAt?: string | null;
      lastIngested?: number;
    }>('/acm/settings');
    url.value = next.url;
    token.value = next.token;
    syncEnabled.value = next.syncEnabled;
    autoConfirmEval.value = next.autoConfirmEval ?? false;
    configured.value = next.configured;
    loaded.value = true;
    const status = await api<{ lastSyncAt?: string | null; lastIngested?: number }>('/acm/status');
    lastSyncAt.value = status.lastSyncAt ?? null;
    lastIngested.value = status.lastIngested ?? 0;
  } catch (e) {
    error.value = (e as Error).message;
  }
}

watch(
  () => props.visible,
  (visible) => {
    if (visible && !loaded.value) void load();
  },
  { immediate: true },
);

async function save() {
  if (saving.value) return;
  saving.value = true;
  error.value = '';
  try {
    const next = await api<{
      configured: boolean;
      url: string;
      token: string;
      syncEnabled: boolean;
    }>('/acm/settings', {
      url: url.value,
      token: token.value,
      syncEnabled: syncEnabled.value,
      autoConfirmEval: autoConfirmEval.value,
    }, 'PUT');
    token.value = next.token;
    configured.value = next.configured;
    notify('测评机联动设置已保存');
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    saving.value = false;
  }
}

async function discover() {
  if (discovering.value) return;
  discovering.value = true;
  error.value = '';
  try {
    const result = await api<{ found: boolean; url?: string }>('/acm/discover');
    if (result.found && result.url) {
      url.value = result.url;
      notify(`已发现本机测评机：${result.url}，填入令牌后保存即可联动`);
    } else {
      error.value = '未在本机发现 AcM（探测了 27123/27124 端口）；请确认测评机正在运行';
    }
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    discovering.value = false;
  }
}

async function syncNow() {
  if (syncing.value) return;
  syncing.value = true;
  error.value = '';
  try {
    const outcome = await api<{ ingested: number; skipped: number }>('/acm/sync', {});
    notify(`同步完成：新落库 ${outcome.ingested} 条提交（跳过 ${outcome.skipped} 条）`);
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    syncing.value = false;
  }
}
</script>
<template>
  <section class="panel settings-card" aria-label="测评机联动">
    <div class="section-head">
      <div class="section-title">
        <span class="section-icon"><MonitorCheck :size="20" /></span>
        <div>
          <h2>测评机联动（AcM）</h2>
          <p>
            与本机运行的 AcM
            测评机组成闭环：它拉取每日计划抓题与判题，AC 结果回写到这里作为重做证据。地址只允许本机回环。
          </p>
        </div>
      </div>
    </div>
    <div v-if="error" role="alert" class="alert error">{{ error }}</div>
    <div class="settings-fields">
      <label
        >测评机地址<input
          v-model="url"
          type="url"
          placeholder="http://127.0.0.1:27123"
          autocomplete="off"
          @blur="
            () => {
              if (url && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/.test(url.trim()))
                error = '测评机地址只允许 http://127.0.0.1 或 http://localhost（可带端口）';
              else error = '';
            }
          "
      /></label>
      <label
        >judge-data 令牌<input
          v-model="token"
          type="password"
          placeholder="AcM 管理端「运行环境」弹窗可复制"
          autocomplete="off"
      /></label>
      <label class="settings-check">
        <input v-model="syncEnabled" type="checkbox" />
        自动同步（每 10 分钟拉取一次判题记录）
      </label>
      <label class="settings-check">
        <input v-model="autoConfirmEval" type="checkbox" />
        自动确认评价（同步后把当日 AcM 判 AC 的待评价题自动记录为独立完成）
      </label>
    </div>
    <div class="button-row">
      <button class="button primary" :disabled="saving" @click="save">
        {{ saving ? '正在保存…' : '保存设置' }}
      </button>
      <button class="button" :disabled="syncing || !configured" @click="syncNow">
        {{ syncing ? '正在同步…' : '立即同步' }}
      </button>
      <button class="small-button" :disabled="discovering" @click="discover">
        {{ discovering ? '正在探测…' : '自动发现本机 AcM' }}
      </button>
    </div>
    <p class="small subtle">
      {{
        lastSyncAt
          ? `上次同步 ${new Date(lastSyncAt).toLocaleString('zh-CN')}，落库 ${lastIngested} 条提交记录。`
          : '尚未同步过。'
      }}
      令牌只保存在本地数据库，并随备份导出；泄露后在 AcM 的 settings.json 删除
      reviewBridgeToken 键重启即可重新生成。
    </p>
  </section>
</template>
<style scoped>
.settings-fields {
  display: grid;
  gap: 14px;
  margin: 18px 0;
}
.settings-fields label {
  display: grid;
  gap: 8px;
  font-size: var(--text-sm);
}
.settings-fields input {
  min-width: 220px;
  padding: 10px;
}
.settings-check {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 8px;
}
</style>
