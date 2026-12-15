<script setup lang="ts">
import type { DeviceMode } from "../uiPreferences";
import SlidingSegments from "./SlidingSegments.vue";

defineProps<{ mode: DeviceMode }>();
const emit = defineEmits<{ select: [mode: DeviceMode] }>();
const modes = [
  { id: "auto", label: "自动" },
  { id: "mobile", label: "手机" },
  { id: "desktop", label: "电脑" },
] as const;
</script>

<template>
  <SlidingSegments label="界面布局" :options="modes" :value="mode" @select="emit('select', $event)" />
</template>
