<script setup lang="ts">
import type { QaResponse } from "../services/api";

defineProps<{ citations: QaResponse["citations"] }>();
</script>

<template>
  <details v-if="citations.length" class="answer-sources">
    <summary>查看依据（{{ citations.length }}）</summary>
    <ul>
      <li v-for="item in citations" :key="item.source_id + ':' + item.chunk_id">
        <strong v-if="item.source_title">{{ item.source_title }}</strong>
        <span>{{ item.source_id }} · {{ item.chunk_id }}</span>
      </li>
    </ul>
  </details>
</template>

<style scoped>
.answer-sources { margin-block: .75rem; overflow-wrap: anywhere; }
summary { cursor: pointer; }
span { display: block; }
</style>
