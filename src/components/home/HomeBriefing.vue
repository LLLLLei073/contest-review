<script setup lang="ts">
import type { HomeBriefing as HomeBriefingPayload } from '../../../shared/home-overview';

defineProps<{
  briefing: HomeBriefingPayload;
}>();
</script>

<template>
  <section class="home-briefing" aria-label="今日训练复盘" data-testid="home-briefing">
    <p v-for="(paragraph, index) in briefing.paragraphs" :key="index" class="home-briefing__p">
      <template v-for="(seg, segIndex) in paragraph.segments" :key="segIndex">
        <span v-if="seg.emphasis" class="home-briefing__hl">{{ seg.text }}</span>
        <template v-else>{{ seg.text }}</template>
      </template>
    </p>
    <p class="home-briefing__guidance">{{ briefing.guidance }}</p>
  </section>
</template>

<style scoped>
.home-briefing {
  padding: 4px 0 2px;
}
.home-briefing__p {
  margin: 0 0 10px;
  font-size: clamp(14px, 1.35vw, 15px);
  line-height: 1.7;
  color: var(--ink);
  text-wrap: pretty;
}
.home-briefing__p:last-of-type {
  margin-bottom: 0;
}
.home-briefing__hl {
  display: inline;
  padding: 1px 6px;
  border-radius: 7px;
  background: var(--home-highlight-soft);
  color: var(--highlight);
  font-weight: 600;
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
}
.home-briefing__guidance {
  margin: 8px 0 0;
  color: color-mix(in srgb, var(--ink) 72%, var(--muted));
  font-size: clamp(13.5px, 1.25vw, 14px);
  line-height: 1.65;
}
@media (max-width: 700px) {
  .home-briefing__p {
    margin-bottom: 8px;
    font-size: 13.5px;
    line-height: 1.62;
  }
  .home-briefing__guidance {
    margin-top: 6px;
    font-size: 12.5px;
    line-height: 1.55;
  }
}
</style>
