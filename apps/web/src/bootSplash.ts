/**
 * Hand-over from the static boot splash to the running app.
 *
 * The splash itself lives in `index.html` with inline critical CSS, because it has to paint
 * in the first frame — before the bundled stylesheet, before React. That means the markup
 * also has to be taken down by hand once the real screen exists; otherwise it would sit on
 * top of the app forever.
 *
 * The deployed CSP allows inline <style> but not inline <script>, which is why this is a
 * module in the bundle rather than a snippet in the shell (see `security-shell.test.ts`).
 *
 * Two details are deliberate:
 *   - the splash waits for a painted frame before fading, so the fade reveals content
 *     rather than a blank canvas;
 *   - it stays up for a short minimum on a warm cache, so a 40 ms load does not flash.
 */
const SPLASH_ID = "boot-splash";
/** Below this, the splash would appear and vanish in the same eyeblink. */
const MIN_VISIBLE_MS = 320;
/** Must match the `transition: opacity` duration on `#boot-splash` in index.html. */
const FADE_MS = 320;
/** Absolute failsafe in case `transitionend` never arrives (backgrounded tab, etc.). */
const REMOVE_GRACE_MS = 120;

/** When this module was evaluated — close enough to when the splash became visible. */
const moduleStart = typeof performance !== "undefined" ? performance.now() : 0;

let dismissed = false;

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

/** Remove it from the document (never `display: none`: the element is already transparent). */
function remove(splash: HTMLElement): void {
  splash.remove();
}

/**
 * Fade the boot splash out and take it down.
 *
 * Safe to call more than once (StrictMode mounts effects twice in development) and safe to
 * call when the splash is absent (tests, or a shell that has been slimmed down).
 */
export function dismissBootSplash(): void {
  if (dismissed) return;
  dismissed = true;

  const splash = document.getElementById(SPLASH_ID);
  if (!splash) return;

  // Static content, already read out by the status region: stop announcing it the moment the
  // app takes over, so a screen reader does not hear "Loading…" over the real page.
  splash.setAttribute("aria-hidden", "true");

  const elapsed =
    (typeof performance !== "undefined" ? performance.now() : moduleStart) - moduleStart;
  // Clamped at both ends: a clock that went backwards (or a fake one) must not stretch the
  // splash into a delay the rider would read as a hang.
  const wait = Math.min(MIN_VISIBLE_MS, Math.max(0, MIN_VISIBLE_MS - elapsed));
  const reduced = prefersReducedMotion();

  const startFade = () => {
    if (reduced) {
      remove(splash);
      return;
    }
    splash.classList.add("is-dismissed");
    const done = () => {
      splash.removeEventListener("transitionend", done);
      remove(splash);
    };
    splash.addEventListener("transitionend", done);
    window.setTimeout(done, FADE_MS + REMOVE_GRACE_MS);
  };

  window.setTimeout(() => {
    // One frame between "React committed" and "React painted": fading on the commit frame
    // would briefly reveal an unpainted canvas under the splash.
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(startFade);
    else startFade();
  }, wait);
}

/** Test-only: forget that the splash was dismissed. */
export function resetBootSplashForTests(): void {
  dismissed = false;
}
