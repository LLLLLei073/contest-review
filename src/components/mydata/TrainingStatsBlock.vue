<script setup lang="ts">
import { defineAsyncComponent, onBeforeUnmount, ref, computed, watch } from 'vue';
import { api } from '../../api';
import type { Statistics } from '../../../shared/domain';
import type { WeeklyGoal } from '../../../shared/weekly';
import type { MonthlySource } from '../../../shared/monthly-report';
import { useLearningState } from '../../learningState';
import BattleStatistics from '../BattleStatistics.vue';
import Metric from '../Metric.vue';
const LearningActivity = defineAsyncComponent(() => import('../LearningActivity.vue'));
import MonthlyReport from '../MonthlyReport.vue';

/**
 * 训练统计内容主体。
 * 原 /statistics 页面与「我的」页共用这一份实现：页面只负责页头与分区切换。
 */
const props = defineProps<{
  source: MonthlySource;
  activeSection: string;
  activityPart: string;
}>();
const emit = defineEmits<{
  (e: 'update:activeSection', value: string): void;
  (e: 'update:activityPart', value: string): void;
}>();

const stats = ref<Statistics | null>(null),
  error = ref(''),
  loading = ref(true);
const activityOpened = ref(props.activeSection === 'diagnosis');
watch(
  () => props.activeSection,
  (value) => {
    if (value === 'diagnosis') activityOpened.value = true;
  },
);
const weekly = ref<{
  goal: WeeklyGoal | null;
  assigned: number;
  completed: number;
  coverage: Record<string, number>;
} | null>(null);
const reasonTrend = ref<{ week: string; samples: number; reasons: { name: string; count: number }[] }[]>([]);
const upcoming = ref<{ date: string; count: number }[]>([]);
const upcomingMax = computed(() => Math.max(1, ...upcoming.value.map((d) => d.count)));
let alive = true;
const maximum = computed(() =>
  Math.max(1, ...(stats.value?.trend.map((t) => t.independent + t.hint + t.failed) || [])),
);
// 本周（近 7 天）计划 vs 实际：dailyTraining 已记录每日安排与完成，前端聚合即可。
const weekTotals = computed(() => {
  const days = stats.value?.dailyTraining.slice(-7) ?? [];
  return days.reduce(
    (acc, d) => ({
      assigned: acc.assigned + d.reviewAssigned + d.newAssigned,
      completed: acc.completed + d.reviewCompleted + d.newCompleted,
      reviewAssigned: acc.reviewAssigned + d.reviewAssigned,
      reviewCompleted: acc.reviewCompleted + d.reviewCompleted,
      newAssigned: acc.newAssigned + d.newAssigned,
      newCompleted: acc.newCompleted + d.newCompleted,
    }),
    { assigned: 0, completed: 0, reviewAssigned: 0, reviewCompleted: 0, newAssigned: 0, newCompleted: 0 },
  );
});
let loadSerial = 0;
async function load() {
  const serial = ++loadSerial;
  if (props.activeSection === 'diagnosis') {
    void learning.load();
    return;
  }
  if (props.activeSection === 'monthly') return;
  loading.value = true;
  error.value = '';
  try {
    const currentSource = props.source;
    // 两段数据互不依赖，并行发起；次要数据失败不阻塞主统计展示
    const overview = props.activeSection === 'overview';
    const [next, extra] = await Promise.all([
      api<Statistics>('/statistics?source=' + currentSource),
      (overview
        ? api<NonNullable<typeof weekly.value>>('/training/weekly')
        : api<typeof reasonTrend.value>('/training/reason-trend?source=' + currentSource)
      ).catch((e: Error) => {
        if (alive && serial === loadSerial) error.value = e.message;
        return null;
      }),
    ]);
    if (!alive || serial !== loadSerial) return;
    stats.value = next;
    if (overview) {
      if (extra) weekly.value = extra as NonNullable<typeof weekly.value>;
      void api<{ days: typeof upcoming.value }>('/training/upcoming')
        .then((next) => {
          if (alive && serial === loadSerial) upcoming.value = next.days;
        })
        .catch(() => {});
    } else if (extra) reasonTrend.value = extra as typeof reasonTrend.value;
  } catch (e) {
    if (alive && serial === loadSerial) error.value = (e as Error).message;
  } finally {
    if (alive && serial === loadSerial) loading.value = false;
  }
}
const learning = useLearningState();
watch([() => props.activeSection, () => props.source], load, { immediate: true });
onBeforeUnmount(() => {
  alive = false;
});
</script>
<template>
  <div>
    <div v-if="error" class="alert error" role="alert">{{ error }}</div>
    <BattleStatistics v-if="activeSection === 'battles'" />
    <LearningActivity
      v-if="activityOpened"
      v-show="activeSection === 'diagnosis'"
      mode="diagnosis"
      :session="learning"
    />
    <MonthlyReport v-if="activeSection === 'monthly'" :source="source" />
    <div v-show="activeSection === 'overview' || activeSection === 'activity'">
      <button v-if="error" @click="load">重试统计</button>
      <div v-if="loading" class="quiet-empty" role="status">正在读取训练统计…</div>
      <div v-if="stats" class="statistics-content">
        <section
          v-if="weekly"
          v-show="activeSection === 'overview'"
          class="panel training-extra-panel statistics-weekly"
        >
          <div class="section-head">
            <div>
              
              <h2>本周目标</h2>
            </div>
          </div>
          <p v-if="weekly.goal">
            {{ weekly.goal.mode === 'focus' ? '专注' : '均衡' }}：{{ weekly.goal.categories.join('、') }} ·
            已安排 {{ weekly.assigned }} 道相关新题，今日 AC {{ weekly.completed }} 道。
          </p>
          <p v-else>本周尚未选择目标。<RouterLink to="/today">前往今日题单选择</RouterLink></p>
          <div v-if="weekly.goal" class="tag-line">
            <span v-for="category in weekly.goal.categories" :key="category"
              >{{ category }} {{ weekly.coverage[category] ?? 0 }} 题</span
            >
          </div>
        </section>
        <section
          v-show="activeSection === 'activity' && activityPart === 'reasons'"
          class="panel training-extra-panel statistics-reasons"
        >
          <div class="section-head">
            <div>
              
              <h2>错因改进趋势</h2>
              <p>按保存复盘时的错因快照归集；旧复盘只计入“错因与算法分布”。高频错因已按题型亲和度加权今日推荐选题。</p>
            </div>
          </div>
          <div v-if="!reasonTrend.length" class="quiet-empty">新保存的错因将在这里形成每周记录。</div>
          <div v-for="week in reasonTrend" :key="week.week" class="upsolve-row">
            <strong>{{ week.week }} 起 · {{ week.samples }} 题</strong
            ><span>{{ week.reasons.map((r) => `${r.name} ${r.count}/${week.samples}`).join(' · ') }}</span>
          </div>
        </section>
        <div v-show="activeSection === 'overview'" class="metrics statistics-metrics">
          <Metric
            label="累计错题"
            :value="stats.total"
            unit="题"
            hint="不含已忽略题目"
          />
          <Metric
            label="尚未 AC"
            :value="stats.unsolved"
            unit="题"
            hint="等待解决的难点"
          />
          <Metric
            label="已经掌握"
            :value="stats.mastered"
            unit="题"
            hint="完成五轮独立重做"
          />
          <Metric
            label="同步提交总数"
            :value="stats.submissions"
            unit="次"
            hint="包括成功与失败的全部提交"
            accent
          />
        </div>
        <div v-show="activeSection === 'overview'" class="training-summary statistics-summary">
          <span
            >到期重做 <strong>{{ stats.due }}</strong> 题</span
          ><span
            >待写复盘 <strong>{{ stats.pending }}</strong> 题</span
          ><span
            >今日安排：复习 {{ stats.dailyTraining.at(-1)?.reviewAssigned ?? 0 }} / 新知
            {{ stats.dailyTraining.at(-1)?.newAssigned ?? 0 }}</span
          >
        </div>
        <section v-show="activeSection === 'overview'" class="panel statistics-weekplan">
          <div class="section-head">
            <div>
              
              <h2>本周计划 vs 实际</h2>
            </div>
          </div>
          <p v-if="!weekTotals.assigned" class="quiet-empty">最近 7 天还没有已安排的题单记录。</p>
          <template v-else>
            <div class="weekplan-row">
              <span>复习</span>
              <strong>{{ weekTotals.reviewCompleted }}/{{ weekTotals.reviewAssigned }}</strong>
              <span class="history-progress" aria-hidden="true"
                ><i
                  :style="{
                    transform: `scaleX(${weekTotals.reviewCompleted / Math.max(1, weekTotals.reviewAssigned)})`,
                  }"
                ></i
              ></span>
            </div>
            <div class="weekplan-row">
              <span>新知</span>
              <strong>{{ weekTotals.newCompleted }}/{{ weekTotals.newAssigned }}</strong>
              <span class="history-progress" aria-hidden="true"
                ><i
                  :style="{
                    transform: `scaleX(${weekTotals.newCompleted / Math.max(1, weekTotals.newAssigned)})`,
                  }"
                ></i
              ></span>
            </div>
            <p class="chart-caption">按最近 7 天题单聚合；完成口径与「最近 14 天题单」一致。</p>
          </template>
        </section>
        <section v-show="activeSection === 'overview'" class="panel statistics-upcoming">
          <div class="section-head">
            <div>
              
              <h2>复习队列</h2>
            </div>
          </div>
          <p v-if="!upcoming.some((d) => d.count)" class="quiet-empty">未来两周没有排定的复习。</p>
          <div v-else class="upcoming-chart" role="img" aria-label="未来两周到期复习分布柱状图">
            <div v-for="(item, index) in upcoming" :key="item.date" class="chart-column">
              <span class="chart-value">{{ item.count || '' }}</span>
              <div class="bar-area">
                <div class="bar-stack">
                  <div
                    class="due-bar"
                    :style="{ height: (item.count / upcomingMax) * 120 + 'px' }"
                    :title="`${index === 0 ? '已到期' : item.date}：${item.count} 题到期复习`"
                  ></div>
                </div>
              </div>
              <span class="chart-label">{{ index === 0 ? '到期' : item.date.slice(5).replace('-', '/') }}</span>
            </div>
          </div>
          <p class="chart-caption">首栏为已到期与今天到期的复习；间隔复习按复盘进度自动排期。</p>
        </section>
        <section v-show="activeSection === 'overview'" class="panel statistics-mastery">
          <h2>学习诊断</h2>
          <p>训练统计关注复习与独立重做；平台成绩、能力雷达和样本数集中在数据中心。</p>
          <div class="button-row">
            <RouterLink :to="'/insights?source=' + source + '#mastery'">查看算法领域掌握度 →</RouterLink
            ><button @click="emit('update:activeSection', 'diagnosis')">查看学情诊断</button>
          </div>
        </section>
        <details
          v-show="activeSection === 'activity' && activityPart === 'records'"
          class="panel daily-history statistics-history"
        >
          <summary class="section-head">
            <div>
              
              <h2>最近 14 天题单</h2>
            </div>
            <span class="small subtle">展开每日完成明细</span>
          </summary>
          <div class="daily-history-grid">
            <div v-for="item in stats.dailyTraining" :key="item.date" class="daily-history-day">
              <strong>{{ item.date.slice(5).replace('-', '/') }}</strong
              ><span>复习 {{ item.reviewCompleted }}/{{ item.reviewAssigned }}</span
              ><span>新知 {{ item.newCompleted }}/{{ item.newAssigned }}</span
              ><span class="history-progress" aria-hidden="true"
                ><i
                  :style="{
                    transform: `scaleX(${(item.reviewCompleted + item.newCompleted) / Math.max(1, item.reviewAssigned + item.newAssigned)})`,
                  }"
                ></i
              ></span>
            </div>
          </div>
          <p class="chart-caption">复习完成按笔记完成或重做记录计算；新知完成按题单当日的 CF AC 计算。</p>
        </details>
        <section
          v-show="activeSection === 'activity' && activityPart === 'records'"
          class="panel trend-panel statistics-trend"
        >
          <div class="section-head">
            <div>
              
              <h2>最近 14 天的重做记录</h2>
            </div>
            <div class="legend">
              <span><i class="independent"></i>独立做对</span><span><i class="hint"></i>借助提示</span
              ><span><i class="failed"></i>仍未做出</span>
            </div>
          </div>
          <div class="trend-chart" role="img" aria-label="最近十四天重做结果柱状图">
            <div v-for="t in stats.trend" :key="t.date" class="chart-column">
              <span class="chart-value">{{ t.independent + t.hint + t.failed || '' }}</span>
              <div class="bar-area">
                <div
                  class="bar-stack"
                  :title="`${t.date}：独立做对 ${t.independent}，借助提示 ${t.hint}，仍未做出 ${t.failed}`"
                >
                  <div class="failed" :style="{ height: (t.failed / maximum) * 160 + 'px' }"></div>
                  <div class="hint" :style="{ height: (t.hint / maximum) * 160 + 'px' }"></div>
                  <div class="independent" :style="{ height: (t.independent / maximum) * 160 + 'px' }"></div>
                </div>
              </div>
              <span class="chart-date">{{ t.date.slice(5).replace('-', '/') }}</span>
            </div>
          </div>
          <p class="chart-caption">每次重做计为一条记录，按本地日期归集。没有记录的日期显示为零。</p>
          <details class="chart-caption">
            <summary>查看每日重做数据表</summary>
            <table>
              <thead>
                <tr>
                  <th>日期</th>
                  <th>独立做对</th>
                  <th>借助提示</th>
                  <th>仍未做出</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="t in stats.trend" :key="t.date">
                  <th>{{ t.date }}</th>
                  <td>{{ t.independent }}</td>
                  <td>{{ t.hint }}</td>
                  <td>{{ t.failed }}</td>
                </tr>
              </tbody>
            </table>
          </details>
        </section>
        <div
          v-show="activeSection === 'activity' && activityPart === 'distribution'"
          class="two-columns statistics-distribution"
        >
          <section
            v-for="group in [
              { title: '常见错因', sub: '从错误中找到模式', rows: stats.reasons },
              { title: '算法分布', sub: '你的错题集中在哪些领域', rows: stats.tags },
            ]"
            :key="group.title"
            class="panel distribution"
          >
            <div class="section-head">
              <div>
                <h2>{{ group.title }}</h2>
                <p>{{ group.sub }}</p>
              </div>
            </div>
            <div v-if="!group.rows.length" class="quiet-empty">暂无数据，完成导入并填写错因后查看。</div>
            <div v-for="([label, count], i) in group.rows.slice(0, 12)" :key="label" class="distribution-row">
              <span class="row-number">{{ String(i + 1).padStart(2, '0') }}</span>
              <div>
                <div class="distribution-label">
                  <RouterLink
                    :to="{
                      path: '/problems',
                      query: { source, [group.title === '常见错因' ? 'reason' : 'tag']: label },
                    }"
                    >{{ label }}</RouterLink
                  ><b>{{ count }} <small>题</small></b>
                </div>
                <div class="horizontal-track">
                  <span :style="{ width: (count / Math.max(1, group.rows[0][1])) * 100 + '%' }"></span>
                </div>
              </div>
            </div>
            <p class="chart-caption">一道题可含多个分类，因此各项之和可能大于题目总数。</p>
          </section>
        </div>
      </div>
    </div>
  </div>
</template>
