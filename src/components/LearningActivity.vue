<script setup lang="ts">
import { computed, ref } from 'vue';
import { fullDate } from '../api';
import Markdown from './Markdown.vue';
import type { useLearningState } from '../learningState';
const props = defineProps<{
  mode: string;
  session: ReturnType<typeof useLearningState>;
}>();
const { state, loading, busy, error, message, load, run } = props.session;
const records = computed(() => state.value?.records ?? []);
const period = ref<'30' | 'all'>('30');
const transferMinutes = ref<Record<string, number>>({});
const transferLabels = { pending: '待验证', independent: '独立完成', hint: '借助提示', failed: '未完成' };
const transferFilter = ref<'all' | 'pending' | 'independent' | 'hint' | 'failed'>('all');
const transfers = computed(() =>
  records.value
    .filter(
      (r) => r.kind === 'transfer' && (transferFilter.value === 'all' || r.result === transferFilter.value),
    )
    .slice()
    .reverse(),
);
async function evaluate(id: string, result: 'independent' | 'hint' | 'failed') {
  await run('transfer-result', { id, result, minutes: Number(transferMinutes.value[id] || 0) });
}
</script>
<template>
  <div class="learning-activity">
    <div v-if="loading" class="quiet-empty" role="status">正在读取学习记录…</div>
    <div v-if="error" class="alert error" role="alert">{{ error }} <button @click="load">重试</button></div>
    <p v-if="message" role="status">{{ message }}</p>
    <p v-if="state && !state.configured" class="alert">
      生成内容需先<RouterLink to="/settings?view=ai">配置 AI 接口</RouterLink>；已有记录仍可浏览。
    </p>
    <p v-if="mode === 'diagnosis'" class="subtle">依据复盘与训练证据，找到下一步需要改进的方向。</p>
    <p v-if="mode === 'transfers' && !records.some((r) => r.kind === 'transfer')" class="quiet-empty">
      还没有迁移练习。到<RouterLink to="/problems">错题库</RouterLink>打开题目的解题助手，安排相关变式题。
    </p>
    <section v-if="mode === 'diagnosis'" class="learning-stack">
      <div class="learning-controls">
        <label
          >诊断范围<select v-model="period">
            <option value="30">最近 30 天</option>
            <option value="all">全部历史</option>
          </select></label
        ><button class="button" :disabled="busy" @click="run('diagnose', { period })">生成学情诊断</button>
      </div>
      <article
        v-for="r in records
          .filter((r) => r.kind === 'diagnosis')
          .slice()
          .reverse()"
        :key="r.id"
        class="panel learning-card"
      >
        <template v-if="r.kind === 'diagnosis'"
          ><h2>
            {{ r.period === '30' ? '近 30 天' : '全部历史' }} ·
            {{ fullDate(r.createdAt) }}
          </h2>
          <p v-for="w in r.warnings" :key="w" class="subtle">{{ w }}</p>
          <div v-for="(f, i) in r.findings" :key="i">
            <h3>观察 {{ i + 1 }}</h3>
            <Markdown :text="f.cause" />
            <h4>建议行动</h4>
            <Markdown :text="f.action" />
            <details>
              <summary>查看诊断证据</summary>
              <div v-for="id in f.evidenceIds" :key="id">
                <p>{{ r.evidence.find((e) => e.id === id)?.text ?? id }}</p>
                <RouterLink
                  v-if="id.startsWith('problem:')"
                  :to="'/problems/' + encodeURIComponent(id.slice(8))"
                  >查看原始复盘</RouterLink
                >
              </div>
            </details>
            <RouterLink v-for="k in f.knowledgeIds" :key="k" :to="'/knowledge?card=' + k"
              >{{ state?.knowledge.find((n) => n.id === k)?.title }}
            </RouterLink>
            <p><RouterLink to="/today?view=plan">在学习路径中选择目标并预览安排 →</RouterLink></p>
          </div></template
        >
      </article>
    </section>
    <section v-if="mode === 'transfers'" class="learning-stack">
      <label class="learning-controls"
        >练习状态
        <select v-model="transferFilter">
          <option value="all">全部记录</option>
          <option v-for="(label, value) in transferLabels" :key="value" :value="value">{{ label }}</option>
        </select>
        <span>{{ transfers.length }} 项</span>
      </label>
      <p class="subtle">
        从题目详情推荐相关变式题，占用次日新知名额。标签相关不代表严格等价，独立完成须有同步 AC 证据。
      </p>
      <article v-for="r in transfers" :key="r.id" class="panel learning-card">
        <template v-if="r.kind === 'transfer'"
          ><h2>{{ r.targetKey }} · {{ r.date }}</h2>
          <p>{{ r.reason }}</p>
          <div class="button-row">
            <RouterLink :to="'/problems/' + encodeURIComponent(r.problemKey)">原始复盘</RouterLink
            ><a
              :href="'https://codeforces.com/problemset/problem/' + r.targetKey.replace(':', '/')"
              target="_blank"
              rel="noreferrer"
              >打开迁移题</a
            >
          </div>
          <p>结果：{{ transferLabels[r.result] }}</p>
          <div v-if="r.result === 'pending'" class="learning-controls">
            <label
              >迁移练习用时（分钟）<input
                v-model="transferMinutes[r.id]"
                type="number"
                min="0"
                max="100000" /></label
            ><button class="small-button" :disabled="busy" @click="evaluate(r.id, 'independent')">
              独立完成</button
            ><button class="small-button" :disabled="busy" @click="evaluate(r.id, 'hint')">借助提示</button
            ><button class="small-button" :disabled="busy" @click="evaluate(r.id, 'failed')">未完成</button>
          </div></template
        >
      </article>
      <p v-if="!transfers.length && records.some((r) => r.kind === 'transfer')" class="quiet-empty">
        此状态下没有迁移练习，可切换至全部记录。
      </p>
    </section>
  </div>
</template>
