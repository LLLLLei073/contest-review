<script setup lang="ts">
import { computed } from 'vue';
import { Trophy } from 'lucide-vue-next';
import { growth, growthError } from '../../growth';

const props = withDefaults(
  defineProps<{
    /** 锚点前缀：/growth 页用它保持原有的锚点跳转。 */
    anchorPrefix?: string;
    /** 是否显示已点亮成就（/growth 页有自己的带筛选版本）。 */
    showAchievements?: boolean;
  }>(),
  { anchorPrefix: '', showAchievements: true },
);

/**
 * 成长与里程碑（只读主体）。
 * 只读取全局已加载的成长档案，不触发任何写操作；装备与收藏编辑仍在 /growth。
 */
const progress = computed(() =>
  growth.value
    ? ((growth.value.xp - growth.value.levelStart) / (growth.value.nextLevel - growth.value.levelStart)) * 100
    : 0,
);
const unlocked = computed(() => growth.value?.achievements.filter((a) => a.unlocked) ?? []);
</script>
<template>
  <div v-if="growth" class="growth-block">
    <section :id="anchorPrefix ? anchorPrefix + '-preview' : undefined" class="growth-profile panel" aria-label="成长概览">
      <div class="growth-profile__info">
        <div class="terminal-tag">
          YOUR JOURNEY / {{ growth.profiles.length ? '已连接训练档案' : '等待连接' }}
        </div>
        <h2>把每一次卡住，<br />变成下一次的思路。</h2>
        <div class="growth-level">
          <strong>Lv.{{ growth.level }}</strong
          ><span>{{ growth.xp }} EXP</span>
        </div>
        <div
          class="xp-track"
          role="progressbar"
          aria-label="当前等级经验"
          :aria-valuenow="growth.xp - growth.levelStart"
          :aria-valuemin="0"
          :aria-valuemax="growth.nextLevel - growth.levelStart"
        >
          <span :style="{ width: progress + '%' }"></span>
        </div>
        <p class="xp-caption">距离 Lv.{{ growth.level + 1 }} 还需 {{ growth.nextLevel - growth.xp }} 经验</p>
        <div class="growth-counts">
          <span
            ><b>{{ growth.counts.ac }}</b> 首次 AC</span
          ><span
            ><b>{{ growth.counts.independent }}</b> 独立重做</span
          ><span
            ><b>{{ growth.counts.reflection }}</b> 有效复盘</span
          ><span
            ><b>{{ growth.counts.days }}</b> 训练天数</span
          >
        </div>
      </div>
    </section>

    <section
      :id="anchorPrefix ? anchorPrefix + '-milestones' : undefined"
      class="growth-section growth-route panel"
      aria-label="成长阶段路线"
    >
      <div class="section-head">
        <h2>当前阶段 · {{ growth.currentStage.name }}</h2>
        <span class="small subtle">{{
          growth.nextStage ? '下一阶段 · ' + growth.nextStage.name : '已完成全部收藏阶段'
        }}</span>
      </div>
      <ol class="stage-route">
        <li
          v-for="stage in growth.stages"
          :key="stage.appearance"
          :class="{ unlocked: stage.unlocked, current: stage.appearance === growth.currentStage.appearance }"
        >
          <b>Lv.{{ stage.level }}</b
          ><span>{{ stage.name }}</span
          ><small>{{ stage.unlocked ? '已解锁' : '等待研习成果' }}</small>
        </li>
      </ol>
    </section>

    <section v-if="showAchievements" class="growth-section" aria-label="学习成就">
      <div class="section-heading">
        <h2>已点亮成就</h2>
        <span class="small subtle"
          >{{ unlocked.length }} / {{ growth.achievements.length }} 已点亮</span
        >
      </div>
      <div v-if="!unlocked.length" class="quiet-empty">还没有点亮的成就，完成真实训练后会出现在这里。</div>
      <div class="achievement-grid">
        <article v-for="a in unlocked" :key="a.id" class="achievement-card unlocked">
          <div class="achievement-icon">
            <Trophy :size="21" />
          </div>
          <div>
            <h3>{{ a.title }}</h3>
            <p>{{ a.description }}</p>
          </div>
        </article>
      </div>
    </section>
  </div>
  <p v-else-if="!growthError" role="status">正在读取成长档案…</p>
  <p v-else class="alert error" role="alert">{{ growthError }}</p>
</template>
