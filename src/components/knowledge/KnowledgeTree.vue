<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { Swords, Target, Lock, Sparkles, BookOpen } from 'lucide-vue-next';
import { api } from '../../api';
import { difficultyTiers, knowledgeCards, type KnowledgeCard } from '../../../shared/knowledge';
import { buildLearningPath, type PathNode } from '../../../shared/learning-path';
import type { KnowledgeState } from '../../../shared/knowledge-tracing';
import type { TemplateRecord } from '../../../shared/learning-domain';

const props = defineProps<{ templates: TemplateRecord[] }>();
const tier = (level: number) => difficultyTiers.find((t) => t.level === level) ?? difficultyTiers[0];
const templatesOf = (cardId: string) =>
  props.templates.filter((t) => t.confirmed && t.knowledgeIds.includes(cardId));

// 技能树（知识点节点式 DAG）：每个知识点单独成卡，真实先修连线，
// 节点卡上直接列出前置知识点（先序）与后续深入（后序），点击展开掌握详情与例题。
// 通关口径与训练侧一致：同一知识点独立做对 3 道不同题目。

interface CardNode {
  card: KnowledgeCard;
  node: PathNode;
  progress: number; // 0..1 = min(1, 独立题数/3)
  locked: boolean; // 任一先修未通关
  lockedBy: { id: string; title: string }[];
  insufficient: boolean;
  probability: number | null;
  samples: number;
}
interface LevelRow {
  level: number;
  cards: CardNode[];
}

const LEVEL_LABELS = [
  '遍历与模拟',
  '基础工具',
  '贪心与双指针',
  '搜索与数据结构',
  '树与图遍历',
  '动态规划与图路径',
  'DP 与图论进阶',
];

const states = ref<Map<string, KnowledgeState>>(new Map());
const targets = ref<Set<string>>(new Set());
const pathNodes = ref<Map<string, PathNode>>(new Map());
const recommended = ref<string | null>(null);
const loading = ref(true);
const error = ref('');
const expandedId = ref<string | null>(null);
const savingTarget = ref('');
const highlightId = ref<string | null>(null);
const flowEl = ref<HTMLElement | null>(null);
const nodeEls = new Map<string, HTMLElement>();
const edges = ref<{ from: string; to: string; x1: number; y1: number; x2: number; y2: number; locked: boolean }[]>([]);

const levels = computed(() => {
  const byId = new Map(knowledgeCards.map((c) => [c.id, c]));
  const levelOf = new Map<string, number>();
  const resolve = (id: string, seen: Set<string>): number => {
    const cached = levelOf.get(id);
    if (cached !== undefined) return cached;
    if (seen.has(id)) return 0;
    seen.add(id);
    const card = byId.get(id);
    const prereqs = (card?.prerequisites ?? []).filter((p) => byId.has(p));
    const level = prereqs.length ? Math.max(...prereqs.map((p) => resolve(p, seen))) + 1 : 0;
    levelOf.set(id, level);
    return level;
  };
  for (const card of knowledgeCards) resolve(card.id, new Set());
  return levelOf;
});

const makeNode = (card: KnowledgeCard): CardNode => {
  const state = states.value.get(card.id);
  const pathNode =
    pathNodes.value.get(card.id) ??
    ({
      id: card.id,
      title: card.title,
      prerequisites: card.prerequisites,
      successors: [],
      target: false,
      verified: false,
      ready: card.prerequisites.length === 0,
      priority: 0,
      estimatedMinutes: 105,
      reason: '',
    } satisfies PathNode);
  const lockedBy = card.prerequisites
    .filter((pre) => !verifiedOf(pre))
    .filter((pre) => knowledgeCards.some((k) => k.id === pre))
    .map((pre) => ({ id: pre, title: knowledgeCards.find((k) => k.id === pre)?.title ?? pre }));
  return {
    card,
    node: pathNode,
    progress: Math.min(1, (state?.independentProblems ?? 0) / 3),
    locked: lockedBy.length > 0,
    lockedBy,
    insufficient: state ? state.insufficient : true,
    probability: state?.probability ?? null,
    samples: state?.samples ?? 0,
  };
};

const rows = computed<LevelRow[]>(() => {
  const grouped = new Map<number, CardNode[]>();
  for (const card of knowledgeCards) {
    const level = levels.value.get(card.id) ?? 0;
    grouped.set(level, [...(grouped.get(level) ?? []), makeNode(card)]);
  }
  const maxLevel = Math.max(-1, ...grouped.keys());
  return Array.from({ length: maxLevel + 1 }, (_, level) => ({
    level,
    cards: (grouped.get(level) ?? []).sort((a, b) => a.card.title.localeCompare(b.card.title)),
  }));
});

const overall = computed(() => {
  const total = knowledgeCards.length;
  const verified = [...pathNodes.value.values()].filter((n) => n.verified).length;
  return { verified, total, percent: total ? Math.round((verified / total) * 100) : 0, targets: targets.value.size };
});

const verifiedOf = (id: string) => {
  const state = states.value.get(id);
  return (state?.independentProblems ?? 0) >= 3;
};

function scrollToNode(id: string) {
  expandedId.value = null;
  void nextTick(() => {
    const el = nodeEls.get(id);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    highlightId.value = id;
    setTimeout(() => {
      if (highlightId.value === id) highlightId.value = null;
    }, 2000);
  });
}

let observer: ResizeObserver | undefined;
function redraw() {
  const flow = flowEl.value;
  if (!flow || window.innerWidth < 900) {
    edges.value = [];
    return;
  }
  const flowRect = flow.getBoundingClientRect();
  const drawn: typeof edges.value = [];
  for (const card of knowledgeCards)
    for (const pre of card.prerequisites) {
      const from = nodeEls.get(pre);
      const to = nodeEls.get(card.id);
      if (!from || !to) continue;
      const fr = from.getBoundingClientRect();
      const tr = to.getBoundingClientRect();
      const locked = !(verifiedOf(pre) && card.prerequisites.every(verifiedOf));
      drawn.push({
        from: pre,
        to: card.id,
        x1: fr.left - flowRect.left + fr.width / 2,
        y1: fr.top - flowRect.top + fr.height,
        x2: tr.left - flowRect.left + tr.width / 2,
        y2: tr.top - flowRect.top,
        locked,
      });
    }
  edges.value = drawn;
}
onMounted(async () => {
  await load();
  observer = new ResizeObserver(() => redraw());
  if (flowEl.value) observer.observe(flowEl.value);
  window.addEventListener('resize', redraw);
});
onBeforeUnmount(() => {
  observer?.disconnect();
  window.removeEventListener('resize', redraw);
});
async function load() {
  loading.value = true;
  error.value = '';
  try {
    const state = await api<{
      tracing: { states: KnowledgeState[] };
      options: { targets: string[] };
    }>('/planning/state');
    states.value = new Map(state.tracing.states.map((s) => [s.skillId, s]));
    targets.value = new Set(state.options.targets);
    const path = buildLearningPath(
      knowledgeCards,
      knowledgeCards.map((c) => c.id),
      state.tracing.states,
    );
    pathNodes.value = new Map(path.nodes.map((n) => [n.id, n]));
    recommended.value = path.next;
    await nextTick(() => redraw());
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}
const percent = (value: number) => `${Math.round(value * 100)}%`;
const isTarget = (id: string) => targets.value.has(id);
async function setTarget(id: string) {
  if (savingTarget.value) return;
  savingTarget.value = id;
  try {
    const current = await api<{ options: { budget: number | null; targets: string[]; newCount: number } }>(
      '/planning/state',
    );
    const next = new Set(current.options.targets);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    await api(
      '/planning/state',
      { budget: current.options.budget, targets: [...next], newCount: current.options.newCount },
      'PUT',
    );
    targets.value = next;
    error.value = '';
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    savingTarget.value = '';
  }
}
function toggleNode(id: string) {
  expandedId.value = expandedId.value === id ? null : id;
}
defineExpose({ redraw });
</script>
<template>
  <div class="skill-tree" aria-label="算法技能树">
    <div class="skill-tree-head panel">
      <div>
        <span class="eyebrow">SKILL TREE</span>
        <h2>算法技能树</h2>
        <p class="small subtle">
          通关 = 同一知识点独立做对 3 道不同题目。每个知识点标明前置与后续，沿依赖链逐层推进。
        </p>
      </div>
      <div class="skill-tree-stats">
        <div class="skill-stat">
          <strong>{{ overall.percent }}%</strong
          ><span>总通关率</span>
        </div>
        <div class="skill-stat">
          <strong>{{ overall.verified }}/{{ overall.total }}</strong
          ><span>已通关</span>
        </div>
        <div class="skill-stat">
          <strong>{{ overall.targets }}</strong
          ><span>学习目标</span>
        </div>
        <RouterLink class="small-button" to="/?view=plan">学习路径 →</RouterLink>
      </div>
      <div class="skill-legend" aria-label="难度图例">
        <span v-for="t in difficultyTiers" :key="t.level" :data-level="t.level"
          ><i class="diff-dot" aria-hidden="true"></i>{{ t.name }}<small>{{ t.band }}</small></span
        >
      </div>
    </div>
    <p v-if="loading" role="status" class="quiet-empty">正在读取掌握度证据…</p>
    <p v-else-if="error && !pathNodes.size" role="alert" class="alert error">
      {{ error }} <button @click="load">重试</button>
    </p>
    <p v-else-if="error" class="small subtle" role="status">掌握度读取失败（{{ error }}），展示纯结构。</p>
    <template v-else>
      <p class="small subtle skill-tree-intro">
        每个知识点标明前置与后续。先通关前置（独立做对 3 题）再解锁后续；灰色虚线指向尚未通关的前置。<template
          v-if="recommended"
          >当前推荐：<strong>{{ pathNodes.get(recommended)?.title }}</strong
          >。</template
        >
      </p>
      <div ref="flowEl" class="skill-tree-flow" :class="{ 'skill-tree-flat': !edges.length }">
        <svg class="skill-tree-lines" aria-hidden="true">
          <path
            v-for="(edge, i) in edges"
            :key="i"
            :d="`M ${edge.x1} ${edge.y1} C ${edge.x1} ${(edge.y1 + edge.y2) / 2}, ${edge.x2} ${(edge.y1 + edge.y2) / 2}, ${edge.x2} ${edge.y2}`"
            :class="{ locked: edge.locked }"
            fill="none"
          />
        </svg>
        <div v-for="row in rows" :key="row.level" class="skill-level-row">
          <div class="skill-level-label">
            <span class="eyebrow">LEVEL {{ row.level }}</span>
            <span class="skill-level-name">{{ LEVEL_LABELS[row.level] ?? '进阶专题' }}</span>
          </div>
          <div class="skill-level-cards">
            <article
              v-for="node in row.cards"
              :key="node.card.id"
              :ref="(el) => nodeEls.set(node.card.id, el as HTMLElement)"
              :class="[
                'skill-node-card',
                {
                  verified: node.node.verified,
                  locked: node.locked && !node.node.verified,
                  recommended: recommended === node.card.id,
                  expanded: expandedId === node.card.id,
                  highlighted: highlightId === node.card.id,
                },
              ]"
            >
              <button
                class="skill-node-main"
                :aria-expanded="expandedId === node.card.id"
                @click="toggleNode(node.card.id)"
              >
                <strong>{{ node.card.title }}</strong>
                <span class="skill-node-badges">
                  <span class="skill-node-diff" :data-level="node.card.difficulty"
                    ><i class="diff-dot" aria-hidden="true"></i>{{ tier(node.card.difficulty).name }}</span
                  >
                  <Lock v-if="node.locked && !node.node.verified" :size="12" class="skill-lock-icon" />
                  <span v-if="node.node.verified" class="badge mastered">已通关</span>
                  <span v-else-if="node.insufficient" class="badge reviewing">证据不足</span>
                  <span v-else class="badge pending">学习中 {{ percent(node.progress) }}</span>
                  <span v-if="recommended === node.card.id" class="badge mastered skill-next">下一站</span>
                  <span v-if="isTarget(node.card.id)" class="badge pending skill-target-badge">
                    <Target :size="11" /> 目标
                  </span>
                </span>
              </button>
              <div class="skill-node-bar" aria-hidden="true">
                <span :style="{ transform: `scaleX(${node.progress})` }"></span>
              </div>
              <div v-if="node.node.prerequisites.length" class="skill-node-rel">
                <span class="small subtle">前置：</span>
                <button
                  v-for="pre in node.node.prerequisites"
                  :key="pre"
                  class="skill-rel-chip"
                  :class="{ missing: !verifiedOf(pre) }"
                  @click="scrollToNode(pre)"
                >
                  {{ pathNodes.get(pre)?.title ?? pre }}
                </button>
              </div>
              <div v-if="node.node.successors.length" class="skill-node-rel">
                <span class="small subtle">后续：</span>
                <button
                  v-for="next in node.node.successors"
                  :key="next"
                  class="skill-rel-chip"
                  @click="scrollToNode(next)"
                >
                  {{ pathNodes.get(next)?.title ?? next }}
                </button>
              </div>
              <div v-if="expandedId === node.card.id" class="skill-node-detail small">
                <p class="skill-node-reason">{{ node.node.reason }}</p>
                <dl>
                  <div><dt>掌握估计</dt><dd>{{ node.probability == null ? '证据不足' : percent(node.probability) }}</dd></div>
                  <div><dt>难度</dt><dd>{{ tier(node.card.difficulty).name }} · CF {{ tier(node.card.difficulty).band }}</dd></div>
                  <div><dt>独立题数</dt><dd>{{ Math.min(3, Math.round(node.progress * 3)) }}/3</dd></div>
                  <div><dt>证据样本</dt><dd>{{ node.samples }} 条</dd></div>
                  <div><dt>预计还需</dt><dd>{{ node.node.estimatedMinutes }} 分钟</dd></div>
                </dl>
                <div class="skill-node-templates">
                  <span class="small subtle">我的模板（{{ templatesOf(node.card.id).length }}）：</span>
                  <p v-if="!templatesOf(node.card.id).length" class="small subtle">
                    还没有该知识点的模板。到知识正文点「提交我的模板」，沉淀你的代码与思路，星澪会直接引用。
                  </p>
                  <template v-else>
                    <RouterLink
                      v-for="t in templatesOf(node.card.id)"
                      :key="t.id"
                      class="text-link"
                      :to="{ path: '/knowledge', query: { view: 'library', template: t.id } }"
                      >{{ t.title }}</RouterLink
                    >
                  </template>
                  <RouterLink
                    class="text-link"
                    :to="{ path: '/knowledge', query: { view: 'library', card: node.card.id, template: 'new' } }"
                    >＋ 提交模板</RouterLink
                  >
                </div>
                <div v-if="node.node.prerequisites.length" class="skill-node-links">
                  <span class="small subtle">先修：</span>
                  <RouterLink
                    v-for="pre in node.node.prerequisites"
                    :key="pre"
                    :to="{ path: '/knowledge', query: { card: pre } }"
                    class="text-link"
                    >{{ pathNodes.get(pre)?.title ?? pre }}</RouterLink
                  >
                </div>
                <div v-if="node.node.successors.length" class="skill-node-links">
                  <span class="small subtle">后续：</span>
                  <RouterLink
                    v-for="next in node.node.successors"
                    :key="next"
                    :to="{ path: '/knowledge', query: { card: next } }"
                    class="text-link"
                    >{{ pathNodes.get(next)?.title ?? next }}</RouterLink
                  >
                </div>
                <div class="skill-node-actions">
                  <RouterLink
                    class="text-link"
                    :to="{ path: '/knowledge', query: { card: node.card.id } }"
                    :aria-label="`阅读 ${node.card.title}`"
                    ><BookOpen :size="13" /> 阅读知识卡</RouterLink
                  >
                  <RouterLink
                    class="text-link"
                    :to="{ path: '/problems', query: { tag: node.card.tags[0] } }"
                    :aria-label="`查找 ${node.card.title} 相关练习`"
                    >查找相关练习</RouterLink
                  >
                  <RouterLink
                    v-if="!node.locked"
                    class="text-link"
                    :to="`/battle?skill=${encodeURIComponent(node.card.id)}`"
                    :aria-label="`连战 ${node.card.title}`"
                    ><Swords :size="13" /> 连战</RouterLink
                  >
                  <RouterLink
                    class="text-link"
                    :to="{
                      path: '/companion',
                      query: {
                        skill: node.card.id,
                        ask: `我在技能树上正在推进「${node.card.title}」，请结合我的掌握进度（${
                          node.probability == null
                            ? '独立完成还不足 3 题，暂无掌握判断'
                            : `掌握估计 ${percent(node.probability)}`
                        }）讲解它的适用条件、常见错误和下一步练习建议。`,
                      },
                    }"
                    :aria-label="`和星澪讨论 ${node.card.title}`"
                    ><Sparkles :size="13" /> 问星澪</RouterLink
                  >
                </div>
                <button
                  class="small-button"
                  :disabled="savingTarget === node.card.id"
                  @click="setTarget(node.card.id)"
                >
                  <Target :size="12" />
                  {{ isTarget(node.card.id) ? '取消学习目标' : '设为学习目标' }}
                </button>
              </div>
            </article>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
