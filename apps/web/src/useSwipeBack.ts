import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Swipe from the left edge to go back.
 *
 * The app is used one-handed on a bus, where the back chevron sits at the top of the
 * screen and the thumb is at the bottom. The gesture follows the platform's own: it only
 * starts within 28 px of the left edge, only commits on a mostly-horizontal drag, and the
 * screen follows the finger until it is released — so the drag can be abandoned halfway.
 *
 * A vertical drag is left alone: scrolling a stop list must never turn into navigation.
 */
const EDGE_PX = 28;
/** How far the finger must travel before releasing goes back. */
const COMMIT_PX = 80;
/** Fast flicks go back even when they are short. */
const FLICK_VELOCITY = 0.5; // px per ms
const SETTLE_MS = 180;

interface SwipeBack {
  /** How far the current screen is dragged to the right, in px. */
  offset: number;
  /** True while the drag is animating, so the transition is not applied mid-finger. */
  settling: boolean;
}

export function useSwipeBack(enabled: boolean, onBack: () => void): SwipeBack {
  const [offset, setOffset] = useState(0);
  const [settling, setSettling] = useState(false);

  const backRef = useRef(onBack);
  backRef.current = onBack;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const state = useRef({
    tracking: false,
    locked: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastAt: 0,
    velocity: 0,
    offset: 0,
    timer: 0,
  });

  const finish = useCallback((commit: boolean) => {
    const s = state.current;
    s.tracking = false;
    s.locked = false;
    setSettling(true);
    if (commit) {
      // Slide the screen out, then swap underneath it — the new screen starts at rest.
      setOffset(window.innerWidth);
      s.offset = 0;
      window.clearTimeout(s.timer);
      s.timer = window.setTimeout(() => {
        backRef.current();
        setSettling(false);
        setOffset(0);
      }, SETTLE_MS);
      return;
    }
    s.offset = 0;
    setOffset(0);
    window.clearTimeout(s.timer);
    s.timer = window.setTimeout(() => setSettling(false), SETTLE_MS);
  }, []);

  useEffect(() => {
    if (!enabled) return;

    const cancelSwipe = () => {
      const s = state.current;
      if (!s.tracking) return;
      if (s.locked) finish(false);
      else s.tracking = false;
    };

    const onStart = (event: TouchEvent) => {
      // A second finger turns the interaction into a pinch, not navigation.
      if (event.touches.length !== 1) {
        cancelSwipe();
        return;
      }
      const touch = event.touches[0]!;
      if (touch.clientX > EDGE_PX) return;
      const s = state.current;
      window.clearTimeout(s.timer);
      s.tracking = true;
      s.locked = false;
      s.startX = touch.clientX;
      s.startY = touch.clientY;
      s.lastX = touch.clientX;
      s.lastAt = timeOrNow(event);
      s.velocity = 0;
      setSettling(false);
    };

    const onMove = (event: TouchEvent) => {
      const s = state.current;
      if (!s.tracking) return;
      if (event.touches.length !== 1) {
        cancelSwipe();
        return;
      }
      const touch = event.touches[0];
      if (!touch) return;
      const dx = touch.clientX - s.startX;
      const dy = touch.clientY - s.startY;

      if (!s.locked) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        // Vertical wins: this was a scroll, not a back gesture.
        if (Math.abs(dy) >= Math.abs(dx)) {
          s.tracking = false;
          return;
        }
        s.locked = true;
      }

      // Hold the page still while dragging back, or the list scrolls under the finger.
      if (event.cancelable) event.preventDefault();

      const now = timeOrNow(event);
      const dt = Math.max(1, now - s.lastAt);
      s.velocity = (touch.clientX - s.lastX) / dt;
      s.lastX = touch.clientX;
      s.lastAt = now;

      const next = Math.max(0, dx);
      s.offset = next;
      setOffset(next);
    };

    const onEnd = () => {
      const s = state.current;
      if (!s.tracking || !s.locked) {
        s.tracking = false;
        return;
      }
      const committed = s.offset > COMMIT_PX || (s.offset > 24 && s.velocity > FLICK_VELOCITY);
      finish(committed);
    };

    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchmove", onMove, { passive: false });
    document.addEventListener("touchend", onEnd);
    document.addEventListener("touchcancel", cancelSwipe);
    return () => {
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", cancelSwipe);
      window.clearTimeout(state.current.timer);
    };
  }, [enabled, finish]);

  // Leaving the screen (or losing the ability to go back) must not leave it parked to the
  // right, half dragged.
  useEffect(() => {
    if (enabled) return;
    state.current.offset = 0;
    setOffset(0);
    setSettling(false);
  }, [enabled]);

  return { offset, settling };
}

/** Touch events carry a timestamp; anything else is fine as "now". */
function timeOrNow(event: TouchEvent): number {
  return typeof event.timeStamp === "number" && event.timeStamp > 0 ? event.timeStamp : Date.now();
}
