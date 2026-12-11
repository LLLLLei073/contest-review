<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref, watch } from 'vue';
import { api, dataRevision, fullDate, settings } from '../../api';
import { knowledgeCards } from '../../../shared/knowledge';
import { localDay } from '../../../shared/core-store';
import {
  planningStateSchema,
  planDecisionSchema,
  type PlanningState,
  type PlanDecision,
} from '../../../shared/planning-domain';
import type { ContestPerformance } from '../../../shared/contest-performance';
import type { CategoryName } from '../../../shared/training';
import { categoryNames } from '../../../shared/training';
import type { WeeklyGoal } from '../../../shared/weekly';
import type { LearningRecord } from '../../../shared/learning-domain';
import Markdown from '../Markdown.vue';
import LearningPath from './LearningPath.vue';
import PlanPreview from './PlanPreview.vue';
const props = defineProps<{
  /** 复用宿主的学习状态会话：统一历史与 AI 调整共用它，避免重复拉取。 */
  session?: ReturnType<typeof import('../../learningState').useLearningState>;
}>();
const emit = defineEmits<{ goalSaved: []; planApplied: [] }>();
const state = ref<PlanningState>(),
  decision = ref<PlanDecision>();
const error = ref(''),
  message = ref(''),
  loading = ref(false),
  busy = ref(false),
  budget = ref<number | null>(null),
  targets = ref<string[]>([]),
  newCount = ref(8);
const date = ref(localDay(new Date(Date.now() + 86400000)));
const tomorrow = computed(() => localDay(new Date(Date.now() + 86400000)));
const maxDate = computed(() => localDay(new Date(Date.now() + 30 * 86400000)));
const configured = computed(() => !!settings.value.activeHandle || !!settings.value.activeAtcoder);
// 周目标：唯一 UI 写入是 /planning/goal；生效周可选本周与未来四周。
const goalScope = ref(0);
const goalSelected = ref<CategoryName[]>([]);
const weeklyGoal = ref<WeeklyGoal | null>(null);
const goalDate = computed(() => localDay(new Date(Date.now() + goalScope.value * 7 * 86400000)));
const goalScopeLabel = (n: number) => (n === 0 ? '本周' : n === 1 ? '下周' : `未来第 ${n} 周`);
function syncGoal(goal: WeeklyGoal | null) {
  weeklyGoal.value = goal;
  if (goal && goalScope.value === 0) goalSelected.value = goal.categories as CategoryName[];
}
let alive = true,
  serial = 0,
  initialized = false;
onScopeDispose(() => {
  alive = false;
  serial++;
});
const owner = () => `${settings.value.activeHandle}:${settings.value.activeAtcoder}`;
async function load() {
  if (!configured.value) return;
  const request = ++serial,
    scope = owner();
  loading.value = true;
  error.value = '';
  try {
    const next = planningStateSchema.parse(await api('/planning/state'));
    if (!alive || request !== serial || scope !== owner()) return;
    state.value = next;
    if (!initialized) {
      budget.value = next.options.budget;
      targets.value = [...next.options.targets];
      newCount.value = next.options.newCount;
      initialized = true;
    }
    if (decision.value) decision.value = next.decisions.find((d) => d.id === decision.value!.id);
    const weekly = await api<{ goal: WeeklyGoal | null; assigned: number; completed: number }>(
      '/training/weekly',
    );
    if (!alive || request !== serial || scope !== owner()) return;
    syncGoal(weekly.goal ?? null);
  } catch (e) {
    if (alive && request === serial) error.value = (e as Error).message;
  } finally {
    if (alive && request === serial) loading.value = false;
  }
}
/** 合并保存：一次点击同时写偏好与生效周的领域（领域仅 CF 账号可用）。 */
async function saveDirection() {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  message.value = '';
  const scope = owner();
  try {
    const next = planningStateSchema.parse(
      await api(
        '/planning/state',
        { budget: budget.value, targets: targets.value, newCount: newCount.value },
        'PUT',
      ),
    );
    if (!alive || scope !== owner()) return;
    state.value = next;
    decision.value = undefined;
    let goalNote = '';
    if (settings.value.activeHandle && goalSelected.value.length) {
      await api('/planning/goal', {
        date: goalDate.value,
        mode: goalSelected.value.length === 1 ? 'focus' : 'balanced',
        categories: goalSelected.value,
      });
      if (!alive || scope !== owner()) return;
      goalNote = `，${goalScopeLabel(goalScope.value)}训练领域已更新`;
    }
    message.value = '学习方向已保存' + goalNote + '；既有今日题单保持固定';
    await load();
    if (goalSelected.value.length && goalScope.value === 0) emit('goalSaved');
  } catch (e) {
    if (alive && scope === owner()) error.value = (e as Error).message;
  } finally {
    if (alive) busy.value = false;
  }
}
// —— 预览：规则版为主，AI 调整为可选来源 ——
const useAi = ref(false);
const aiBusy = ref(false);
const autoAdjust = computed(
  () => props.session?.state.value?.records.some((r) => r.kind === 'preferences' && r.auto) ?? false,
);
const aiPreview = ref<Extract<LearningRecord, { kind: 'revision' }>>();
async function toggleAuto() {
  if (aiBusy.value) return;
  aiBusy.value = true;
  try {
    await props.session?.run('preferences', { auto: !autoAdjust.value });
  } finally {
    aiBusy.value = false;
  }
}
async function previewNow() {
  if (busy.value || aiBusy.value) return;
  error.value = '';
  message.value = '';
  if (useAi.value) {
    aiBusy.value = true;
    try {
      const result = await props.session?.run('agent', { automatic: false, preview: true });
      if (result?.kind === 'revision') aiPreview.value = result;
      else if (result === undefined) error.value = props.session?.error.value || 'AI 调整生成失败';
    } finally {
      aiBusy.value = false;
    }
  } else {
    await run('preview');
  }
}
async function applyAi() {
  if (!aiPreview.value || aiBusy.value) return;
  aiBusy.value = true;
  try {
    const result = await props.session?.run('agent-apply', aiPreview.value);
    if (result) {
      aiPreview.value = undefined;
      message.value = 'AI 调整已采用，次日题单已更新';
      emit('planApplied');
      await props.session?.load();
    }
  } finally {
    aiBusy.value = false;
  }
}
async function revertAi(id: string) {
  if (aiBusy.value) return;
  aiBusy.value = true;
  try {
    await props.session?.run('revert', { id });
    await props.session?.load();
  } finally {
    aiBusy.value = false;
  }
}
async function run(action: 'preview' | 'apply' | 'revert', excludeKeys: string[] = []) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  message.value = '';
  const scope = owner();
  try {
    const input =
      action === 'preview'
        ? {
            date: date.value,
            budget: budget.value,
            targets: targets.value,
            newCount: newCount.value,
            excludeKeys,
          }
        : { id: decision.value?.id };
    const next = planDecisionSchema.parse(await api('/planning/' + action, input));
    if (!alive || scope !== owner()) return;
    decision.value = next;
    message.value =
      action === 'apply'
        ? '未来计划已采用'
        : action === 'revert'
          ? '已恢复变更前的安排'
          : '预览已生成，确认后生效';
    await load();
    if (action === 'apply') emit('planApplied');
  } catch (e) {
    if (alive && scope === owner()) error.value = (e as Error).message;
  } finally {
    if (alive) busy.value = false;
  }
}
/** 统一计划历史：规划决策 + AI 修订（长期计划 cohort 历史在长期计划分节内）。 */
const performance = computed(() => state.value?.performance ?? null);
const signedDelta = (n: number) => (n > 0 ? '+' + n : String(n));
const styleLabel = { sprint: '冲刺', steady: '稳态节奏' } as const;
const levelLabel: Record<ContestPerformance['signals'][number]['level'], string> = {
  focus: '关注',
  watch: '留意',
  info: '观察',
};
const timeline = computed(() => {
  const items: {
    id: string;
    at: string;
    kind: 'plan' | 'ai';
    label: string;
    status: string;
    decision?: PlanDecision;
    revision?: { id: string; reverted: boolean };
  }[] = [];
  for (const d of state.value?.decisions ?? [])
    items.push({
      id: d.id,
      at: d.createdAt,
      kind: 'plan',
      label: `${d.request.date} 规划决策`,
      status: { preview: '待确认', applied: '已采纳', reverted: '已撤回', expired: '已失效' }[d.status],
      decision: d,
    });
  for (const r of props.session?.state.value?.records ?? [])
    if (r.kind === 'revision')
      items.push({
        id: r.id,
        at: r.createdAt,
        kind: 'ai',
        label: `${r.date} AI 次日调整`,
        status: r.reverted ? '已撤回' : '已应用',
        revision: { id: r.id, reverted: r.reverted },
      });
  return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 12);
});
onMounted(() => void load());
watch(dataRevision, () => {
  if (state.value && !busy.value) void load();
});
watch(owner, () => {
  serial++;
  initialized = false;
  state.value = undefined;
  decision.value = undefined;
  budget.value = null;
  targets.value = [];
  newCount.value = 8;
  weeklyGoal.value = null;
  aiPreview.value = undefined;
  void load();
});
</script>
<template>
  <div class="planning-workspace">
    <p v-if="!configured" class="quiet-empty">
      连接训练账号后，即可根据真实记录建立学习路径。<RouterLink to="/settings?view=accounts"
        >连接账号</RouterLink
      >
    </p>
    <p v-if="loading && !state" role="status" class="quiet-empty">正在整理学习证据…</p>
    <div v-if="error" role="alert" class="alert error">
      {{ error }}<button :disabled="busy" @click="load">刷新数据</button>
    </div>
    <p v-if="message" role="status">{{ message }}</p>
    <template v-if="state">
      <section class="panel planning-options">
        
        <h2>学习方向</h2>
        <p class="subtle">
          训练领域决定每日新题的配额方向，预算与新题量控制强度。保存后只作用于未来的安排，当天题单保持稳定。
        </p>
        <div class="planning-fields">
          <label
            >生效周<select v-model.number="goalScope">
              <option v-for="n in [0, 1, 2, 3, 4]" :key="n" :value="n">{{ goalScopeLabel(n) }}</option>
            </select></label
          ><label
            >每天可用时间<select v-model="budget">
              <option :value="null">按题量安排</option>
              <option v-for="minutes in [15, 30, 45, 60, 90, 120, 180, 240]" :key="minutes" :value="minutes">
                {{ minutes }} 分钟
              </option>
            </select></label
          ><label
            >每日新题量<select v-model.number="newCount">
              <option v-for="count in [6, 7, 8, 9, 10]" :key="count" :value="count">{{ count }} 题</option>
            </select></label
          >
        </div>
        <div v-if="settings.activeHandle" class="knowledge-choices goal-choices">
          <label v-for="category in categoryNames" :key="category"
            ><input v-model="goalSelected" type="checkbox" :value="category" />{{ category }}</label
          >
        </div>
        <p v-if="settings.activeHandle" class="small subtle">
          当前{{ goalScopeLabel(goalScope) }}：{{
            weeklyGoal && goalScope === 0
              ? (weeklyGoal.mode === 'focus' ? '专注' : '均衡') + ' · ' + weeklyGoal.categories.join('、')
              : '未设定'
          }}。选 1 个领域为专注，2 个以上为均衡。
        </p>
        <details class="advanced-targets">
          <summary>高级：精确到知识点 · 已选 {{ targets.length }} 个</summary>
          <div class="knowledge-choices">
            <label v-for="card in knowledgeCards" :key="card.id"
              ><input v-model="targets" type="checkbox" :value="card.id" />{{ card.title }}</label
            >
          </div>
          <p class="small subtle">
            选择知识点后，学习路径与预览会优先安排它们及其解锁前置；只选领域已足够日常使用。
          </p>
        </details>
        <div class="button-row">
          <button
            class="primary"
            :disabled="busy || (!!settings.activeHandle && !goalSelected.length)"
            @click="saveDirection"
          >
            {{ busy ? '正在保存…' : '保存学习方向' }}
          </button>
        </div>
        <p v-if="!settings.activeHandle" class="small subtle">
          当前仅绑定 AtCoder：领域目标与 CF 新题选题不可用，预算与新题量仍生效。
        </p>
      </section>
      <section class="panel planning-preview">
        
        <h2>预览未来计划</h2>
        <p class="subtle">
          按上面的方向生成某一天的完整题单：先修、预算与周目标约束选题，长期计划当日的题会原样保留。确认后才生效。
        </p>
        <div class="planning-fields">
          <label>计划日期<input v-model="date" type="date" :min="tomorrow" :max="maxDate" /></label>
        </div>
        <div class="preview-switches">
          <label class="plan-switch"
            ><input v-model="useAi" type="checkbox" />让 AI 参与调整这份预览</label
          >
          <label class="plan-switch"
            ><input
              type="checkbox"
              :checked="autoAdjust"
              :disabled="aiBusy"
              @change="toggleAuto"
            />自动调整次日计划（应用运行时触发）</label
          >
        </div>
        <div class="button-row">
          <button class="primary" :disabled="busy || aiBusy" @click="previewNow">
            {{ busy || aiBusy ? '正在处理…' : useAi ? '生成 AI 调整预览' : '预览未来计划' }}
          </button>
        </div>
        <PlanPreview
          v-if="decision"
          :decision="decision"
          :busy="busy"
          @apply="run('apply')"
          @revert="run('revert')"
          @replace="(key) => run('preview', [...decision!.request.excludeKeys, key])"
        />
        <div v-if="aiPreview" class="plan-ai-preview">
          <h3>{{ aiPreview.date }} · AI 调整预览</h3>
          <Markdown :text="aiPreview.reason" />
          <p>调整前：{{ aiPreview.before.newKeys.join('、') || '尚未生成' }}</p>
          <p>调整后：{{ aiPreview.after.newKeys.join('、') || '（无新题）' }}</p>
          <p class="small subtle">题单尚未变更。确认时会重新校验账号、预算、学习证据与候选状态。</p>
          <div class="button-row">
            <button class="primary" :disabled="aiBusy" @click="applyAi">确认采用此调整</button
            ><button :disabled="aiBusy" @click="aiPreview = undefined">放弃此预览</button>
          </div>
        </div>
      </section>
      <details v-if="performance" class="panel planning-performance">
        <summary>
          赛时表现观察 · 近 {{ performance.windowDays }} 天 {{ performance.sampledContests }} 场
          rating 比赛<template v-if="performance.ratingTrend.delta !== null"
            >，Rating {{ performance.ratingTrend.start }} → {{ performance.ratingTrend.end }}（{{
              signedDelta(performance.ratingTrend.delta)
            }}）</template
          >
        </summary>
        <p v-for="signal in performance.signals" :key="signal.id" class="perf-signal">
          <span class="badge" :class="signal.level === 'focus' ? 'pending' : signal.level === 'watch' ? 'reviewing' : ''">
            {{ levelLabel[signal.level] }}
          </span>
          <span><strong>{{ signal.title }}</strong>——{{ signal.evidence }} {{ signal.suggestion }}</span>
        </p>
        <div class="table-scroll perf-table">
          <table>
            <thead>
              <tr>
                <th>日期</th>
                <th>Rating</th>
                <th>赛时解出 / 尝试</th>
                <th>失败提交</th>
                <th>最后提交用时</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="c in performance.contests" :key="c.contestId">
                <td>{{ c.day }}</td>
                <td>{{ c.oldRating }} → {{ c.newRating }}（{{ signedDelta(c.newRating - c.oldRating) }}）</td>
                <td>{{ c.solvedCount }} / {{ c.attemptedCount }}</td>
                <td>{{ c.failures }}</td>
                <td>{{ c.timeUsedPercent === null ? '—' : c.timeUsedPercent + '%' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <h3>赛时未 AC · 补题队列</h3>
        <p v-if="!performance.frontier.length" class="quiet-empty">
          近期比赛没有留下「尝试未 AC」的题目；预览会按当前薄弱点正常选题。
        </p>
        <div v-else class="table-scroll perf-table">
          <table>
            <thead>
              <tr>
                <th>比赛</th>
                <th>题目</th>
                <th>难度</th>
                <th>赛时尝试</th>
                <th>安排</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="f in performance.frontier" :key="f.key">
                <td>{{ f.contestAt }} · {{ f.contestId }}</td>
                <td>
                  <a :href="'https://codeforces.com/contest/' + f.contestId + '/problem/' + f.index" target="_blank" rel="noreferrer"
                    >{{ f.index }}「{{ f.name }}」</a
                  >
                </td>
                <td>{{ f.rating ?? '—' }}</td>
                <td>{{ f.attempts }} 次（{{ f.failures }} 败）</td>
                <td>
                  <span v-if="performance.adjustments.upsolveKeys.includes(f.key)" class="badge pending">预览优先补题</span>
                  <span v-else class="small subtle">超出补题窗口</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="small subtle">
          难度带口径：{{ performance.anchor.basis || '暂无赛时 AC 难度样本' }}<template
            v-if="performance.adjustments.bandShift !== 0"
            >，练习难度带{{ performance.adjustments.bandShift > 0 ? '上探' : '回落' }}
            {{ Math.abs(performance.adjustments.bandShift) }}</template
          >，只作用于之后的预览与长期计划生成，今日题单保持固定。<template
            v-if="performance.adjustments.styleHint !== 'balanced'"
            >长期计划风格建议：{{ styleLabel[performance.adjustments.styleHint] }}。</template
          >
          统计口径：正式参赛提交，最多回看 8 场；模拟赛与练习提交不计入。
        </p>
      </details>
      <LearningPath
        :path="decision?.path ?? state.path"
        :tracing="state.tracing"
        :evidence="state.evidence"
      />
      <details class="panel planning-outcomes">
        <summary>规划后的实际训练</summary>
        <p v-if="state.followup" class="small">
          当前逾期复习 {{ state.followup.overdue }} 题 · 迁移独立完成
          {{ state.followup.transferIndependent }} / 已评价 {{ state.followup.transferEvaluated }} ·
          迁移待验证 {{ state.followup.transferPending }}。
        </p>
        <p v-if="!state.outcomes.length" class="quiet-empty">
          尚无已采纳计划的后续记录。积累训练后可比较预估和实际用时。
        </p>
        <div v-else class="table-scroll">
          <table>
            <thead>
              <tr>
                <th>日期</th>
                <th>已评价 / 安排</th>
                <th>可核验独立完成</th>
                <th>提示依赖</th>
                <th>每小时独立完成</th>
                <th>记录用时</th>
                <th>计划估时</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in state.outcomes" :key="item.id">
                <td>{{ item.date }} {{ item.elapsed ? '' : '· 尚未开始' }}</td>
                <td>{{ item.evaluated }} / {{ item.assigned }}</td>
                <td>{{ item.independent }}</td>
                <td>{{ item.hint }} / {{ item.evaluated }}</td>
                <td>
                  {{
                    item.independentPerHour === null ? '用时不足' : item.independentPerHour.toFixed(2) + ' 题'
                  }}
                </td>
                <td>
                  {{ item.timed ? item.minutes + ' 分钟' : '缺少用时' }} · {{ item.timed }}/{{
                    item.attempts
                  }}
                  次有用时
                </td>
                <td>{{ item.estimatedMinutes }} 分钟</td>
              </tr>
            </tbody>
          </table>
        </div>
      </details>
      <details v-if="timeline.length || state.paths.length > 1" class="panel planning-history">
        <summary>计划历史与版本</summary>
        <div v-for="item in timeline" :key="item.kind + item.id" class="history-row">
          <span>
            <span class="badge" :class="item.kind === 'plan' ? 'pending' : 'reviewing'">
              {{ item.kind === 'plan' ? '规划' : 'AI' }}
            </span>
            {{ item.label }} · {{ item.status }}
          </span>
          <span class="history-actions">
            <button v-if="item.decision" class="small-button" @click="decision = item.decision">
              查看版本
            </button>
            <button
              v-if="item.revision && !item.revision.reverted"
              class="small-button"
              :disabled="aiBusy"
              @click="revertAi(item.id)"
            >
              撤回此版本
            </button>
          </span>
        </div>
        <template v-if="state.paths.length > 1">
          <h3>目标路径变化</h3>
          <p v-for="path in state.paths" :key="path.id">
            {{ fullDate(path.createdAt) }} ·
            {{ path.path.nodes.map((n) => n.title).join(' → ') || '未指定目标' }}
          </p>
        </template>
      </details>
    </template>
  </div>
</template>
<style scoped>
.planning-workspace {
  display: grid;
  gap: 20px;
}
.planning-options,
.knowledge-estimates,
.planning-outcomes,
.planning-history,
.planning-performance {
  padding: 24px;
}
.planning-performance summary {
  cursor: pointer;
  font-size: var(--text-sm);
  color: var(--muted);
}
.planning-performance h3 {
  margin: 16px 0 8px;
  font-size: var(--text-base);
}
.perf-signal {
  display: flex;
  gap: 10px;
  align-items: baseline;
  font-size: var(--text-sm);
  line-height: 1.8;
  margin: 10px 0 0;
}
.perf-signal .badge {
  flex: none;
}
.perf-table {
  margin-top: 12px;
}
.planning-options h2 {
  margin: 10px 0;
}
.planning-fields {
  display: flex;
  gap: 24px;
  flex-wrap: wrap;
  margin: 24px 0;
}
.planning-fields label {
  display: grid;
  gap: 8px;
  font-size: var(--text-sm);
}
.planning-fields input,
.planning-fields select {
  min-width: 180px;
  padding: 10px;
}
.knowledge-choices {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 12px;
  margin: 20px 0;
}
.knowledge-choices label {
  display: flex;
  flex-direction: row;
  justify-content: flex-start;
  gap: 8px;
  align-items: center;
  font-size: var(--text-sm);
  min-height: 36px;
  text-align: left;
}
.knowledge-choices input[type='checkbox'] {
  width: 16px;
  height: 16px;
  flex: 0 0 16px;
  margin: 0;
}
.planning-options > .button-row {
  margin-top: 24px;
}
.planning-preview {
  padding: 24px;
}
.planning-preview h2 {
  margin: 10px 0;
}
.preview-switches {
  display: grid;
  gap: 10px;
  margin-bottom: 18px;
}
.advanced-targets summary {
  cursor: pointer;
  font-size: var(--text-sm);
  color: var(--muted);
}
.advanced-targets p {
  margin: 8px 0 0;
}
.plan-switch {
  display: inline-flex;
  flex-direction: row;
  align-items: center;
  gap: 8px;
  font-size: var(--text-sm);
  font-weight: 400;
  cursor: pointer;
  margin: 0;
}
.plan-switch input[type='checkbox'] {
  width: 16px;
  height: 16px;
  flex: 0 0 16px;
  margin: 0;
}
.history-actions {
  display: flex;
  gap: 8px;
  flex: none;
}
.planning-history h3 {
  margin: 16px 0 8px;
  font-size: var(--text-base);
}
.goal-choices {
  grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
}
.table-scroll {
  overflow: auto;
}
.table-scroll table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
  font-size: var(--text-base);
}
.table-scroll th,
.table-scroll td {
  padding: 12px 8px;
  border-bottom: 1px solid var(--line);
  white-space: nowrap;
}
.table-scroll th {
  font-size: var(--text-xs);
  color: var(--muted);
}
.history-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 0;
  border-bottom: 1px solid var(--line);
  font-size: var(--text-sm);
}
.planning-history p,
.planning-outcomes p {
  font-size: var(--text-base);
  line-height: 1.8;
}
@media (max-width: 500px) {
  .knowledge-choices {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .planning-options,
  .knowledge-estimates,
  .planning-outcomes,
  .planning-history,
  .planning-performance {
    padding: 18px;
  }
  .planning-fields {
    gap: 12px;
  }
  .planning-fields label {
    flex: 1;
  }
  .planning-fields input,
  .planning-fields select {
    min-width: 0;
    width: 100%;
  }
  .history-row {
    align-items: flex-start;
    flex-direction: column;
  }
}
</style>
