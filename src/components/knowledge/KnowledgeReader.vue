<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { difficultyTiers, type KnowledgeCard } from '../../../shared/knowledge';
import type { ExperienceCard, TemplateRecord } from '../../../shared/learning-domain';
import Markdown from '../Markdown.vue';
import {
  readKnowledgeReading,
  writeKnowledgeReading,
  rememberKnowledgeReading,
  toggleKnowledgeFavorite,
  type KnowledgeReading,
  type ReadingStorage,
} from '../../knowledge-reading';
const props = defineProps<{
  cards: KnowledgeCard[];
  all: KnowledgeCard[];
  experiences: (ExperienceCard & { sourceValid: boolean })[];
  templates: TemplateRecord[];
  owner: string;
  active: boolean;
}>();
const emit = defineEmits<{
  experience: [id: string];
  template: [id: string];
}>();
const route = useRoute();
const selected = computed(() => props.cards.find((c) => c.id === route.query.card) ?? props.cards[0]);
const reading = ref<KnowledgeReading>({ favorites: [], recent: [] });
const readingWarning = ref('');
const favoriteCards = computed(() =>
  reading.value.favorites.flatMap((id) => props.all.filter((card) => card.id === id)),
);
const recentCards = computed(() =>
  reading.value.recent.flatMap((id) => props.all.filter((card) => card.id === id)),
);
let lastRead = '';
function browserStorage(): ReadingStorage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}
function persistReading() {
  // ids 尚未加载时归一化会把收藏清空，此时禁止写回，防止启动竞态覆盖已存数据。
  if (!restored.value) return;
  readingWarning.value = writeKnowledgeReading(
    props.owner,
    reading.value,
    props.all.map((card) => card.id),
    browserStorage(),
  );
}
const readingSignature = () => JSON.stringify([props.owner, props.all.map((card) => card.id).join('|')]);
const restored = ref('');
function toggleFavorite() {
  if (!selected.value) return;
  reading.value = toggleKnowledgeFavorite(reading.value, selected.value.id);
  persistReading();
}
watch(
  [() => props.owner, () => props.all.map((card) => card.id).join('|')],
  () => {
    lastRead = '';
    const saved = readKnowledgeReading(
      props.owner,
      props.all.map((card) => card.id),
      browserStorage(),
    );
    reading.value = saved.value;
    readingWarning.value = saved.warning;
    restored.value = props.all.length ? readingSignature() : '';
  },
  { immediate: true },
);
watch(
  [() => props.owner, () => props.active, () => route.query.card, () => selected.value?.id],
  () => {
    const id = route.query.card;
    // A filtered list may display its first card automatically. Only an explicit
    // route selection counts as reading, and only while the reader is visible.
    if (!props.active || typeof id !== 'string' || selected.value?.id !== id) return;
    if (!restored.value || restored.value !== readingSignature()) return;
    const key = JSON.stringify([props.owner, id]);
    if (key === lastRead) return;
    lastRead = key;
    reading.value = rememberKnowledgeReading(reading.value, id);
    persistReading();
  },
  { immediate: true },
);
const successors = computed(() =>
  props.all.filter((c) => c.prerequisites.includes(selected.value?.id ?? '')),
);
const related = computed(() =>
  props.experiences.filter((c) => c.knowledgeIds.includes(selected.value?.id ?? '')),
);
const relatedTemplates = computed(() =>
  props.templates.filter((t) => t.knowledgeIds.includes(selected.value?.id ?? '')),
);
const tier = (level: number) =>
  difficultyTiers.find((t) => t.level === level) ?? difficultyTiers[0];
const cardLink = (id: string) => ({
  path: '/knowledge',
  query: { ...route.query, view: 'library', card: id, experience: undefined, template: undefined },
});
</script>
<template>
  <section class="panel knowledge-shelf" aria-label="我的知识书架">
    <div class="shelf-heading">
      <h2>我的知识书架</h2>
      <p class="small subtle">按当前账号保存在本浏览器，阅读记录不计入掌握度。</p>
    </div>
    <p v-if="readingWarning" role="status" class="alert reading-warning">{{ readingWarning }}</p>
    <div class="shelf-groups">
      <nav aria-label="收藏知识">
        <h3>
          收藏知识 <span>{{ favoriteCards.length }}</span>
        </h3>
        <div v-if="favoriteCards.length" class="shelf-links">
          <RouterLink v-for="card in favoriteCards" :key="card.id" :to="cardLink(card.id)">
            {{ card.title }}
          </RouterLink>
        </div>
        <p v-else class="small subtle">在正文中收藏常用知识，方便下次复习。</p>
      </nav>
      <nav aria-label="最近阅读">
        <h3>
          最近阅读 <span>{{ recentCards.length }} / 6</span>
        </h3>
        <div v-if="recentCards.length" class="shelf-links">
          <RouterLink v-for="card in recentCards" :key="card.id" :to="cardLink(card.id)">
            {{ card.title }}
          </RouterLink>
        </div>
        <p v-else class="small subtle">从目录打开知识点后，会在这里保留最近阅读。</p>
      </nav>
    </div>
  </section>
  <div v-if="cards.length" class="knowledge-reader">
    <nav class="panel knowledge-index" aria-label="知识目录">
      <div class="index-heading">
        
        <p>{{ cards.length }} 个知识点 <span>· 离线可读</span></p>
      </div>
      <RouterLink
        v-for="(card, index) in cards"
        :key="card.id"
        :to="cardLink(card.id)"
        :aria-current="selected?.id === card.id ? 'page' : undefined"
      >
        <span class="index-number">{{ String(index + 1).padStart(2, '0') }}</span>
        <span
          ><strong>{{ card.title }}</strong
          ><small>{{ card.category }}</small></span
        >
      </RouterLink>
    </nav>
    <article
      v-if="selected"
      class="panel learning-card knowledge-article"
      :id="selected.id"
      aria-label="知识正文"
    >
      <header class="reading-head">
        <p class="reading-meta">
          <span class="reading-category">{{ selected.category }}</span>
          <span class="difficulty-badge" :data-level="selected.difficulty"
            ><i class="diff-dot" aria-hidden="true"></i>{{ tier(selected.difficulty).name }}<small
              >· CF {{ tier(selected.difficulty).band }}</small
            ></span
          >
        </p>
        <h2>{{ selected.title }}</h2>
        <p class="reading-summary">{{ selected.summary }}</p>
        <div class="alias-list">
          <span v-for="alias in selected.aliases" :key="alias">{{ alias }}</span>
        </div>
      </header>
      <div class="reading-actions">
        <button
          class="small-button favorite-button"
          :aria-pressed="reading.favorites.includes(selected.id)"
          @click="toggleFavorite"
        >
          {{ reading.favorites.includes(selected.id) ? '取消收藏' : '收藏知识' }}
        </button>
        <RouterLink :to="{ path: '/battle', query: { skill: selected.id } }" class="button"
          >开始连战 →</RouterLink
        >
        <RouterLink :to="{ path: '/problems', query: { tag: selected.tags[0] } }" class="small-button"
          >查找相关练习 →</RouterLink
        >
        <RouterLink
          class="small-button"
          :to="{
            path: '/coach',
            query: { ask: '请结合我的复盘，解释' + selected.title + '的适用条件和常见错误。' },
          }"
        >
          围绕此知识提问
        </RouterLink>
        <button class="small-button" @click="emit('template', 'new')">提交我的模板</button>
      </div>
      <Markdown :text="selected.content" />
      <section class="knowledge-templates" aria-label="知识模板">
        <div class="templates-head">
          <h3>
            该知识点的模板
            <span class="small subtle" aria-hidden="true">{{ relatedTemplates.length }}</span>
          </h3>
          <p class="small subtle">沉淀你自己的模板与思路：确认后进入检索，星澪回答该知识点时会直接引用。</p>
        </div>
        <p v-if="!relatedTemplates.length" class="small subtle">
          还没有模板。点击「提交我的模板」，把这道知识点的模板代码与用法写进知识库——不用再跳转到其他 OJ。
        </p>
        <details v-for="t in relatedTemplates" :key="t.id" class="knowledge-template">
          <summary>
            <strong>{{ t.title }}</strong>
            <span v-if="t.language" class="tag">{{ t.language }}</span>
            <span class="badge" :class="t.confirmed ? 'mastered' : 'reviewing'">
              {{ t.confirmed ? '已入库' : t.reviewStatus === 'rejected' ? '审核未通过' : '草稿' }}
            </span>
            <button class="small-button" @click.prevent="emit('template', t.id)">编辑</button>
          </summary>
          <Markdown :text="t.content" />
        </details>
      </section>
      <section class="knowledge-connections" aria-label="关联学习">
        <div>
          <h3>先修知识</h3>
          <p v-if="!selected.prerequisites.length" class="small subtle">可从这里开始学习。</p>
          <div class="connection-links">
            <RouterLink v-for="id in selected.prerequisites" :key="id" :to="cardLink(id)"
              >{{ all.find((c) => c.id === id)?.title ?? id }} <span>↗</span></RouterLink
            >
          </div>
        </div>
        <div>
          <h3>后续知识</h3>
          <p v-if="!successors.length" class="small subtle">用不同题目验证，再回到学习路径选择下一步。</p>
          <div class="connection-links">
            <RouterLink v-for="card in successors" :key="card.id" :to="cardLink(card.id)"
              >{{ card.title }} <span>↗</span></RouterLink
            >
          </div>
        </div>
      </section>
      <section class="related-experiences">
        <h3>
          关联个人经验 <span class="small subtle" aria-hidden="true">{{ related.length }}</span>
        </h3>
        <p v-if="!related.length" class="small subtle">
          还没有关联经验。完成相关题目后，可在解题助手中沉淀经验卡。
        </p>
        <button
          v-for="card in related"
          :key="card.id"
          class="related-experience"
          @click="emit('experience', card.id)"
        >
          <span>{{ card.title }}</span
          ><small
            >{{ !card.sourceValid ? '来源已失效' : card.confirmed ? '已确认' : '草稿' }} · 查看与编辑 ↗</small
          >
        </button>
      </section>
      <footer class="reading-footer">
        <RouterLink :to="{ path: '/knowledge', query: { view: 'tree' } }" class="small-button"
          >在技能树中查看关联</RouterLink
        >
        <RouterLink to="/?view=plan" class="small-button">查看学习路径 →</RouterLink>
        <span class="small subtle">阅读与问答不计为独立完成证据</span>
      </footer>
    </article>
  </div>
  <p v-else class="quiet-empty">没有匹配的内置知识，试试别名或其他领域。</p>
</template>
<style scoped>
.knowledge-shelf {
  padding: 20px 24px;
}
.shelf-heading {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px 20px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--line);
}
.shelf-heading h2 {
  margin: 0;
  font-size: 17px;
}
.shelf-heading p {
  margin: 0;
}
.shelf-groups {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 24px;
  margin-top: 16px;
}
.shelf-groups h3 {
  margin: 0 0 12px;
  font-size: var(--text-base);
}
.shelf-groups h3 span {
  margin-left: 6px;
  color: var(--muted);
  font-weight: 400;
  font-variant-numeric: tabular-nums;
}
.shelf-groups p {
  margin: 0;
}
.shelf-links {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.shelf-links a {
  padding: 6px 10px;
  border: 1px solid var(--line);
  border-radius: 5px;
  text-decoration: none;
  font-size: 12px;
  color: var(--ink);
  overflow-wrap: anywhere;
}
.shelf-links a:hover {
  color: var(--highlight);
  background: var(--accent-soft);
}
.reading-warning {
  margin-bottom: 0;
}
.favorite-button[aria-pressed='true'] {
  color: var(--highlight);
  border-color: var(--highlight);
  background: var(--accent-soft);
}
.knowledge-reader {
  display: grid;
  grid-template-columns: 224px minmax(0, 1fr);
  gap: 20px;
  align-items: start;
}
.knowledge-index {
  padding: 12px;
  max-height: 720px;
  overflow: auto;
  position: sticky;
  top: 20px;
}
.index-heading {
  padding: 12px 12px 16px;
  border-bottom: 1px solid var(--line);
  margin-bottom: 8px;
}
.index-heading p {
  margin: 8px 0 0;
  font-weight: 650;
}
.index-heading p span {
  color: var(--muted);
  font-weight: 400;
  font-size: 12px;
}
.knowledge-index a {
  display: flex;
  gap: 12px;
  align-items: baseline;
  padding: 12px;
  border-radius: 6px;
  color: var(--ink);
  text-decoration: none;
  border-left: 2px solid transparent;
}
.knowledge-index a:hover {
  background: var(--wash);
}
.knowledge-index a[aria-current] {
  background: var(--accent-soft);
  border-left-color: var(--highlight);
  color: var(--highlight);
}
.index-number {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--muted);
}
.knowledge-index strong {
  display: block;
  font-size: 14px;
  font-weight: 600;
}
.knowledge-index small {
  display: block;
  margin-top: 4px;
  color: var(--muted);
  font-size: 11px;
}
.knowledge-article {
  min-width: 0;
  padding: 28px;
}
.reading-head h2 {
  margin: 10px 0;
  font-size: 28px;
  letter-spacing: -0.03em;
}
.reading-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.reading-category {
  color: var(--muted);
  font-size: var(--text-sm);
}
.difficulty-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0;
  padding: 3px 9px;
  border: 1px solid var(--line);
  border-radius: 999px;
  color: var(--diff, var(--muted));
  border-color: color-mix(in srgb, var(--diff, var(--muted)) 45%, var(--line));
  background: color-mix(in srgb, var(--diff, var(--muted)) 9%, transparent);
}
.difficulty-badge small {
  font-weight: 400;
  color: var(--muted);
}
.diff-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--diff, var(--muted));
  flex: none;
}
.knowledge-templates {
  border-top: 1px solid var(--line);
  margin-top: 28px;
  padding-top: 24px;
}
.templates-head {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  align-items: baseline;
  flex-wrap: wrap;
}
.templates-head h3 {
  font-size: 14px;
  margin: 0 0 8px;
}
.templates-head p {
  margin: 0;
}
.knowledge-template {
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 12px 16px;
  margin-top: 10px;
  background: color-mix(in srgb, var(--canvas) 55%, transparent);
}
.knowledge-template summary {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  cursor: pointer;
  list-style: none;
}
.knowledge-template summary::-webkit-details-marker {
  display: none;
}
.knowledge-template summary::before {
  content: '▸';
  color: var(--muted);
  transition: transform 200ms;
}
.knowledge-template[open] summary::before {
  transform: rotate(90deg);
}
.knowledge-template summary strong {
  font-size: 14px;
}
.knowledge-template summary .badge {
  font-size: 11px;
}
.reading-summary {
  color: var(--muted);
  font-size: 15px;
  line-height: 1.8;
  margin: 0 0 14px;
}
.alias-list {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.alias-list span {
  font-size: 11px;
  border: 1px solid var(--line);
  border-radius: 4px;
  padding: 3px 7px;
  color: var(--muted);
}
.reading-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 20px 0;
  margin-bottom: 8px;
  border-bottom: 1px solid var(--line);
}
.knowledge-article :deep(.markdown h3) {
  margin: 28px 0 12px;
  padding-left: 12px;
  border-left: 2px solid var(--highlight);
  font-size: 16px;
}
.knowledge-article :deep(.markdown) {
  font-size: 14px;
  line-height: 1.9;
}
.knowledge-connections {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 24px;
  border-top: 1px solid var(--line);
  padding-top: 24px;
  margin-top: 28px;
}
.knowledge-connections h3,
.related-experiences h3 {
  font-size: 14px;
  margin: 0 0 12px;
}
.connection-links {
  display: grid;
  gap: 6px;
}
.connection-links a {
  display: flex;
  justify-content: space-between;
  padding: 9px 12px;
  border: 1px solid var(--line);
  border-radius: 5px;
  text-decoration: none;
}
.related-experiences {
  border-top: 1px solid var(--line);
  margin-top: 24px;
  padding-top: 24px;
}
.related-experience {
  display: flex;
  width: 100%;
  text-align: left;
  justify-content: space-between;
  align-items: baseline;
  gap: 12px;
  border: 0;
  background: var(--wash);
  color: var(--ink);
  border-radius: 5px;
  padding: 12px;
  margin-top: 6px;
  cursor: pointer;
}
.related-experience small {
  color: var(--muted);
}
.reading-footer {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  align-items: center;
  border-top: 1px solid var(--line);
  margin-top: 24px;
  padding-top: 18px;
}
.reading-actions .small-button,
.reading-footer .small-button {
  font-size: 12px;
}
@media (max-width: 1000px) {
  .knowledge-reader {
    grid-template-columns: 190px minmax(0, 1fr);
  }
  .knowledge-article {
    padding: 20px;
  }
  .related-experience {
    align-items: flex-start;
    flex-direction: column;
    gap: 4px;
  }
}
@media (max-width: 700px) {
  .knowledge-shelf {
    padding: 18px;
  }
  .shelf-groups {
    grid-template-columns: 1fr;
    gap: 20px;
  }
  .knowledge-reader {
    grid-template-columns: 1fr;
  }
  .knowledge-index {
    position: static;
    max-height: 240px;
  }
  .knowledge-index a {
    padding: 10px 12px;
  }
  .knowledge-article {
    padding: 18px;
  }
  .reading-head h2 {
    font-size: 24px;
  }
  .knowledge-connections {
    grid-template-columns: 1fr;
    gap: 20px;
  }
}
</style>
