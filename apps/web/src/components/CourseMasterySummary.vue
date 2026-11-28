<script setup lang="ts">
import { computed } from "vue";
import type { KnowledgePoint, MasteryState } from "../services/api";

const props = defineProps<{
  knowledge: Pick<KnowledgePoint, "id">[];
  masteryById: Record<string, MasteryState>;
  unavailable: boolean;
}>();

const measured = computed(() => props.knowledge.flatMap(({ id }) => props.masteryById[id] ?? []));
const average = computed(() => measured.value.length
  ? Math.round(100 * measured.value.reduce((sum, item) => sum + item.score, 0) / measured.value.length)
  : null);
</script>

<template>
  <section class="mastery-summary" aria-label="课程测评进度">
    <div>
      <header><span>当前已测知识</span><strong>{{ unavailable ? "—" : `${measured.length} / ${knowledge.length}` }}</strong></header>
      <progress v-if="!unavailable && knowledge.length" aria-label="当前已测知识"
        :value="measured.length" :max="knowledge.length" :aria-valuetext="`已测 ${measured.length} 个，共 ${knowledge.length} 个知识点`" />
      <span v-else class="empty-track" aria-hidden="true"></span>
    </div>
    <div>
      <header><span>平均掌握度</span><strong>{{ unavailable ? "—" : average === null ? "待测" : `${average}%` }}</strong></header>
      <progress v-if="!unavailable && average !== null" aria-label="平均掌握度" :value="average" max="100" />
      <span v-else class="empty-track" aria-hidden="true"></span>
    </div>
    <small>{{ unavailable ? "测评数据暂时无法载入" : "仅按本课程已有测评或练习记录的知识点计算" }}</small>
  </section>
</template>

<style scoped>
.mastery-summary { min-width:0; display:grid; gap:16px; align-content:center; }
.mastery-summary header { display:flex; align-items:baseline; flex-wrap:wrap; justify-content:space-between; gap:4px 12px; }
.mastery-summary header span { color:var(--ink); font-size:.9375rem; }
.mastery-summary strong { color:var(--ink); font-size:1.2rem; line-height:1.35; font-variant-numeric:tabular-nums; }
.mastery-summary small { color:var(--muted); font-size:.8125rem; line-height:1.5; }
.mastery-summary progress,.empty-track { display:block; appearance:none; width:100%; height:7px; margin-top:7px; border:0; border-radius:4px; overflow:hidden; background:var(--line); color:var(--accent-ink); }
progress::-webkit-progress-bar { background:var(--line); }
progress::-webkit-progress-value { border-radius:4px; background:var(--accent-ink); }
progress::-moz-progress-bar { border-radius:4px; background:var(--accent-ink); }
@media (forced-colors:active) {
  .mastery-summary progress { appearance:auto; }
  .empty-track { border:1px solid GrayText; }
}
</style>
