import { ref } from "vue";

/** Track fractional slots while dragging. Only commit a preference on release. */
export function useSegmentDrag(select: (index: number) => void) {
  const position = ref<number | null>(null);
  let press: { id: number; x: number; index: number; step: number; last: number } | null = null;
  let suppressClick = false;

  function start(event: PointerEvent, index: number): void {
    if (!event.isPrimary || event.button !== 0 || press) return;
    suppressClick = false;
    const button = event.currentTarget as HTMLButtonElement;
    const buttons = button.parentElement!.querySelectorAll("button");
    const first = buttons[0];
    const second = buttons[1];
    if (!first || !second) return;
    const step = second.getBoundingClientRect().left - first.getBoundingClientRect().left;
    if (!step) return;
    button.setPointerCapture(event.pointerId);
    press = { id: event.pointerId, x: event.clientX, index, step, last: buttons.length - 1 };
  }

  function move(event: PointerEvent): void {
    if (!press || press.id !== event.pointerId) return;
    const dx = event.clientX - press.x;
    if (position.value === null && Math.abs(dx) < 4) return;
    position.value = Math.max(0, Math.min(press.last, press.index + dx / press.step));
  }

  function finish(event: PointerEvent): void {
    if (!press || press.id !== event.pointerId) return;
    move(event);
    press = null;
    if (position.value === null) return;
    const target = Math.round(position.value);
    position.value = null;
    // Pointer capture sends the subsequent native click to the starting button.
    suppressClick = true;
    select(target);
  }

  function cancel(event: PointerEvent): void {
    if (press?.id !== event.pointerId) return;
    press = null;
    position.value = null;
  }

  function click(event: MouseEvent, index: number): void {
    if (!suppressClick || event.detail === 0) select(index);
    suppressClick = false;
  }

  return { position, start, move, finish, cancel, click };
}
