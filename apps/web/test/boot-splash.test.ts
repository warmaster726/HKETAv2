// @vitest-environment jsdom
/**
 * The boot splash's side of the first paint.
 *
 * Between the HTML arriving and React's first render there used to be a blank canvas. The
 * splash now covers that gap from `index.html` alone (inline critical CSS, inline SVG mark),
 * and these assertions keep that true: no network request for the mark, no inline script the
 * deployed CSP would refuse, theme tokens that follow the same three-state contract as the
 * app, and a hand-over that actually removes the element.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { dismissBootSplash, resetBootSplashForTests } from "../src/bootSplash.js";

// Resolved from the working directory (`apps/web`): the jsdom environment rewrites
// `import.meta.url` to the page URL, so a file URL built from it points nowhere.
const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const html = read("index.html");

beforeEach(() => {
  resetBootSplashForTests();
  vi.useFakeTimers();
  // jsdom's rAF is not on the fake clock here, so put it there: one frame = one tick.
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(0), 16));
  document.body.innerHTML = "";
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("paints the brand mark inline, before any bundled asset is available", () => {
  const splash = html.match(/<div id="boot-splash"[\s\S]*?<\/div>\s*<div id="root">/)?.[0] ?? "";
  expect(splash, "boot splash must sit inside the body").not.toBe("");
  // An <img> would mean a second request — and a blank frame while it arrives.
  expect(splash).toMatch(/<svg class="boot-splash__mark"/);
  expect(splash).not.toMatch(/<img\b/);
  // The splash owns the loading word in both languages: it paints before the app knows which
  // interface language the reader gets.
  expect(splash).toContain("Loading…");
  expect(splash).toContain("載入中…");
  // Nothing inside it is interactive, so a tap during boot should not hit an invisible button.
  expect(splash).not.toMatch(/<button\b/);
});

it("stays out of the CSP's way: inline style is fine, inline script is not", () => {
  // `style-src 'unsafe-inline'` is already required by React's style attributes; the splash
  // uses the same allowance, so it adds no policy surface.
  expect(html).toMatch(/<style>[\s\S]*#boot-splash[\s\S]*<\/style>/);
  const scripts = new DOMParser().parseFromString(html, "text/html").querySelectorAll("script");
  expect(scripts.length).toBeGreaterThan(0);
  for (const script of scripts) {
    expect((script.textContent ?? "").trim(), "script element must be empty").toBe("");
  }
});

it("themes the first frame from the stored theme, not from the stylesheet", () => {
  // Same contract as styles.css: OS preference by default, data-theme forces light or dark.
  expect(html).toMatch(
    /@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme="light"\]\)/,
  );
  expect(html).toMatch(/:root\[data-theme="dark"\]/);
  // The page colour is set on the document itself so the overscroll area matches too.
  expect(html).toMatch(/html,\s*body \{\s*background-color: var\(--boot-bg\)/);
});

it("respects a reader who asked for less motion", () => {
  expect(html).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.boot-splash__mark/);
});

it("hands over to React: fades, then removes itself from the document", () => {
  document.body.innerHTML = '<div id="boot-splash"></div><div id="root"></div>';
  const splash = document.getElementById("boot-splash")!;

  dismissBootSplash();
  // The minimum on-screen time keeps a warm cache from flashing an empty frame.
  expect(splash.classList.contains("is-dismissed")).toBe(false);

  vi.advanceTimersByTime(400);
  expect(splash.classList.contains("is-dismissed")).toBe(true);
  // A background tab may never emit transitionend; the failsafe still removes it.
  vi.advanceTimersByTime(600);
  expect(document.getElementById("boot-splash")).toBeNull();
});

it("tolerates a shell that has no splash at all", () => {
  document.body.innerHTML = '<div id="root"></div>';
  expect(() => {
    dismissBootSplash();
    dismissBootSplash();
  }).not.toThrow();
});

it("is idempotent: a second call never schedules a second removal", () => {
  document.body.innerHTML = '<div id="boot-splash"></div>';
  const splash = document.getElementById("boot-splash")!;
  vi.spyOn(splash, "remove");
  dismissBootSplash();
  dismissBootSplash();
  vi.advanceTimersByTime(1_000);
  expect(splash.remove).toHaveBeenCalledTimes(1);
});

it("removes the splash and stops announcing it for reduced-motion readers", () => {
  document.body.innerHTML = '<div id="boot-splash"></div>';
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  dismissBootSplash();
  vi.advanceTimersByTime(400);
  expect(document.getElementById("boot-splash")).toBeNull();
});
