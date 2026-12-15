<script setup lang="ts" generic="T extends string">
import { computed } from "vue";
import { useSegmentDrag } from "../composables/useSegmentDrag";

const props = defineProps<{
  label: string;
  value: T;
  options: readonly { id: T; label: string; icon?: string }[];
}>();
const emit = defineEmits<{ select: [value: T] }>();
const selected = computed(() => props.options.findIndex(item => item.id === props.value));
const { position, start, move, finish, cancel, click } = useSegmentDrag(index => {
  const item = props.options[index];
  if (item) emit("select", item.id);
});
</script>

<template>
  <div
    class="segment-rail sliding-segments"
    :class="{ dragging: position !== null }"
    :style="{ '--count': options.length, '--position': position ?? selected }"
    role="group"
    :aria-label="label"
    @pointermove="move"
    @pointerup="finish"
    @pointercancel="cancel"
    @lostpointercapture="cancel"
  >
    <span class="segment-thumb" aria-hidden="true"></span>
    <button
      v-for="(item, index) in options"
      :key="item.id"
      type="button"
      :aria-pressed="value === item.id"
      @pointerdown="start($event, index)"
      @click="click($event, index)"
    >
      <span v-if="item.icon" class="segment-icon" aria-hidden="true">{{ item.icon }}</span>
      {{ item.label }}
    </button>
  </div>
</template>

<style scoped>
.sliding-segments {
  position: relative;
  grid-template-columns: repeat(var(--count), minmax(0, 1fr));
  touch-action: pan-y pinch-zoom;
  user-select: none;
  -webkit-user-select: none;
}
.segment-thumb {
  position: absolute;
  grid-area: 1 / 1 / 2 / 2;
  inset: 0;
  pointer-events: none;
  background: var(--thumb);
  border: 1px solid var(--line);
  border-radius: inherit;
  box-shadow: var(--thumb-shadow);
  transform: translateX(calc(var(--position) * (100% + var(--segment-gap))));
}
/* Keep the thumb moving even while the global theme transition changes colors. */
@media (prefers-reduced-motion: no-preference) {
  html[data-motion="full"] .sliding-segments:not(.dragging) > .segment-thumb {
    transition: transform 170ms cubic-bezier(.2,.8,.25,1), background-color .4s ease,
      border-color .4s ease, box-shadow .4s ease !important;
  }
}
.sliding-segments > button {
  position: relative;
  display: inline-flex;
  justify-content: center;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
  transform: none;
}
.dragging > button { cursor: grabbing; }
.theme-switch { flex: none; }
.segment-icon { pointer-events: none; font-size: .875rem; line-height: 1; }
@media (pointer: coarse) {
  .theme-switch > button::before { content: ""; position: absolute; inset: -6px 0; }
}
@media (max-width: 420px) {
  .segment-icon { display: none; }
}
@media (forced-colors: active) {
  .sliding-segments > button[aria-pressed="true"] { outline: 2px solid Highlight; outline-offset: -3px; }
}
</style>
