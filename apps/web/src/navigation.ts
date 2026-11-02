import { useCallback, useEffect, useRef, useState } from "react";

/**
 * The stack behind the back button.
 *
 * A single "go to the nearby list" button lied about where back would take you: a route
 * opened from a stop returned to the nearby list, and a stop opened from a search result
 * threw away the search. Every screen now pushes an entry, and back returns to the screen
 * you actually came from, with the scroll position you left it at.
 *
 * The browser's own history is kept in step, so the Android back gesture and the hardware
 * back key do the same thing. In a sandboxed iframe (the in-app preview) the history API
 * throws on an opaque origin; the stack then works on its own rather than failing.
 */
type Entry<T> = { view: T; scrollY: number };

export interface NavigationStack<T> {
  /** The screen on top. */
  view: T;
  /** How many screens deep we are; 0 at the root. */
  depth: number;
  canGoBack: boolean;
  /** The screen back would return to, if any. */
  previous: T | null;
  push: (view: T) => void;
  /** Swap the current screen without adding an entry (a toggle, a cleared trace). */
  replace: (view: T) => void;
  back: () => void;
  /**
   * Throw the stack away and return to the root screen.
   *
   * Different from pressing back several times: back visits every screen on the way, and
   * leaves the browser's history just as deep, so a later back press would replay them.
   * This unwinds history too, which is what "home" has to mean.
   */
  home: () => void;
}

export function useNavigationStack<T>(root: T): NavigationStack<T> {
  const [entries, setEntries] = useState<Entry<T>[]>([{ view: root, scrollY: 0 }]);
  const depthRef = useRef(entries.length);
  depthRef.current = entries.length;

  const push = useCallback((view: T) => {
    setEntries((prev) => [
      ...prev.slice(0, -1),
      { ...prev[prev.length - 1]!, scrollY: window.scrollY },
      { view, scrollY: 0 },
    ]);
  }, []);

  const replace = useCallback((view: T) => {
    setEntries((prev) => [...prev.slice(0, -1), { ...prev[prev.length - 1]!, view }]);
  }, []);

  /*
   * One pop per back press.
   *
   * A phone can deliver the same back twice: the system's edge gesture arrives as a
   * `popstate`, while this app's own left-edge swipe can be part-way through its own drag.
   * Two pops in the same third of a second would leave the reader two screens further back
   * than they asked for, so the second is ignored.
   */
  const lastPopAt = useRef(0);
  const popOnce = useCallback(() => {
    const at = Date.now();
    if (at - lastPopAt.current < 350) return false;
    lastPopAt.current = at;
    setEntries((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev));
    return true;
  }, []);

  const back = useCallback(() => {
    if (depthRef.current <= 1) return;
    // Prefer the browser's history when it has an entry of ours to return to: letting it
    // drive the pop keeps the two stacks from drifting apart after a hardware back press.
    let drove = false;
    const stamp = lastPopAt.current;
    try {
      if (Number(window.history.state?.depth ?? 0) > 0) {
        window.history.back();
        drove = true;
      }
    } catch {
      /* opaque origin — fall through to popping the stack directly */
    }
    if (!drove) {
      popOnce();
      return;
    }
    // Some webviews accept `history.back()` and never dispatch the event for it. If nothing
    // arrived, pop here rather than leaving the button dead.
    window.setTimeout(() => {
      if (lastPopAt.current === stamp && depthRef.current > 1) popOnce();
    }, 250);
  }, [popOnce]);

  /**
   * `history.go(-n)` fires one `popstate` per step, and each of those would pop this stack a
   * second time. Ignore them while a reset is unwinding.
   */
  const resettingUntil = useRef(0);

  const home = useCallback(() => {
    const depth = depthRef.current;
    setEntries((prev) => [{ view: prev[0]!.view, scrollY: 0 }]);
    if (depth <= 1) return;
    resettingUntil.current = Date.now() + 750;
    try {
      window.history.go(-(depth - 1));
    } catch {
      /* opaque origin — the in-app stack is the only history there is */
    }
  }, []);

  // Mirror the depth into history so the OS back gesture arrives here, and so a back press
  // that the browser already handled does not pop our stack a second time.
  useEffect(() => {
    const target = entries.length - 1;
    try {
      let current = Number(window.history.state?.depth ?? 0);
      if (!Number.isFinite(current)) current = 0;
      while (current < target) {
        current += 1;
        window.history.pushState({ depth: current }, "");
      }
    } catch {
      /* opaque origin — the in-app stack is the only history there is */
    }
  }, [entries.length]);

  useEffect(() => {
    const onPop = () => {
      if (Date.now() < resettingUntil.current) return;
      popOnce();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [popOnce]);

  // Put the reader back where they were, not at the top of a list they had already scrolled.
  const seenDepth = useRef(entries.length);
  useEffect(() => {
    const wentBack = entries.length < seenDepth.current;
    seenDepth.current = entries.length;
    if (!wentBack) return;
    const target = entries[entries.length - 1]?.scrollY ?? 0;
    if (target <= 0) return;
    /*
     * A screen that is still fetching its rows is too short to scroll to where the reader
     * left it, so the first attempt silently clamps. Keep asking as the list fills in, and
     * stop as soon as the position sticks.
     */
    const timers: number[] = [];
    const apply = () => {
      if (Math.abs(window.scrollY - target) <= 2) return true;
      window.scrollTo(0, target);
      return false;
    };
    for (const delay of [0, 120, 300, 600, 1000]) {
      timers.push(window.setTimeout(apply, delay));
    }
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, [entries]);

  return {
    view: entries[entries.length - 1]!.view,
    depth: entries.length - 1,
    canGoBack: entries.length > 1,
    previous: entries.length > 1 ? entries[entries.length - 2]!.view : null,
    push,
    replace,
    back,
    home,
  };
}
