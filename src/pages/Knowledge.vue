<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, notify, settings } from '../api';
import { useLearningState } from '../learningState';
import { useSection } from '../sections';
import KnowledgeReader from '../components/knowledge/KnowledgeReader.vue';
import KnowledgeTree from '../components/knowledge/KnowledgeTree.vue';
import { categoryNames } from '../../shared/training';
import { matchesKnowledgeQuery, normalizeKnowledgeQuery } from '../../shared/knowledge';
import {
  experienceRevision,
  readExperienceDraft,
  writeExperienceDraft,
  removeExperienceDraft,
  templateRevision,
  readTemplateDraft,
  writeTemplateDraft,
  removeTemplateDraft,
  type ExperienceDraft,
  type TemplateDraft,
} from '../knowledge-drafts';
import type { ExperienceCard, TemplateRecord, Citation } from '../../shared/learning-domain';
const route = useRoute();
const router = useRouter();
const session = useLearningState();
const { state, busy, error, message, run } = session;
const section = useSection(['library', 'tree'] as const, 'library');
const query = ref(''),
  results = ref<Citation[]>([]);
const selected = ref<ExperienceCard>(),
  category = ref('all');
const cardStatus = ref('all');
const routeNotice = ref('');
const searchLoading = ref(false),
  searchError = ref(''),
  searchedQuery = ref('');
const drafts = ref(new Map<string, ExperienceDraft>());
const selectedBase = ref<ExperienceCard>();
const draftError = ref('');
const conflictReviewed = ref(false);
let changingEditor = false;
// 个人模板库（智能体知识库）：与经验卡同模式，多一个语言字段、无来源题。
const templateDrafts = ref(new Map<string, TemplateDraft>());
const selectedTemplate = ref<TemplateRecord>();
const selectedTemplateBase = ref<TemplateRecord | null>(null);
const templateDraftError = ref('');
const templateConflictReviewed = ref(false);
const templateStatus = ref('all');
const templatePreview = ref(false);
let changingTemplateEditor = false;
// 「我的沉淀」合并区块的子页签：经验卡与模板共用一个区块，深链会自动切到对应页签。
const mineTab = ref<'cards' | 'templates'>('cards');
const storage = () => window.localStorage;
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const records = computed(() => state.value?.records ?? []);
const cards = computed(() =>
  records.value.filter((r): r is ExperienceCard & { sourceValid: boolean } => r.kind === 'card'),
);
const templates = computed(() => state.value?.templates ?? []);
const confirmedCount = computed(() => cards.value.filter((c) => c.confirmed && c.sourceValid).length);
const allKnowledge = computed(() => state.value?.knowledge ?? []);
const pendingDrafts = computed(() => cards.value.filter((c) => drafts.value.has(c.id)));
const savedSelection = computed(() => cards.value.find((c) => c.id === selected.value?.id));
const editConflict = computed(
  () =>
    !!(
      selectedBase.value &&
      savedSelection.value &&
      experienceRevision(selectedBase.value) !== experienceRevision(savedSelection.value)
    ),
);
const hasLocalEdit = computed(() => !!selected.value && drafts.value.has(selected.value.id));
const linkedKnowledge = (item: { knowledgeIds: string[] }) =>
  allKnowledge.value.filter((k) => item.knowledgeIds.includes(k.id));
const pendingTemplateDrafts = computed(() => [...templateDrafts.value.values()]);
const savedTemplate = computed(() => templates.value.find((t) => t.id === selectedTemplate.value?.id));
const templateConflict = computed(
  () =>
    !!(
      selectedTemplateBase.value &&
      savedTemplate.value &&
      templateRevision(selectedTemplateBase.value) !== templateRevision(savedTemplate.value)
    ),
);
const templateIsNew = computed(() => selectedTemplate.value && !selectedTemplateBase.value);
const filteredTemplates = computed(() =>
  templates.value.filter((t) => {
    const knowledge = linkedKnowledge(t);
    return (
      (templateStatus.value === 'all' ||
        (templateStatus.value === 'confirmed' && t.confirmed) ||
        (templateStatus.value === 'draft' && !t.confirmed)) &&
      (category.value === 'all' || knowledge.some((k) => k.category === category.value)) &&
      matchesKnowledgeQuery(
        t.title + ' ' + t.content,
        query.value,
        knowledge.flatMap((k) => [k.title, k.category, ...k.aliases, ...k.tags]),
      )
    );
  }),
);
const filteredCards = computed(() =>
  cards.value.filter((c) => {
    const knowledge = linkedKnowledge(c);
    return (
      (cardStatus.value === 'all' ||
        (cardStatus.value === 'stale' && !c.sourceValid) ||
        (cardStatus.value === 'confirmed' && c.confirmed && c.sourceValid) ||
        (cardStatus.value === 'draft' && !c.confirmed)) &&
      (category.value === 'all' || knowledge.some((k) => k.category === category.value)) &&
      matchesKnowledgeQuery(
        c.title + ' ' + c.content,
        query.value,
        knowledge.flatMap((k) => [k.title, k.category, ...k.aliases, ...k.tags]),
      )
    );
  }),
);
const library = computed(() => {
  const matches = allKnowledge.value.filter(
    (k) =>
      (category.value === 'all' || k.category === category.value) &&
      matchesKnowledgeQuery(k.title + ' ' + k.content, query.value, [k.category, ...k.aliases, ...k.tags]),
  );
  // 身份字段（标题/别名/标签）命中的排在正文顺带提及之前：输入 "dp" 时
  // 目录与自动展示的正文应是「动态规划」，而不是正文含「树形 DP」的树与遍历。
  const identityRank = (k: (typeof allKnowledge.value)[number]) =>
    matchesKnowledgeQuery('', query.value, [k.title, k.category, ...k.aliases, ...k.tags]) ? 0 : 1;
  return matches.slice().sort((a, b) => identityRank(a) - identityRank(b));
});
const owner = () =>
  JSON.stringify([
    settings.value.activeHandle,
    settings.value.activeAtcoder ?? '',
    settings.value.xcpcPlayer?.key ?? '',
  ]);
let searchSerial = 0,
  alive = true;
onBeforeUnmount(() => {
  alive = false;
  searchSerial++;
});
function clearSearch() {
  searchSerial++;
  results.value = [];
  searchedQuery.value = '';
  searchError.value = '';
  searchLoading.value = false;
}
function clearFilters() {
  query.value = '';
  category.value = 'all';
  cardStatus.value = 'all';
  clearSearch();
}
function forgetDraft(id: string) {
  drafts.value.delete(id);
  draftError.value = removeExperienceDraft(storage, owner(), id);
}
function rememberEdit() {
  if (changingEditor || !selected.value || !selectedBase.value) return;
  const card = selected.value;
  if (experienceRevision(card) === experienceRevision(selectedBase.value)) {
    if (drafts.value.has(card.id)) forgetDraft(card.id);
    return;
  }
  const draft: ExperienceDraft = { version: 1, base: copy(selectedBase.value), card: copy(card) };
  drafts.value.set(card.id, draft);
  draftError.value = writeExperienceDraft(storage, owner(), draft);
}
function setEditor(card?: ExperienceCard, base?: ExperienceCard) {
  changingEditor = true;
  selectedBase.value = base ? copy(base) : undefined;
  selected.value = card ? copy(card) : undefined;
  conflictReviewed.value = false;
  changingEditor = false;
}
async function clearExperienceRoute(id: string) {
  if (route.path === '/knowledge' && route.query.experience === id) {
    const next = { ...route.query };
    delete next.experience;
    await router.replace({ path: '/knowledge', query: next });
  }
}
async function openExperience(id: string) {
  if (!alive) return;
  const card = cards.value.find((c) => c.id === id);
  if (!card) {
    setEditor();
    routeNotice.value = '经验卡不存在或已删除，请从个人经验卡列表重新选择。';
    section.value = 'library';
    return;
  }
  if (selected.value?.id !== id) {
    const draft = drafts.value.get(id);
    setEditor(draft?.card ?? card, draft?.base ?? card);
    // A previously checked box cannot confirm a changed or deleted source.
    if (!card.sourceValid && selected.value) selected.value.confirmed = false;
  }
  routeNotice.value = '';
  section.value = 'library';
  mineTab.value = 'cards';
  await nextTick();
  if (alive)
    document.getElementById('experience-editor')?.scrollIntoView({ block: 'center', behavior: 'instant' });
}
async function navigateExperience(id: string) {
  await router.push({ path: '/knowledge', query: { ...route.query, view: 'library', experience: id } });
  await openExperience(id);
}
const newTemplate = (): TemplateRecord => ({
  id: crypto.randomUUID(),
  kind: 'template',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  title: '',
  content: '',
  knowledgeIds: typeof route.query.card === 'string' && route.query.card ? [route.query.card] : [],
  confirmed: false,
  reviewStatus: 'none',
  reviewNote: '',
  reviewProblems: [],
  reviewSuggestions: [],
});
function forgetTemplateDraft(id: string) {
  templateDrafts.value.delete(id);
  templateDraftError.value = removeTemplateDraft(storage, owner(), id);
}
function rememberTemplateEdit() {
  if (changingTemplateEditor || !selectedTemplate.value) return;
  const t = selectedTemplate.value;
  // 半成品（无标题/内容）不落盘，避免草稿 schema 校验失败。
  if (!t.title.trim() || !t.content.trim()) return;
  const base = selectedTemplateBase.value;
  if (base && templateRevision(t) === templateRevision(base)) {
    if (templateDrafts.value.has(t.id)) forgetTemplateDraft(t.id);
    return;
  }
  const draft: TemplateDraft = { version: 1, base: base ? copy(base) : null, template: copy(t) };
  templateDrafts.value.set(t.id, draft);
  templateDraftError.value = writeTemplateDraft(storage, owner(), draft);
}
function setTemplateEditor(template?: TemplateRecord, base?: TemplateRecord | null) {
  changingTemplateEditor = true;
  selectedTemplateBase.value = base ? copy(base) : null;
  selectedTemplate.value = template ? copy(template) : undefined;
  templateConflictReviewed.value = false;
  changingTemplateEditor = false;
}
async function clearTemplateRoute(id: string) {
  if (route.path === '/knowledge' && route.query.template === id) {
    const next = { ...route.query };
    delete next.template;
    await router.replace({ path: '/knowledge', query: next });
  }
}
async function openTemplate(id: string) {
  if (!alive) return;
  if (id === 'new') {
    const fresh = newTemplate();
    setTemplateEditor(fresh, null);
  } else {
    const saved = templates.value.find((t) => t.id === id);
    if (!saved) {
      setTemplateEditor();
      routeNotice.value = '模板不存在或已删除，请从个人模板列表重新选择。';
      section.value = 'library';
      return;
    }
    if (selectedTemplate.value?.id !== id) {
      const draft = templateDrafts.value.get(id);
      setTemplateEditor(draft?.template ?? saved, draft?.base ?? saved);
    }
  }
  routeNotice.value = '';
  section.value = 'library';
  mineTab.value = 'templates';
  await nextTick();
  if (alive)
    document.getElementById('template-editor')?.scrollIntoView({ block: 'center', behavior: 'instant' });
}
async function navigateTemplate(id: string) {
  await router.push({ path: '/knowledge', query: { ...route.query, view: 'library', template: id } });
  await openTemplate(id);
}
async function saveTemplate() {
  if (
    !selectedTemplate.value ||
    !selectedTemplate.value.title.trim() ||
    !selectedTemplate.value.content.trim() ||
    (templateConflict.value && !templateConflictReviewed.value)
  )
    return;
  const base = selectedTemplateBase.value ? copy(selectedTemplateBase.value) : null;
  const scope = owner();
  const t = copy(selectedTemplate.value);
  // 新模板（base 为 null）不带本地预生成的 id，由服务端分配。
  const payload: unknown = base
    ? t
    : (({ id: _localId, ...rest }: TemplateRecord) => rest)(t);
  const result = await run('template', payload);
  if (result?.kind === 'template' && alive && scope === owner()) {
    // AI 审核驳回：编辑器保持打开，展示审核说明与修改建议，模板保留为草稿。
    if (result.reviewStatus === 'rejected') {
      const current = templateDrafts.value.get(t.id);
      if (current && templateRevision(current.template) === templateRevision(t)) forgetTemplateDraft(t.id);
      setTemplateEditor(result, result);
      clearSearch();
      notify('AI 审核未通过，模板已保留为草稿，请按建议修改后重新申请入库');
      return;
    }
    const current = templateDrafts.value.get(t.id);
    if (current && templateRevision(current.template) === templateRevision(t)) forgetTemplateDraft(t.id);
    else if (current?.base && base && templateRevision(current.base) === templateRevision(base)) {
      // 后续键入以刚保存完成的版本为基准 rebase。
      const next: TemplateDraft = { version: 1, base: copy(result), template: current.template };
      templateDrafts.value.set(t.id, next);
      templateDraftError.value = writeTemplateDraft(storage, scope, next);
    }
    if (selectedTemplate.value?.id === t.id) {
      if (templateRevision(selectedTemplate.value) === templateRevision(t)) {
        setTemplateEditor();
        await clearTemplateRoute(typeof route.query.template === 'string' ? route.query.template : t.id);
      } else {
        selectedTemplateBase.value = copy(result);
        rememberTemplateEdit();
      }
    }
    clearSearch();
    notify(result.confirmed ? 'AI 审核通过，模板已进入知识库' : '模板已保存');
  }
}
async function closeTemplateEdit(discard = false) {
  const id = selectedTemplate.value?.id;
  if (!id) return;
  if (discard) forgetTemplateDraft(id);
  setTemplateEditor();
  await clearTemplateRoute(id);
}
function useSavedTemplate() {
  const t = savedTemplate.value;
  if (!t) return;
  forgetTemplateDraft(t.id);
  setTemplateEditor(t, t);
}
async function deleteTemplate(t: TemplateRecord) {
  const scope = owner();
  const result = await run('delete', { id: t.id });
  if (result && alive && scope === owner()) {
    forgetTemplateDraft(t.id);
    clearSearch();
    if (selectedTemplate.value?.id === t.id) {
      setTemplateEditor();
      await clearTemplateRoute(t.id);
    }
    notify('模板已删除');
  }
}
async function load() {
  await session.load();
  if (!alive) return;
  const syncRoute = () => {
    if (error.value) return;
    if (typeof route.query.experience === 'string') void openExperience(route.query.experience);
    if (typeof route.query.template === 'string') void openTemplate(route.query.template);
    revealCard();
  };
  if (state.value) {
    syncRoute();
    return;
  }
  // /learning/state 可能被 owner 变化触发的并发刷新作废（learningState 的 serial
  // 竞态会丢弃较早请求的结果），此时不能立即按路由同步——否则会误报
  // 「经验卡不存在」或丢失 card 定位。等下一次状态就绪后再同步。
  const stop = watch(state, (value) => {
    if (!value) return;
    stop();
    syncRoute();
  });
}
function revealCard() {
  const id = route.query.card;
  if (typeof id !== 'string' || !allKnowledge.value.length) return;
  if (!allKnowledge.value.some((c) => c.id === id)) {
    routeNotice.value = '知识点不存在，已显示当前可用的知识目录。';
    return;
  }
  routeNotice.value = '';
  if (!library.value.some((c) => c.id === id)) {
    query.value = '';
    category.value = 'all';
  }
}
async function search() {
  const term = normalizeKnowledgeQuery(query.value);
  if (!term) {
    clearSearch();
    return;
  }
  const serial = ++searchSerial,
    scope = owner();
  searchLoading.value = true;
  searchError.value = '';
  results.value = [];
  searchedQuery.value = '';
  try {
    const next = await api<Citation[]>('/learning/search', { query: term });
    if (alive && serial === searchSerial && scope === owner()) {
      results.value = next;
      searchedQuery.value = term;
    }
  } catch (e) {
    if (alive && serial === searchSerial && scope === owner()) searchError.value = (e as Error).message;
  } finally {
    if (alive && serial === searchSerial) searchLoading.value = false;
  }
}
async function saveCard() {
  if (!selected.value || !selectedBase.value || (editConflict.value && !conflictReviewed.value)) return;
  const card = copy(selected.value),
    base = copy(selectedBase.value),
    scope = owner();
  const result = await run('card', card);
  if (result?.kind === 'card' && alive && scope === owner()) {
    const current = drafts.value.get(card.id);
    if (current && experienceRevision(current.card) === experienceRevision(card)) forgetDraft(card.id);
    else if (current && experienceRevision(current.base) === experienceRevision(base)) {
      // Rebase later keystrokes on the version that just finished saving.
      const next = { ...current, base: copy(result) };
      drafts.value.set(card.id, next);
      draftError.value = writeExperienceDraft(storage, scope, next);
    }
    if (selected.value?.id === card.id) {
      if (experienceRevision(selected.value) === experienceRevision(card)) {
        setEditor();
        await clearExperienceRoute(card.id);
      } else {
        selectedBase.value = copy(result);
        rememberEdit();
      }
    }
    clearSearch();
    notify('经验卡已保存');
  }
}
async function closeEdit(discard = false) {
  const id = selected.value?.id;
  if (!id) return;
  if (discard) forgetDraft(id);
  setEditor();
  await clearExperienceRoute(id);
}
function useSavedVersion() {
  const card = savedSelection.value;
  if (!card) return;
  forgetDraft(card.id);
  setEditor(card, card);
  if (!card.sourceValid && selected.value) selected.value.confirmed = false;
}
async function updateCard(action: 'draft' | 'delete', card: ExperienceCard) {
  const scope = owner();
  const result = await run(
    action,
    action === 'delete' ? { id: card.id } : { problemKey: card.problemKey, sourceId: card.sourceId },
  );
  if (result && alive && scope === owner()) {
    clearSearch();
    if (action === 'delete') {
      forgetDraft(card.id);
      if (selected.value?.id === card.id) setEditor();
      await clearExperienceRoute(card.id);
    }
  }
}
onMounted(() => {
  void load();
});
watch(query, clearSearch, { flush: 'sync' });
watch(selected, rememberEdit, { deep: true, flush: 'sync' });
watch(cards, (current) => {
  for (const card of current) {
    if (drafts.value.has(card.id)) continue;
    const result = readExperienceDraft(storage, owner(), card.id);
    if (result.error) draftError.value = result.error;
    if (result.draft) {
      // A response may have been committed before the browser was closed.
      if (experienceRevision(result.draft.card) === experienceRevision(card)) forgetDraft(card.id);
      else drafts.value.set(card.id, result.draft);
    }
  }
});
watch(
  () => (savedSelection.value ? experienceRevision(savedSelection.value) : ''),
  () => {
    conflictReviewed.value = false;
  },
);
watch(
  () => [savedSelection.value?.id, savedSelection.value?.sourceValid] as const,
  ([id, valid], [previousId, previousValid]) => {
    if (id === selected.value?.id && valid === false && (previousId !== id || previousValid !== false)) {
      selected.value!.confirmed = false;
    }
  },
);
watch(
  () => route.query.card,
  () => {
    if (route.query.card) {
      revealCard();
      section.value = 'library';
    }
  },
);
watch(
  () => route.query.experience,
  (id) => {
    if (typeof id === 'string' && state.value) void openExperience(id);
    else if (!id) setEditor();
  },
);
watch(
  () => route.query.template,
  (id) => {
    if (typeof id === 'string' && state.value) void openTemplate(id);
    else if (!id) setTemplateEditor();
  },
);
watch(selectedTemplate, rememberTemplateEdit, { deep: true, flush: 'sync' });
watch(templates, (current) => {
  for (const t of current) {
    if (templateDrafts.value.has(t.id)) continue;
    const result = readTemplateDraft(storage, owner(), t.id);
    if (result.error) templateDraftError.value = result.error;
    if (result.draft) {
      if (templateRevision(result.draft.template) === templateRevision(t)) forgetTemplateDraft(t.id);
      else templateDrafts.value.set(t.id, result.draft);
    }
  }
});
watch(
  () => (savedTemplate.value ? templateRevision(savedTemplate.value) : ''),
  () => {
    templateConflictReviewed.value = false;
  },
);
watch(owner, () => {
  clearSearch();
  setEditor();
  setTemplateEditor();
  drafts.value.clear();
  templateDrafts.value.clear();
  draftError.value = '';
  templateDraftError.value = '';
  state.value = undefined;
  routeNotice.value = '';
  void load();
});
</script>
<template>
  <div class="page-head">
    <div>
      <div class="eyebrow">LEARN / CONNECT / VERIFY</div>
      <h1>知识中心</h1>
      <RouterLink class="astra-context-link" to="/companion">与星澪讨论知识</RouterLink>
      <p class="subtle">从算法原理出发，连接自己的复盘，再用练习验证。</p>
    </div>
  </div>
  <div v-if="error" role="alert" class="alert error">
    {{ error }} <button @click="load()">重试</button>
  </div>
  <p v-if="session.loading.value" role="status">正在读取知识与经验…</p>
  <div v-if="message" role="status" class="alert">{{ message }}</div>
  <p v-if="routeNotice" role="status" class="alert">{{ routeNotice }}</p>
  <nav class="content-switcher learning-tabs" aria-label="知识中心内容">
    <button
      v-for="s in [
        { id: 'library', label: '知识与经验' },
        { id: 'tree', label: '技能树' },
      ]"
      :key="s.id"
      :class="{ active: section === s.id }"
      @click="section = s.id"
    >
      {{ s.label }}
    </button>
  </nav>
  <p v-if="state && !state.configured" class="alert knowledge-ai-note">
    未配置 AI。仍可浏览知识卡、搜索个人资料和查看历史；生成内容请先到<RouterLink to="/settings?view=ai"
      >设置与数据</RouterLink
    >配置接口。
  </p>
  <section v-show="section === 'library'" class="learning-stack">
    <div class="panel knowledge-discovery">
      <div class="knowledge-overview">
        <div>
          <span class="eyebrow">YOUR ALGORITHM LIBRARY</span>
          <h2>知识与经验库</h2>
        </div>
        <p>
          <strong>{{ allKnowledge.length }}</strong> 个知识点<span> / </span
          ><strong>{{ cards.length }}</strong> 张个人经验<span> / </span
          ><strong>{{ templates.length }}</strong> 个模板<span> / </span>{{ confirmedCount }} 张可用于问答
        </p>
      </div>
      <form class="learning-controls knowledge-search" @submit.prevent="search">
        <label
          >搜索知识与经验<input
            v-model="query"
            type="search"
            placeholder="知识名、别名或关键词，用空格组合" /></label
        ><button class="button" :disabled="searchLoading || !query.trim()">
          {{ searchLoading ? '正在检索…' : '检索资料' }}</button
        ><label
          >算法领域<select v-model="category">
            <option value="all">全部领域</option>
            <option v-for="c in categoryNames" :key="c">{{ c }}</option>
          </select></label
        >
        <button type="button" class="small-button" @click="clearFilters">清空筛选</button>
      </form>
      <p class="small subtle filter-summary" aria-live="polite">
        当前显示 {{ library.length }} 个知识点 ·
        {{ filteredCards.length }} 张经验卡。输入即筛选；“检索资料”还会查找原始复盘与有效经验。
      </p>
    </div>
    <p v-if="searchLoading" role="status" class="small subtle">正在检索内置知识、个人复盘与已确认经验…</p>
    <p v-if="searchError" role="alert" class="alert error">
      {{ searchError }} <button class="small-button" @click="search">重试检索</button>
    </p>
    <section v-if="searchedQuery" aria-label="检索结果" class="panel knowledge-results">
      <div class="section-head">
        <h2>“{{ searchedQuery }}”的资料</h2>
        <span class="small subtle">{{ results.length }} 条相关来源 · 全部领域</span>
      </div>
      <p v-if="!results.length" class="quiet-empty">没有找到相关资料，试试知识别名或减少关键词。</p>
      <div v-for="r in results" :key="r.id" class="knowledge-result">
        <RouterLink :to="r.url">{{ r.title }}</RouterLink>
        <p class="small subtle">
          来源：{{
            r.url.startsWith('/knowledge?card=')
              ? '内置知识'
              : r.url.includes('experience=')
                ? '个人经验'
                : r.url.includes('template=')
                  ? '个人模板'
                  : '原始复盘'
          }}
        </p>
        <p class="result-excerpt">{{ r.excerpt }}</p>
      </div>
    </section>
    <KnowledgeReader
      :cards="library"
      :all="allKnowledge"
      :experiences="cards"
      :templates="templates"
      :owner="owner()"
      :active="section === 'library'"
      @experience="navigateExperience"
      @template="navigateTemplate"
    />
    <section class="knowledge-mine learning-stack" aria-label="我的沉淀">
      <div class="experience-heading">
        <div>
          <span class="eyebrow">FROM YOUR PRACTICE</span>
          <h2>我的沉淀</h2>
          <p class="small subtle">
            经验卡来自题目复盘，模板是你自写的代码与思路；确认或审核通过后进入检索，星澪回答时直接引用。
          </p>
        </div>
        <div class="mine-controls">
          <div class="mine-tabs" role="tablist" aria-label="沉淀类型">
            <button :class="{ active: mineTab === 'cards' }" @click="mineTab = 'cards'">经验卡</button>
            <button :class="{ active: mineTab === 'templates' }" @click="mineTab = 'templates'">模板</button>
          </div>
          <button v-if="mineTab === 'templates'" class="small-button" @click="navigateTemplate('new')">
            提交新模板
          </button>
          <label v-if="mineTab === 'cards'"
            >经验状态<select v-model="cardStatus">
              <option value="all">全部</option>
              <option value="draft">草稿</option>
              <option value="confirmed">已确认且来源有效</option>
              <option value="stale">来源已失效</option>
            </select></label
          >
          <label v-else
            >模板状态<select v-model="templateStatus">
              <option value="all">全部</option>
              <option value="draft">草稿</option>
              <option value="confirmed">已入库</option>
            </select></label
          >
        </div>
      </div>
      <p v-if="draftError || templateDraftError" role="alert" class="alert">
        {{ draftError || templateDraftError }}
      </p>
      <template v-if="mineTab === 'cards'">
      <div class="knowledge-experiences">
      <section v-if="pendingDrafts.length" class="panel pending-edits" aria-label="待保存编辑">
        <h3>
          继续未完成的编辑 <span class="small subtle">{{ pendingDrafts.length }} 张</span>
        </h3>
        <p class="small subtle">本浏览器按账号暂存；尚未写入经验库，也不会用于问答。换设备前请保存经验卡。</p>
        <div class="button-row">
          <button
            v-for="card in pendingDrafts"
            :key="card.id"
            class="small-button"
            @click="navigateExperience(card.id)"
          >
            继续编辑：{{ drafts.get(card.id)?.card.title || card.title }}
          </button>
        </div>
      </section>
      <p v-if="cards.length && !filteredCards.length" class="quiet-empty">
        当前筛选没有经验卡，试试其他关键词、领域或状态。
      </p>
      <p v-if="!cards.length" class="subtle">
        从题目详情的“解题助手 → 经验沉淀”生成草稿，确认后才会用于算法问答和知识图谱。
      </p>
      <article v-for="c in filteredCards" :key="c.id" class="panel learning-card">
        <div class="section-head">
          <h3>{{ c.title }}</h3>
          <span class="tag">{{ !c.sourceValid ? '来源已失效' : c.confirmed ? '已确认' : '草稿' }}</span>
        </div>
        <p v-if="!c.sourceValid" class="alert">
          来源已修改或删除，此卡当前不参与检索；请核对后重新保存确认。
        </p>
        <Markdown :text="c.content" />
        <div class="experience-tags">
          <RouterLink
            v-for="k in linkedKnowledge(c)"
            :key="k.id"
            :to="{ path: '/knowledge', query: { view: 'library', card: k.id } }"
            >{{ k.title }}</RouterLink
          ><span v-if="!c.knowledgeIds.length" class="small subtle">尚未关联知识点</span>
        </div>
        <div class="button-row">
          <RouterLink :to="'/problems/' + encodeURIComponent(c.problemKey)">原始复盘</RouterLink
          ><button class="small-button" @click="navigateExperience(c.id)">编辑与确认</button
          ><button
            class="small-button"
            :disabled="busy || c.edited || drafts.has(c.id)"
            :title="
              c.edited || drafts.has(c.id)
                ? '已有手工编辑，请使用编辑与确认，避免覆盖内容。'
                : '根据原始复盘重新生成草稿'
            "
            @click="updateCard('draft', c)"
          >
            刷新草稿</button
          ><button class="small-button" :disabled="busy" @click="updateCard('delete', c)">删除经验卡</button>
        </div>
      </article>
      <form
        v-if="selected"
        id="experience-editor"
        class="panel learning-card learning-stack"
        @submit.prevent="saveCard"
      >
        <h2>编辑经验卡</h2>
        <p class="small subtle" role="status">
          {{
            hasLocalEdit
              ? draftError
                ? '编辑尚未成功暂存，请先保存经验卡。'
                : '编辑已暂存在本浏览器，刷新后可继续。'
              : '修改会按账号暂存在本浏览器；保存后才会更新经验库。'
          }}
        </p>
        <p v-if="savedSelection && !savedSelection.sourceValid" class="alert">
          来源已修改或删除，原确认已取消。请查看原始复盘、核对内容后重新勾选确认；来源已删除时无法保存。
        </p>
        <RouterLink :to="'/problems/' + encodeURIComponent(selected.problemKey)"
          >查看原始复盘并核对来源 →</RouterLink
        >
        <div v-if="editConflict" class="alert draft-conflict" role="alert">
          <p>这张卡的已保存版本发生变化。你的本地编辑已保留，请对照后再保存。</p>
          <details>
            <summary>查看当前已保存版本</summary>
            <h3>{{ savedSelection?.title }}</h3>
            <Markdown :text="savedSelection?.content ?? ''" />
          </details>
          <label><input v-model="conflictReviewed" type="checkbox" />我已对照当前版本，保存本地编辑</label>
          <button type="button" class="small-button" @click="useSavedVersion">使用当前已保存版本</button>
        </div>
        <label>标题<input v-model="selected.title" required maxlength="300" /></label
        ><label>经验内容<textarea v-model="selected.content" rows="8" maxlength="50000" /></label>
        <div class="learning-checks">
          <label v-for="k in state?.knowledge" :key="k.id"
            ><input type="checkbox" :value="k.id" v-model="selected.knowledgeIds" />{{ k.title }}</label
          >
        </div>
        <label
          ><input type="checkbox" v-model="selected.confirmed" />我已核对内容及关联知识点，允许用于检索</label
        >
        <div class="button-row">
          <button class="button" :disabled="busy || (editConflict && !conflictReviewed)">保存经验卡</button>
          <button type="button" class="small-button" @click="closeEdit()">保留草稿并关闭</button>
          <button type="button" class="small-button" @click="closeEdit(true)">取消编辑</button>
        </div>
        <p class="small subtle">“取消编辑”会丢弃此卡的本地修改，已保存的经验卡不受影响。</p>
      </form>
      </div>
      </template>
      <template v-else>
      <div class="knowledge-templates-panel">
      <p v-if="templateDraftError" role="alert" class="alert">{{ templateDraftError }}</p>
      <section v-if="pendingTemplateDrafts.length" class="panel pending-edits" aria-label="待保存模板">
        <h3>
          继续未完成的模板编辑 <span class="small subtle">{{ pendingTemplateDrafts.length }} 份</span>
        </h3>
        <p class="small subtle">本浏览器按账号暂存；尚未写入模板库，也不会用于问答。</p>
        <div class="button-row">
          <button
            v-for="d in pendingTemplateDrafts"
            :key="d.template.id"
            class="small-button"
            @click="openTemplate(d.template.id)"
          >
            继续编辑：{{ d.template.title || '未命名模板' }}
          </button>
        </div>
      </section>
      <p v-if="templates.length && !filteredTemplates.length" class="quiet-empty">
        当前筛选没有模板，试试其他关键词、领域或状态。
      </p>
      <p v-if="!templates.length" class="subtle">
        还没有模板。打开一个知识点，点「提交我的模板」，把你的代码与思路写进知识库。
      </p>
      <article v-for="t in filteredTemplates" :key="t.id" class="panel learning-card">
        <div class="section-head">
          <h3>{{ t.title || '未命名模板' }}</h3>
          <span :class="t.confirmed ? 'badge mastered' : 'tag'">
            {{ t.confirmed ? '已入库' : t.reviewStatus === 'rejected' ? '审核未通过' : '草稿' }}
          </span>
        </div>
        <p v-if="t.reviewStatus === 'rejected' && t.reviewNote" class="small subtle">
          审核意见：{{ t.reviewNote }}
        </p>
        <p v-if="t.language" class="small subtle">语言：{{ t.language }}</p>
        <Markdown :text="t.content" />
        <div class="experience-tags">
          <RouterLink
            v-for="k in linkedKnowledge(t)"
            :key="k.id"
            :to="{ path: '/knowledge', query: { view: 'library', card: k.id } }"
            >{{ k.title }}</RouterLink
          ><span v-if="!t.knowledgeIds.length" class="small subtle">尚未关联知识点</span>
        </div>
        <div class="button-row">
          <RouterLink
            v-if="t.knowledgeIds.length"
            class="small-button"
            :to="{ path: '/battle', query: { skill: t.knowledgeIds[0] } }"
            >开连战</RouterLink
          ><RouterLink
            v-if="t.knowledgeIds.length"
            class="small-button"
            :to="{
              path: '/companion',
              query: {
                skill: t.knowledgeIds[0],
                ask: '请结合我的模板「' + t.title + '」讲解它的适用条件、易错点和进阶变体。',
              },
            }"
            >问星澪</RouterLink
          ><button class="small-button" @click="openTemplate(t.id)">编辑与确认</button>
          <button class="small-button" :disabled="busy" @click="deleteTemplate(t)">删除模板</button>
        </div>
      </article>
      <form
        v-if="selectedTemplate"
        id="template-editor"
        class="panel learning-card learning-stack"
        @submit.prevent="saveTemplate"
      >
        <h2>{{ templateIsNew ? '提交我的模板' : '编辑模板' }}</h2>
        <p class="small subtle" role="status">
          {{
            templateDrafts.has(selectedTemplate.id)
              ? templateDraftError
                ? '编辑尚未成功暂存，请先保存模板。'
                : '编辑已暂存在本浏览器，刷新后可继续。'
              : '修改会按账号暂存在本浏览器。勾选「申请入库」保存时，AI 会先审核模板，通过后才进入知识库。'
          }}
        </p>
        <div
          v-if="selectedTemplate.reviewStatus === 'rejected'"
          class="alert draft-conflict template-review" role="alert"
        >
          <p><strong>上次提交未通过 AI 审核</strong></p>
          <p v-if="selectedTemplate.reviewNote">{{ selectedTemplate.reviewNote }}</p>
          <ul v-if="selectedTemplate.reviewProblems.length">
            <li v-for="p in selectedTemplate.reviewProblems" :key="p">{{ p }}</li>
          </ul>
          <ul v-if="selectedTemplate.reviewSuggestions.length">
            <li v-for="s in selectedTemplate.reviewSuggestions" :key="s">{{ s }}</li>
          </ul>
          <RouterLink
            v-if="selectedTemplate.knowledgeIds.length"
            class="small-button"
            :to="{
              path: '/companion',
              query: {
                skill: selectedTemplate.knowledgeIds[0],
                ask:
                  '我的模板「' +
                  selectedTemplate.title +
                  '」未通过 AI 审核：' +
                  (selectedTemplate.reviewNote || '请查看审核意见') +
                  '。请结合审核意见与该知识点的标准写法，告诉我具体怎么改。',
              },
            }"
            >问星澪如何修改 →</RouterLink
          >
        </div>
        <div v-else-if="selectedTemplate.reviewStatus === 'approved'" class="alert template-review" role="status">
          已通过 AI 审核{{ selectedTemplate.reviewNote ? '：' + selectedTemplate.reviewNote : '' }}
        </div>
        <div v-if="templateConflict" class="alert draft-conflict" role="alert">
          <p>这份模板的已保存版本发生变化。你的本地编辑已保留，请对照后再保存。</p>
          <details>
            <summary>查看当前已保存版本</summary>
            <h3>{{ savedTemplate?.title }}</h3>
            <Markdown :text="savedTemplate?.content ?? ''" />
          </details>
          <label><input v-model="templateConflictReviewed" type="checkbox" />我已对照当前版本，保存本地编辑</label>
          <button type="button" class="small-button" @click="useSavedTemplate">使用当前已保存版本</button>
        </div>
        <label>标题<input v-model="selectedTemplate.title" required maxlength="300" /></label
        ><label
          >语言（可选）<input
            v-model="selectedTemplate.language"
            maxlength="20"
            placeholder="cpp / python / java…" /></label
        ><label
          >模板内容（Markdown，代码用 ``` 围栏）<textarea
            v-model="selectedTemplate.content"
            rows="10"
            maxlength="50000"
            required /></label
        >
        <button
          v-if="selectedTemplate.content"
          type="button"
          class="small-button"
          @click="templatePreview = !templatePreview"
        >
          {{ templatePreview ? '关闭预览' : '预览渲染' }}
        </button>
        <div v-if="templatePreview && selectedTemplate.content" class="template-preview">
          <Markdown :text="selectedTemplate.content" />
        </div>
        <div class="learning-checks">
          <label v-for="k in state?.knowledge" :key="k.id"
            ><input type="checkbox" :value="k.id" v-model="selectedTemplate.knowledgeIds" />{{ k.title }}</label
          >
        </div>
        <label
          ><input type="checkbox" v-model="selectedTemplate.confirmed" />申请入库：AI 审核通过后用于检索与智能体问答</label
        >
        <div class="button-row">
          <button
            class="button"
            :disabled="
              busy ||
              !selectedTemplate.title.trim() ||
              !selectedTemplate.content.trim() ||
              (templateConflict && !templateConflictReviewed)
            "
          >
            保存模板</button
          ><button type="button" class="small-button" @click="closeTemplateEdit()">保留草稿并关闭</button
          ><button type="button" class="small-button" @click="closeTemplateEdit(true)">取消编辑</button>
        </div>
        <p class="small subtle">
          审核通过的模板会进入「检索资料」与星澪的知识检索工具；在技能树里问对应知识点时，回答前还会直接带上你的模板摘录。被驳回的模板保留为草稿，可修改后重新申请。
        </p>
      </form>
      </div>
      </template>
    </section>
  </section>
  <KnowledgeTree v-if="section === 'tree'" :templates="templates" />
</template>

<style scoped>
.knowledge-ai-note {
  display: block;
  line-height: 1.8;
}
.knowledge-discovery,
.knowledge-results {
  padding: 24px;
}
.knowledge-overview,
.experience-heading {
  display: flex;
  justify-content: space-between;
  gap: 20px;
  align-items: center;
  margin-bottom: 20px;
}
.knowledge-overview h2,
.experience-heading h2 {
  margin: 6px 0 0;
  font-size: 20px;
}
.knowledge-overview p {
  color: var(--muted);
  font-size: 12px;
  line-height: 1.8;
}
.knowledge-overview strong {
  color: var(--ink);
  font-size: 18px;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}
.knowledge-overview p span {
  color: var(--line);
  margin: 0 8px;
}
.knowledge-search > label:first-child {
  flex: 3;
}
.knowledge-search > label {
  min-width: min(180px, 100%);
  margin: 0;
}
.knowledge-search > button,
.knowledge-mine .button-row button,
.mine-tabs button {
  font-size: 12px;
}
.mine-controls {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.mine-tabs {
  display: inline-flex;
  border: 1px solid var(--line);
  border-radius: 8px;
  overflow: hidden;
}
.mine-tabs button {
  border: 0;
  background: none;
  color: var(--muted);
  padding: 7px 16px;
  cursor: pointer;
  font: inherit;
}
.mine-tabs button + button {
  border-left: 1px solid var(--line);
}
.mine-tabs button.active {
  background: var(--accent-soft);
  color: var(--highlight);
  font-weight: 600;
}
.filter-summary {
  margin: 14px 0 0;
  line-height: 1.7;
}
.knowledge-results h2 {
  font-size: 17px;
  margin: 0;
}
.knowledge-result {
  padding: 16px 0;
  border-top: 1px solid var(--line);
}
.knowledge-result:last-child {
  padding-bottom: 0;
}
.knowledge-result > a {
  font-weight: 600;
}
.result-excerpt {
  font-size: 13px;
  color: var(--muted);
  line-height: 1.8;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 7.2em;
  overflow: auto;
}
.knowledge-mine {
  padding-top: 16px;
}
.pending-edits {
  padding: 20px;
}
.pending-edits h3 {
  margin: 0;
  font-size: 15px;
}
.pending-edits .button-row {
  flex-wrap: wrap;
}
.pending-edits button {
  overflow-wrap: anywhere;
  text-align: left;
}
.draft-conflict {
  display: grid;
  gap: 12px;
}
.template-review ul {
  margin: 0;
  padding-left: 18px;
  display: grid;
  gap: 4px;
}
.draft-conflict p {
  margin: 0;
}
.draft-conflict label {
  margin: 0;
}
.draft-conflict details {
  min-width: 0;
  overflow-wrap: anywhere;
}
.experience-heading {
  margin-bottom: 0;
}
.experience-heading p {
  margin-bottom: 0;
}
.experience-heading label {
  display: grid;
  gap: 6px;
  font-size: 12px;
  min-width: 180px;
}
.experience-tags {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 12px;
}
.experience-tags a {
  font-size: 12px;
  padding: 4px 8px;
  background: var(--accent-soft);
  border-radius: 4px;
  text-decoration: none;
}
.knowledge-templates-panel .button-row {
  align-items: center;
  flex-wrap: wrap;
}
.template-preview {
  border: 1px dashed var(--line);
  border-radius: 8px;
  padding: 14px 18px;
  overflow-wrap: anywhere;
}
.knowledge-answer-layout {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(220px, 1fr);
  gap: 24px;
}
.knowledge-answer-layout aside {
  border-left: 1px solid var(--line);
  padding-left: 20px;
  overflow-wrap: anywhere;
}
@media (max-width: 768px) {
  .knowledge-discovery,
  .knowledge-results {
    padding: 18px;
  }
  .knowledge-overview,
  .experience-heading {
    align-items: flex-start;
    flex-direction: column;
    gap: 12px;
  }
  .knowledge-overview p {
    margin: 0;
  }
  .knowledge-search {
    gap: 12px;
  }
  .knowledge-search > label:first-child {
    flex-basis: 100%;
  }
  .knowledge-search > label {
    min-width: 100%;
  }
  .knowledge-answer-layout {
    grid-template-columns: 1fr;
  }
  .knowledge-answer-layout aside {
    border-left: 0;
    border-top: 1px solid var(--line);
    padding: 16px 0 0;
  }
}
</style>
