<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute } from 'vue-router';
import { ArrowLeft, ExternalLink, EyeOff, Clock3, Sparkles, Trash2 } from 'lucide-vue-next';
import { api, notify, statusLabels, resultLabels, fullDate, localDate, unixTime } from '../api';
import { useConfirm } from '../composables/useConfirm';
import {
  verdictLabel,
  emptyReview,
  type ProblemRow,
  type CFSubmission,
  type Attempt,
  type Review,
} from '../../shared/domain';
import type { AiReviewRecord } from '../../shared/ai-review';
import Markdown from '../components/Markdown.vue';
import ReviewEditor from '../components/review/ReviewEditor.vue';
import ReviewProgress from '../components/review/ReviewProgress.vue';
import EvidenceTimeline from '../components/review/EvidenceTimeline.vue';
import { learningEvidence } from '../../shared/learning-evidence';
import { knowledgeFor } from '../../shared/knowledge';
import { useLearningState } from '../learningState';
import { useSection } from '../sections';
import LearningProblem from '../components/LearningProblem.vue';
import AttemptForm, { type AttemptResult } from '../components/training/AttemptForm.vue';
import { problemReturnLocation } from '../../shared/problem-filters';
const { confirmDialog } = useConfirm();
const route = useRoute(),
  key = String(route.params.key);
const tab = useSection(
  ['notes', 'submissions', 'attempts', 'assistant', 'evidence'] as const,
  'notes',
);
const evidenceState = useLearningState();
watch(
  tab,
  (value) => {
    // 复盘笔记页就近展示相关模板，学习证据页展示工具记录——两者共用学习状态。
    if (value === 'evidence' || value === 'notes') void evidenceState.load();
  },
  { immediate: true },
);
// 与本题知识点相关的已入库模板：复盘时就近参考自己的写法，不必跳去知识中心。
const reviewTemplates = computed(() => {
  const tags = data.value?.problem.tags ?? [];
  const skills = tags.length ? knowledgeFor(tags) : [];
  if (!skills.length) return [];
  return (evidenceState.state.value?.templates ?? [])
    .filter((t) => t.confirmed && t.knowledgeIds.some((id) => skills.includes(id)))
    .slice(0, 3);
});
const tool = useSection(['code', 'hints', 'stress', 'experience', 'transfer'] as const, 'code', 'tool');
const showSharedCode = ref(false);
const evaluationCard = ref<HTMLElement | null>(null);
function focusEvaluation() {
  evaluationCard.value?.scrollIntoView({ block: 'start', behavior: 'auto' });
  const heading = evaluationCard.value?.querySelector<HTMLElement>('h2');
  if (heading) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
}
const learningOpened = ref(tab.value === 'assistant' && tool.value !== 'code');
watch([tab, tool], () => {
  if (tab.value === 'assistant' && tool.value !== 'code') learningOpened.value = true;
});
const data = ref<{
    problem: ProblemRow;
    submissions: CFSubmission[];
    attempts: Attempt[];
    battle?: import('../../shared/battle-domain').BattleReward[];
  } | null>(null),
  draft = ref<Review>(emptyReview()),
  snapshot = ref(''),
  error = ref(''),
  busy = ref(false);
// 评价结果单独留引用：ReviewProgress 的提示文案跟随当前选择。
const attempt = ref<{ result: AttemptResult }>({ result: 'independent' });
const attemptForm = ref<InstanceType<typeof AttemptForm> | null>(null);
// 耗时参照：本题难度带的已评价中位分钟数（样本 ≥5 才展示）。
const paceBands = ref<{ band: number | null; median: number; samples: number }[]>([]);
const paceHint = computed(() => {
  const rating = data.value?.problem.rating;
  if (rating === null || rating === undefined) return '';
  const band = Math.floor(rating / 100) * 100;
  const hit = paceBands.value.find((b) => b.band === band);
  return hit && hit.samples >= 5 ? `同难度（${band}）通常约 ${hit.median} 分钟` : '';
});
const evidence = computed(() =>
  data.value
    ? learningEvidence({
        problemKey: key,
        ...data.value,
        review: data.value.problem.review,
        records: evidenceState.state.value?.records ?? [],
      })
    : [],
);
const aiReviews = ref<AiReviewRecord[]>([]),
  aiConfigured = ref(false),
  aiBusy = ref(false),
  aiError = ref(''),
  aiExpanded = ref<string | null>(null),
  fetchingSubmission = ref(0),
  selectedSubmission = ref('');
const aiForm = ref({ code: '', language: 'cpp', verdict: '', focus: '', statement: '' });
const aiVerdictOptions = [
  'WRONG_ANSWER',
  'TIME_LIMIT_EXCEEDED',
  'MEMORY_LIMIT_EXCEEDED',
  'RUNTIME_ERROR',
  'COMPILATION_ERROR',
  'OK',
];
const dirty = computed(() => Boolean(data.value) && JSON.stringify(draft.value) !== snapshot.value);
const nextDate = computed({
  get: () => (draft.value.nextReview ? localDate(draft.value.nextReview) : ''),
  set: (v) => (draft.value.nextReview = v ? new Date(v + 'T09:00:00').toISOString() : null),
});
let inFlightSave: Promise<void> | null = null;
async function load() {
  try {
    data.value = await api('/problems/' + encodeURIComponent(key));
    draft.value = JSON.parse(JSON.stringify(data.value!.problem.review));
    attempt.value.result = draft.value.awaitingEvaluation ? 'independent' : 'hint';
    snapshot.value = JSON.stringify(draft.value);
    if (!aiForm.value.code && draft.value.code) {
      aiForm.value.code = draft.value.code;
      aiForm.value.language = draft.value.language;
    }
    void loadAiReviews();
    void api<{ bands: { band: number | null; median: number; samples: number }[] }>('/training/pace')
      .then((next) => {
        paceBands.value = next.bands;
      })
      .catch(() => {});
  } catch (e) {
    error.value = (e as Error).message;
  }
}
async function loadAiReviews() {
  try {
    const [list, config] = await Promise.all([
      api<AiReviewRecord[]>('/problems/' + encodeURIComponent(key) + '/ai-reviews'),
      api<{ configured: boolean }>('/ai/settings'),
    ]);
    aiReviews.value = list.slice().reverse();
    aiConfigured.value = config.configured;
  } catch {
    // AI 历史读取失败不阻塞复盘笔记
  }
}
async function fetchSubmissionCode(submissionId: number) {
  if (fetchingSubmission.value) return;
  fetchingSubmission.value = submissionId;
  error.value = '';
  aiError.value = '';
  try {
    const result = await api<{ code: string; language: string; submissionId: number }>(
      '/problems/' + encodeURIComponent(key) + '/fetch-submission-code',
      { submissionId },
    );
    aiForm.value.code = result.code;
    if (result.language) aiForm.value.language = result.language;
    const submission = data.value?.submissions.find((s) => s.id === submissionId);
    if (submission?.verdict) aiForm.value.verdict = submission.verdict;
    tab.value = 'assistant';
    tool.value = 'code';
    notify('已获取提交代码，可开始 AI 分析');
  } catch (e) {
    const message = (e as Error).message;
    if (tab.value === 'assistant') aiError.value = message;
    else error.value = message;
  } finally {
    fetchingSubmission.value = 0;
    selectedSubmission.value = '';
  }
}
async function copyCode(code: string) {
  try {
    await navigator.clipboard.writeText(code);
    notify('代码已复制');
  } catch {
    notify('复制失败，请手动选择代码复制');
  }
}
function fillCode(record: AiReviewRecord) {
  draft.value.code = record.suggestedCode;
  if (record.language) draft.value.language = record.language;
  tab.value = 'notes';
  notify('已填入代码留档，确认后请保存');
}
async function submitAiReview() {
  if (aiBusy.value) return;
  aiBusy.value = true;
  aiError.value = '';
  try {
    const record = await api<AiReviewRecord>('/problems/' + encodeURIComponent(key) + '/ai-reviews', {
      code: aiForm.value.code,
      language: aiForm.value.language,
      verdict: aiForm.value.verdict,
      focus: aiForm.value.focus,
      statement: aiForm.value.statement,
    });
    aiReviews.value = [record, ...aiReviews.value];
    aiExpanded.value = record.id;
    notify('AI 分析完成');
  } catch (e) {
    aiError.value = (e as Error).message;
  } finally {
    aiBusy.value = false;
  }
}
async function deleteAiReview(id: string) {
  try {
    await api(
      '/problems/' + encodeURIComponent(key) + '/ai-reviews/' + encodeURIComponent(id),
      undefined,
      'DELETE',
    );
    aiReviews.value = aiReviews.value.filter((r) => r.id !== id);
    notify('已删除该条 AI 复盘');
  } catch (e) {
    aiError.value = (e as Error).message;
  }
}
function fillNote(field: 'rootCause' | 'counterexample' | 'wrongIdea', content: string) {
  const current = draft.value[field].trim();
  draft.value[field] = current ? current + '\n\n---\n\n' + content.trim() : content.trim();
  tab.value = 'notes';
  notify(
    `已填入${{ rootCause: '根本原因', counterexample: '关键反例与边界', wrongIdea: '当时的思路' }[field]}，确认后请保存`,
  );
}
function fillReasons(points: string[]) {
  for (const p of points) if (!draft.value.reasons.includes(p)) draft.value.reasons.push(p);
  tab.value = 'notes';
  notify('已并入错因归类，确认后请保存');
}
async function save(action = 'save') {
  if (inFlightSave) return inFlightSave;
  inFlightSave = saveInner(action);
  try {
    await inFlightSave;
  } finally {
    inFlightSave = null;
  }
}
async function saveInner(action: string) {
  busy.value = true;
  error.value = '';
  try {
    const updated = await api<Review>(
      '/problems/' + encodeURIComponent(key) + '/review',
      { review: draft.value, action },
      'PUT',
    );
    draft.value = updated;
    snapshot.value = JSON.stringify(updated);
    await load();
    notify(action === 'restart' ? '已重新加入复习' : '复盘已保存');
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
async function toggleIgnore() {
  draft.value.ignored = !draft.value.ignored;
  await save();
}
async function submitAttempt(payload: { result: AttemptResult; minutes: number; note: string }) {
  busy.value = true;
  error.value = '';
  try {
    await api('/problems/' + encodeURIComponent(key) + '/attempts', payload);
    await load();
    attemptForm.value?.reset();
    attempt.value.result = draft.value.awaitingEvaluation ? 'independent' : 'hint';
    notify('评价已记录，复习安排已更新');
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
function unload(e: BeforeUnloadEvent) {
  if (dirty.value) {
    e.preventDefault();
    e.returnValue = '';
  }
}
onMounted(() => {
  void load().then(async () => {
    await nextTick();
    if (route.query.focus === 'evaluation') focusEvaluation();
  });
  window.addEventListener('beforeunload', unload);
});
watch(
  () => route.query.focus,
  async (focus) => {
    if (focus === 'evaluation') {
      await nextTick();
      focusEvaluation();
    }
  },
);
onUnmounted(() => window.removeEventListener('beforeunload', unload));
async function confirmLeave() {
  if (inFlightSave) await inFlightSave;
  return !dirty.value || (await confirmDialog('复盘内容尚未保存，确定离开吗？'));
}
onBeforeRouteLeave(confirmLeave);
onBeforeRouteUpdate((to) => {
  if (String(to.params.key) !== key) return confirmLeave();
});
</script>
<template>
  <RouterLink class="back-link" :to="problemReturnLocation(route.query.returnTo)"
    ><ArrowLeft :size="15" />返回错题库</RouterLink
  >
  <div v-if="error" class="alert error" role="alert">{{ error }}</div>
  <template v-if="data"
    ><div class="page-head detail-head">
      <div>
        <p class="subtle small detail-source">
          {{ data.problem.source === 'atcoder' ? 'AtCoder' : 'Codeforces' }} /
          {{
            data.problem.source === 'atcoder'
              ? data.problem.index
              : `${data.problem.contestId}${data.problem.index}`
          }}
        </p>
        <h1>{{ data.problem.name }}</h1>
        <RouterLink class="astra-context-link" :to="{ path: '/coach', query: { problemKey: key } }"
          >与星澪一起梳理这道题</RouterLink
        >
        <div class="detail-meta">
          <span class="rating"
            >{{ data.problem.rating ?? '暂无难度'
            }}{{ data.problem.source === 'atcoder' ? ' · AtCoder Problems 估计难度' : '' }}</span
          ><span v-for="t in data.problem.tags" :key="t" class="tag">{{ t }}</span
          ><span :class="['badge', draft.status]">{{ statusLabels[draft.status] }}</span
          ><span class="solve-label">{{ data.problem.solved ? '已 AC' : '尚未 AC' }}</span>
        </div>
      </div>
      <button
        v-if="draft.status !== 'mastered' && !draft.ignored"
        class="small-button"
        @click="focusEvaluation"
      >
        {{ draft.awaitingEvaluation ? '评价这次重做' : '记录重做' }}
      </button>
      <a class="button" :href="data.problem.url" target="_blank" rel="noreferrer"
        >查看原题<ExternalLink :size="15"
      /></a>
    </div>
    <div class="detail-layout">
      <section class="panel editor-panel">
        <div class="tabs">
          <button
            v-for="t in [
              { id: 'notes', label: '复盘笔记' },
              { id: 'submissions', label: '提交记录' },
              { id: 'attempts', label: '重做历史' },
              { id: 'assistant', label: '解题助手' },
              { id: 'evidence', label: '学习证据' },
            ]"
            :key="t.id"
            :class="{ active: tab === t.id }"
            @click="tab = t.id"
          >
            {{ t.label }}<small v-if="t.id === 'submissions'">{{ data.submissions.length }}</small
            ><small v-if="t.id === 'attempts'">{{ data.attempts.length }}</small>
          </button>
        </div>
        <div>
          <RouterLink class="small-button guided-entry" :to="{ path: '/coach', query: { problemKey: key } }"
            >引导复盘：到星澪伙伴开启 →</RouterLink
          >
          <EvidenceTimeline v-if="tab === 'evidence'" :events="evidence" />
          <p v-if="tab === 'evidence' && evidenceState.error.value" role="alert" class="alert">
            学习工具记录暂时无法读取：{{ evidenceState.error.value
            }}<button @click="evidenceState.load">重试</button>
          </p>
          <div v-if="tab === 'notes' && reviewTemplates.length" class="related-templates" aria-label="相关模板">
            <span class="small subtle">你的相关模板：</span>
            <RouterLink
              v-for="t in reviewTemplates"
              :key="t.id"
              class="text-link"
              :to="{ path: '/knowledge', query: { view: 'library', card: t.knowledgeIds[0] } }"
              >{{ t.title }}</RouterLink
            >
            <RouterLink class="text-link" :to="{ path: '/knowledge' }">模板库 →</RouterLink>
          </div>
          <ReviewEditor
            v-show="tab === 'notes'"
            v-model="draft"
            :dirty="dirty"
            :busy="busy"
            :atcoder="data.problem.source === 'atcoder'"
            @save="save()"
          />
          <div v-if="tab === 'submissions'" class="editor-body">
            <p class="subtle small">AC 表示通过评测；是否真正掌握，由你的独立重做记录决定。</p>
            <p class="small">
              获取源码受平台登录和跨域限制。获取失败时，可<button
                class="text-link"
                @click="
                  tab = 'assistant';
                  tool = 'code';
                "
              >
                粘贴代码继续分析</button
              >。
            </p>
            <div v-if="!data.submissions.length" class="quiet-empty">暂无提交记录，这是手动添加的题目。</div>
            <div v-for="s in data.submissions" :key="s.id" class="timeline-row">
              <span :class="['verdict', s.verdict === 'OK' ? 'ok' : '']">{{
                verdictLabel[s.verdict || ''] || s.verdict || '待判'
              }}</span>
              <div>
                <a
                  :href="
                    s.source === 'atcoder'
                      ? `https://atcoder.jp/contests/${s.contestKey}/submissions/${s.id}`
                      : `https://codeforces.com/${(s.contestId || 0) >= 100000 ? 'gym' : 'contest'}/${s.contestId}/submission/${s.id}`
                  "
                  target="_blank"
                  rel="noreferrer"
                  >#{{ s.id }} <ExternalLink :size="12" /></a
                ><small
                  >{{ s.programmingLanguage }} ·
                  {{
                    s.author.participantType === 'PRACTICE'
                      ? '练习'
                      : s.author.participantType === 'VIRTUAL'
                        ? '虚拟参赛'
                        : '正式 / 其他参赛'
                  }}</small
                >
              </div>
              <time>{{ unixTime(s.creationTimeSeconds) }}</time>
              <button
                class="small-button"
                :disabled="!!fetchingSubmission"
                @click="fetchSubmissionCode(s.id)"
              >
                {{ fetchingSubmission === s.id ? '获取中…' : '获取代码并分析' }}
              </button>
            </div>
          </div>
          <div v-show="tab === 'assistant'" class="editor-body">
            <nav class="content-switcher" aria-label="解题助手工具">
              <button
                v-for="item in [
                  { id: 'code', label: '代码分析' },
                  { id: 'hints', label: '分步提示' },
                  { id: 'stress', label: '反例对拍' },
                  { id: 'experience', label: '经验沉淀' },
                  { id: 'transfer', label: '迁移练习' },
                ]"
                :key="item.id"
                :class="{ active: tool === item.id }"
                @click="tool = item.id as typeof tool"
              >
                {{ item.label }}
              </button>
            </nav>
            <p class="subtle small">工具共用下方代码、语言和题目上下文；分析建议需确认后保存到笔记。</p>
            <p v-show="tool === 'code'" class="subtle small">
              粘贴一段代码，AI
              会分析错误原因、评价思路、生成反例并推荐知识点。结果仅供参考，请结合评测与自己的重做判断。
            </p>
            <div v-if="!aiConfigured" class="alert">
              尚未配置 AI 服务。请前往<RouterLink to="/settings?view=ai">设置与数据 → AI 助手</RouterLink
              >填写接口地址、密钥与模型。
            </div>
            <button
              v-if="!['code', 'stress'].includes(tool)"
              class="small-button"
              @click="showSharedCode = !showSharedCode"
            >
              {{ showSharedCode ? '收起共用代码' : '查看共用代码与语言' }}
            </button>
            <div v-show="['code', 'stress'].includes(tool) || showSharedCode" class="note-field">
              <label for="ai-code"><span>01</span>待分析代码</label>
              <div class="editor-toolbar">
                <select
                  v-if="data.submissions.length"
                  v-model="selectedSubmission"
                  aria-label="从提交记录获取代码"
                  :disabled="!!fetchingSubmission"
                  @change="selectedSubmission && fetchSubmissionCode(Number(selectedSubmission))"
                >
                  <option value="">从提交记录获取代码…</option>
                  <option v-for="s in data.submissions" :key="s.id" :value="String(s.id)">
                    #{{ s.id }} · {{ s.programmingLanguage }} ·
                    {{ verdictLabel[s.verdict || ''] || s.verdict || '待判' }}
                  </option></select
                ><select v-model="aiForm.language" aria-label="代码语言">
                  <option value="cpp">C++</option>
                  <option value="python">Python</option>
                  <option value="java">Java</option>
                  <option value="javascript">JavaScript</option>
                  <option value="rust">Rust</option>
                  <option value="go">Go</option></select
                ><select v-model="aiForm.verdict" aria-label="评测结果">
                  <option value="">评测结果（可选）</option>
                  <option v-for="v in aiVerdictOptions" :key="v" :value="v">
                    {{ verdictLabel[v] || v }}
                  </option>
                </select>
              </div>
              <textarea
                id="ai-code"
                v-model="aiForm.code"
                class="code-input"
                rows="10"
                spellcheck="false"
                placeholder="粘贴需要分析的代码（默认带入「代码留档」内容）"
              ></textarea>
            </div>
            <details class="ai-extra" :open="tool !== 'code'">
              <summary class="small">补充上下文（可选）：题目描述 · 希望 AI 重点关注的问题</summary>
              <textarea
                v-model="aiForm.statement"
                aria-label="题面与输入输出约束"
                rows="3"
                placeholder="粘贴题目描述，AI 的反例与复杂度判断会更准确"
              ></textarea>
              <textarea
                v-model="aiForm.focus"
                rows="2"
                placeholder="例如：我怀疑边界条件有问题 / 帮我看看复杂度"
              ></textarea>
            </details>
            <LearningProblem
              v-if="learningOpened"
              v-show="tool !== 'code'"
              :tool="tool"
              :problem-key="key"
              :code="aiForm.code"
              :language="aiForm.language"
              :statement="aiForm.statement"
              :ai-reviews="aiReviews"
              :latest-attempt-id="data.attempts[0]?.id"
            />
            <div v-show="tool === 'code'">
              <div class="editor-actions">
                <span class="small subtle">AI 每次分析都会留档在下方历史中</span
                ><button
                  class="primary"
                  :disabled="aiBusy || !aiForm.code.trim() || !aiConfigured"
                  @click="submitAiReview"
                >
                  <Sparkles :size="15" />{{ aiBusy ? 'AI 分析中…' : '开始 AI 分析' }}
                </button>
              </div>
              <div v-if="aiError" class="alert error" role="alert">{{ aiError }}</div>
              <div v-if="!aiReviews.length && !aiBusy" class="quiet-empty">
                还没有 AI 复盘记录。提交代码后，分析结果会保存在这里。
              </div>
              <article v-for="r in aiReviews" :key="r.id" class="attempt-entry ai-entry">
                <div class="ai-entry-head">
                  <button class="ai-entry-title" @click="aiExpanded = aiExpanded === r.id ? null : r.id">
                    <span class="badge reviewing">AI</span
                    ><span
                      >{{ r.model }} · {{ verdictLabel[r.verdict] || r.verdict || '未指定结果' }} ·
                      {{ fullDate(r.createdAt) }}</span
                    >
                  </button>
                  <button
                    class="icon-button"
                    aria-label="删除该条 AI 复盘"
                    :disabled="aiBusy"
                    @click="deleteAiReview(r.id)"
                  >
                    <Trash2 :size="15" />
                  </button>
                </div>
                <template v-if="aiExpanded === r.id">
                  <details class="ai-section">
                    <summary>
                      本次分析的代码快照 · {{ r.language }} · {{ r.code.split('\n').length }} 行
                    </summary>
                    <pre>{{ r.code }}</pre>
                  </details>
                  <section class="ai-section">
                    <div class="ai-section-head">
                      <h3>错误原因</h3>
                      <button class="small-button" @click="fillNote('rootCause', r.errorAnalysis)">
                        填入「根本原因」
                      </button>
                    </div>
                    <Markdown :text="r.errorAnalysis" />
                  </section>
                  <section class="ai-section">
                    <div class="ai-section-head">
                      <h3>思路评价</h3>
                      <button class="small-button" @click="fillNote('wrongIdea', r.approachEvaluation)">
                        追加到「当时的思路」
                      </button>
                    </div>
                    <Markdown :text="r.approachEvaluation" />
                  </section>
                  <section v-if="r.counterexamples.length" class="ai-section">
                    <div class="ai-section-head">
                      <h3>反例</h3>
                      <button
                        class="small-button"
                        @click="fillNote('counterexample', r.counterexamples.join('\n\n---\n\n'))"
                      >
                        填入「关键反例与边界」
                      </button>
                    </div>
                    <Markdown v-for="(c, i) in r.counterexamples" :key="i" :text="c" />
                  </section>
                  <section v-if="r.suggestedCode" class="ai-section">
                    <div class="ai-section-head">
                      <h3>代码建议</h3>
                      <div class="ai-section-actions">
                        <button class="small-button" @click="copyCode(r.suggestedCode)">复制代码</button>
                        <button class="small-button" @click="fillCode(r)">填入代码留档</button>
                      </div>
                    </div>
                    <Markdown :text="'```' + r.language + '\n' + r.suggestedCode + '\n```'" />
                  </section>
                  <section class="ai-section">
                    <div class="ai-section-head">
                      <h3>推荐知识点</h3>
                      <button
                        v-if="r.suggestedReasons.length"
                        class="small-button"
                        @click="fillReasons(r.suggestedReasons)"
                      >
                        并入「错因归类」
                      </button>
                    </div>
                    <div class="reason-picker ai-points">
                      <span v-for="p in r.knowledgePoints" :key="p" class="tag">{{ p }}</span>
                    </div>
                  </section>
                </template>
              </article>
            </div>
          </div>
          <div v-if="tab === 'attempts'" class="editor-body">
            <div v-if="!data.attempts.length" class="quiet-empty">
              重做后记录结果，这里会留下你的理解轨迹。
            </div>
            <article v-for="a in data.attempts" :key="a.id" class="attempt-entry">
              <div>
                <span :class="['badge', a.result === 'independent' ? 'mastered' : 'pending']">{{
                  resultLabels[a.result]
                }}</span
                ><span>{{ a.minutes }} 分钟 · {{ fullDate(a.createdAt) }}</span>
              </div>
              <Markdown :text="a.note" />
            </article>
          </div>
        </div>
      </section>
      <section class="detail-side">
        <ReviewProgress
          :review="draft"
          :busy="busy"
          :attempt-result="attempt.result"
          v-model:next-date="nextDate"
          @save="save"
        />
        <section
          ref="evaluationCard"
          v-if="draft.status !== 'mastered' && !draft.ignored"
          class="panel side-card"
        >
          <h2><Clock3 :size="18" />{{ draft.awaitingEvaluation ? '评价这次重做' : '重做与尝试' }}</h2>
          <p class="small subtle">
            {{
              draft.awaitingEvaluation
                ? 'AC 只确认通过；是否独立完成由你评价。'
                : '先打开原题重做。没有当天 AC 时，可以记录借助提示或仍未做出。'
            }}
          </p>
          <AttemptForm
            ref="attemptForm"
            v-model:result="attempt.result"
            :can-independent="!!draft.awaitingEvaluation"
            :default-result="draft.awaitingEvaluation ? 'independent' : 'hint'"
            :busy="busy"
            :blocked="dirty"
            :label="draft.awaitingEvaluation ? '保存评价' : '记录尝试'"
            :pace-hint="paceHint"
            @submit="submitAttempt"
          >
            <p v-if="dirty" class="small unsaved">请先保存笔记，再记录重做结果。</p>
          </AttemptForm>
        </section>
        <button class="quiet-button wide" :disabled="busy" @click="toggleIgnore">
          <EyeOff :size="16" />{{ draft.ignored ? '恢复此题' : '暂时忽略此题' }}
        </button>
      </section>
    </div></template
  >
  <div v-else-if="!error" class="empty-state">正在读取题目…</div>
</template>
