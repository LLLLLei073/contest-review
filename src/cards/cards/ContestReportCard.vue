<script setup lang="ts">
import { computed } from 'vue';
import type { ContestReportPayload } from '../../../shared/agent-tools';
import type { ContestPerformance } from '../../../shared/contest-performance';

type Signal = ContestPerformance['signals'][number];

const props = defineProps<{ payload: ContestReportPayload }>();
const contests = computed(() => props.payload?.contests ?? []);
const upsolve = computed(() => props.payload?.upsolve ?? []);
const performance = computed(() => props.payload?.performance ?? null);
const totals = computed(() => props.payload?.totals ?? { contests: 0, reviewed: 0, upsolvePending: 0 });
const signals = computed(() => performance.value?.signals ?? []);
const frontier = computed(() => performance.value?.frontier.slice(0, 6) ?? []);
const trend = computed(() => performance.value?.ratingTrend ?? null);
const levelLabel: Record<Signal['level'], string> = { info: '提示', watch: '关注', focus: '重点' };
const levelClass: Record<Signal['level'], string> = { info: 'is-info', watch: 'is-watch', focus: 'is-focus' };
</script>

<template>
  <div class="agent-card-body">
    <div class="agent-stats">
      <div class="agent-stat"><small>最近比赛</small><strong>{{ totals.contests }}</strong></div>
      <div class="agent-stat"><small>已写复盘</small><strong>{{ totals.reviewed }}</strong></div>
      <div class="agent-stat"><small>待补题</small><strong>{{ totals.upsolvePending }}</strong></div>
      <div class="agent-stat">
        <small>Rating 合计</small>
        <strong>{{ trend?.delta == null ? '—' : (trend.delta >= 0 ? '+' : '') + trend.delta }}</strong>
      </div>
    </div>

    <section v-if="signals.length" aria-label="赛时观察">
      <ul class="agent-card-list">
        <li v-for="s in signals" :key="s.id" :class="levelClass[s.level]">
          <span class="badge">{{ levelLabel[s.level] }}</span>
          <span>{{ s.title }}</span>
          <span class="subtle small">{{ s.evidence }}</span>
          <span class="subtle small">{{ s.suggestion }}</span>
        </li>
      </ul>
    </section>

    <section aria-label="比赛复盘记录">
      <ul v-if="contests.length" class="agent-card-list">
        <li v-for="c in contests" :key="c.source + '-' + c.id">
          <span>{{ c.name }}</span>
          <span class="subtle small">{{ c.day ?? '日期待定' }} · {{ c.source.toUpperCase() }}</span>
          <span v-if="c.rating" class="mono" :class="c.rating.delta >= 0 ? 'is-up' : 'is-down'">
            {{ c.rating.delta >= 0 ? '+' : '' }}{{ c.rating.delta }}
          </span>
          <span v-else-if="c.officialRating != null" class="mono">{{ c.officialRating }}</span>
          <span class="subtle small">
            通过 {{ c.solved ?? '—' }} 题
            <template v-if="c.rank != null"> · 第 {{ c.rank }} 名</template>
            <template v-if="c.teams != null"> · {{ c.teams }} 队</template>
            <template v-if="c.analysisStatus"> · {{ c.analysisStatus }}</template>
          </span>
          <span v-if="c.hasReview" class="subtle small">
            时间分配：{{ c.review.timeAllocation || '未写' }}；失误：{{ c.review.mistakes || '未写' }}；改进：{{
              c.review.improvements || '未写'
            }}
          </span>
          <span v-else class="subtle small">尚未写复盘笔记。</span>
        </li>
      </ul>
      <p v-else class="quiet-empty">还没有比赛记录：绑定账号并同步后，这里会出现每场比赛的复盘。</p>
    </section>

    <section v-if="frontier.length" aria-label="赛时未通过的题">
      <p class="subtle small">赛时尝试未通过的题（贴近当前水平的缺口）</p>
      <ul class="agent-card-list">
        <li v-for="f in frontier" :key="f.key">
          <span>{{ f.index }}「{{ f.name }}」</span>
          <span class="mono">{{ f.rating ?? '—' }}</span>
          <span class="subtle small">{{ f.contestName }} · 尝试 {{ f.attempts }} 次 · 失败 {{ f.failures }} 次</span>
        </li>
      </ul>
    </section>

    <section v-if="upsolve.length" aria-label="赛后补题队列">
      <p class="subtle small">补题队列 {{ upsolve.filter((u) => !u.completed).length }} 题待完成</p>
      <ul class="agent-card-list">
        <li v-for="u in upsolve" :key="u.key">
          <span>{{ u.name }}</span>
          <span class="mono">{{ u.rating ?? '—' }}</span>
          <span class="subtle small">{{ u.contestName }} · {{ u.completed ? '已完成' : '待补题' }}</span>
        </li>
      </ul>
    </section>

    <p v-if="performance?.anchor.basis" class="subtle small">{{ performance.anchor.basis }}</p>
  </div>
</template>
