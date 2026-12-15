import { describe, expect, it, vi } from "vitest";
import { useSegmentDrag } from "./useSegmentDrag";

function rail(count: number) {
  const select = vi.fn();
  const drag = useSegmentDrag(select);
  const capture = vi.fn();
  const buttons = Array.from({ length: count }, (_, i) => ({
    getBoundingClientRect: () => ({ left: 20 + i * 60 }),
    setPointerCapture: capture,
    parentElement: { querySelectorAll: (): unknown => buttons },
  }));
  const pointer = (x: number, index = 0, pointerId = 1) => ({
    clientX: x, pointerId, currentTarget: buttons[index], button: 0, isPrimary: true,
  } as unknown as PointerEvent);
  return { ...drag, select, capture, pointer };
}

const mouseClick = { detail: 1 } as MouseEvent;
const keyboardClick = { detail: 0 } as MouseEvent;

describe("sliding preference buttons", () => {
  it("keeps a slightly shaky tap as a native click and accepts keyboard clicks", () => {
    const rail2 = rail(2);
    rail2.start(rail2.pointer(102, 1), 1);
    rail2.finish(rail2.pointer(99, 1));
    expect(rail2.select).not.toHaveBeenCalled();
    rail2.click(mouseClick, 1);
    rail2.click(keyboardClick, 0);
    expect(rail2.select.mock.calls).toEqual([[1], [0]]);
  });

  it("tracks the thumb continuously, commits once and ignores the captured click", () => {
    const { start, move, finish, click, pointer, position, select, capture } = rail(2);
    start(pointer(45), 0);
    expect(capture).toHaveBeenCalledWith(1);
    move(pointer(60));
    expect(position.value).toBe(.25);
    expect(select).not.toHaveBeenCalled();
    finish(pointer(86));
    click(mouseClick, 0);
    expect(position.value).toBeNull();
    expect(select.mock.calls).toEqual([[1]]);
  });

  it.each([
    [0, 300, 2], [2, -300, 0], [2, -70, 1], [0, 65, 1], [1, 20, 1],
  ])("snaps a three-way drag from %i by %i pixels to %i", (from, dx, to) => {
    const { start, move, finish, pointer, position, select } = rail(3);
    const x = 50 + from * 60;
    start(pointer(x, from), from);
    move(pointer(x + dx, from));
    expect(position.value).toBeGreaterThanOrEqual(0);
    expect(position.value).toBeLessThanOrEqual(2);
    finish(pointer(x + dx, from));
    expect(select.mock.calls).toEqual([[to]]);
  });

  it("ignores other pointers and rolls back on cancellation or lost capture", () => {
    const { start, move, finish, cancel, pointer, position, select } = rail(3);
    start(pointer(50), 0);
    move(pointer(110));
    finish(pointer(180, 2, 2));
    expect(position.value).toBe(1);
    cancel(pointer(110));
    finish(pointer(110));
    expect(position.value).toBeNull();
    expect(select).not.toHaveBeenCalled();
  });

  it("accepts keyboard and future pointer input even when a drag produces no click", () => {
    const { start, finish, click, pointer, select } = rail(2);
    start(pointer(50), 0);
    finish(pointer(100));
    click(keyboardClick, 0);
    start(pointer(110, 1), 1);
    finish(pointer(110, 1));
    click(mouseClick, 1);
    expect(select.mock.calls).toEqual([[1], [0], [1]]);
  });
});
