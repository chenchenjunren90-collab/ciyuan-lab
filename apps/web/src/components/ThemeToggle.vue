<script setup lang="ts">
import type { PaletteId } from "../uiPreferences";
import SlidingSegments from "./SlidingSegments.vue";

defineProps<{ theme: PaletteId }>();
const emit = defineEmits<{ select: [theme: PaletteId] }>();
const themes = [
  { id: "light", label: "浅色", icon: "☼" },
  { id: "dusk", label: "暗色", icon: "☾" },
] as const;
</script>

<template>
  <SlidingSegments class="theme-switch" label="界面主题" :options="themes" :value="theme" @select="emit('select', $event)" />
</template>
