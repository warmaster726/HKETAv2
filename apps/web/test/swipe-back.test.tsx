// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSwipeBack } from "../src/useSwipeBack.js";

let container: HTMLDivElement;
let root: Root;
const onBack = vi.fn();

function Screen() {
  const { offset } = useSwipeBack(true, onBack);
  return <div data-offset={offset} />;
}

function touch(type: string, points: Array<[number, number]>) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "touches", {
    value: points.map(([clientX, clientY]) => ({ clientX, clientY })),
  });
  act(() => {
    document.dispatchEvent(event);
  });
  return event;
}

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  onBack.mockClear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(<Screen />);
  });
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.useRealTimers();
});

it("commits a single-finger edge swipe", () => {
  touch("touchstart", [[10, 50]]);
  expect(touch("touchmove", [[110, 50]]).defaultPrevented).toBe(true);
  touch("touchend", []);
  act(() => {
    vi.advanceTimersByTime(180);
  });
  expect(onBack).toHaveBeenCalledTimes(1);
});

it("cancels a dragged swipe when a second finger starts a pinch", () => {
  touch("touchstart", [[10, 50]]);
  touch("touchmove", [[110, 50]]);
  expect(container.firstElementChild?.getAttribute("data-offset")).toBe("100");
  touch("touchstart", [
    [110, 50],
    [150, 50],
  ]);
  expect(container.firstElementChild?.getAttribute("data-offset")).toBe("0");
  expect(
    touch("touchmove", [
      [120, 50],
      [160, 50],
    ]).defaultPrevented,
  ).toBe(false);
  touch("touchend", [[120, 50]]);
  touch("touchend", []);
  act(() => {
    vi.advanceTimersByTime(180);
  });
  expect(onBack).not.toHaveBeenCalled();
});

it("cancels on multitouch movement or a cancelled touch, without navigating", () => {
  touch("touchstart", [[10, 50]]);
  touch("touchmove", [[110, 50]]);
  expect(
    touch("touchmove", [
      [120, 50],
      [160, 50],
    ]).defaultPrevented,
  ).toBe(false);
  touch("touchend", []);
  act(() => {
    vi.advanceTimersByTime(180);
  });
  expect(onBack).not.toHaveBeenCalled();

  touch("touchstart", [[10, 50]]);
  touch("touchmove", [[110, 50]]);
  touch("touchcancel", []);
  act(() => {
    vi.advanceTimersByTime(180);
  });
  expect(onBack).not.toHaveBeenCalled();
  expect(container.firstElementChild?.getAttribute("data-offset")).toBe("0");
});
