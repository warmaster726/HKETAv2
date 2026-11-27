import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { MESSAGES } from "@hkbus/core";

/**
 * The withdrawal notice, pinned to the properties that are easy to lose.
 *
 * The wording belongs to the message table and is checked there — both languages, same holes,
 * Traditional script, not a copy of the English. What nothing else can see:
 *
 * - it is deliberately **not** dismissible for good. A "do not show again" would be one
 *   localStorage line, it would look like the version banner beside it, and it would quietly
 *   turn the app's only channel to the people who installed it into a message most read once;
 * - it is a real modal. `showModal()` is what moves focus inside, closes on Escape and restores
 *   focus afterwards — a positioned div with the same markup looks identical and is none of
 *   those things;
 * - it is **centered**, which the reset this app builds on would otherwise undo;
 * - it speaks **both languages at once**, so a reader who set English still learns what the
 *   Chinese said. That is a property of this notice alone, not a licence for a view to keep its
 *   own translation table: both columns still live in `@hkbus/core`, and the CJK check in
 *   `translations.test.ts` still fails the build if a Chinese character reaches this directory.
 */

const read = (path: string) =>
  readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

/**
 * Comments talk about the code; only the code is on screen. This is the same distinction
 * `translations.test.ts` makes with the same two patterns — without it, a doc comment that
 * quotes a Chinese label to explain a choice would fail a check about Chinese in the interface.
 */
const withoutComments = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");

const components = read("components.tsx");
const app = read("App.tsx");
const styles = read("styles.css");

const KEYS = [
  "app.shutdownTitle",
  "app.shutdownBody",
  "app.shutdownDetail1",
  "app.shutdownDetail2",
  "app.shutdownDetail3",
] as const;

/** Each function on its own, so neither can vouch for the other's assertions. */
const sliceFrom = (marker: string) => {
  const from = components.indexOf(marker);
  expect(from).toBeGreaterThan(-1);
  // No leading-newline anchor. With one, the slice runs past the closing brace into the next
  // function's doc comment, and another component's prose ends up vouching for this one.
  const to = components.indexOf("function ", from + marker.length);
  const next = components.indexOf("export function ", from + marker.length);
  const ends = [to, next].filter((i) => i > -1);
  return components.slice(from, ends.length ? Math.min(...ends) : components.length);
};
const notice = sliceFrom("export function ShutdownNotice");
const bilingual = sliceFrom("function Bilingual");

it("is mounted once, outside every screen branch, so any launch shows it", () => {
  expect(app.match(/<ShutdownNotice\s*\/>/g)).toHaveLength(1);
});

it("is a real modal dialog rather than a positioned div", () => {
  expect(notice).toContain("<dialog");
  expect(notice).toContain("showModal()");
  // `method="dialog"` lets the button close it without a handler, so the browser keeps focus
  // restoration instead of the app reimplementing it.
  expect(notice).toContain('method="dialog"');
});

it("opens at its first line with the way out always in reach", () => {
  // showModal hands focus to the dismissal button, which sits at the bottom of a scrollable
  // sheet, so the notice would open scrolled past its own heading. The dialog takes the focus
  // back (tabIndex -1 is what makes that legal) and puts the scroll at the top.
  expect(notice).toContain("tabIndex={-1}");
  expect(notice).toContain("dialog.focus({ preventScroll: true })");
  expect(notice).toContain("dialog.scrollTop = 0");
  // And on a short screen the detail is taller than the sheet, so the form holding the button
  // stays stuck to the bottom instead of ending up below the scroll.
  expect(notice).toContain("sticky");
});

it("is centered on both axes rather than left to the reset", () => {
  const rule = styles.slice(styles.indexOf("dialog.shutdown-dialog {"));
  const body = rule.slice(0, rule.indexOf("}"));
  expect(body).toContain("position: fixed");
  expect(body).toContain("inset: 0");
  expect(body).toContain("margin: auto");
  // Tall enough to need scrolling on a small phone, so it must be allowed to scroll.
  expect(body).toContain("max-height");
  expect(body).toContain("overflow-y: auto");
});

it("carries the announcement and the detail, in both languages at once", () => {
  for (const key of KEYS) {
    expect(notice).toContain(`messageKey="${key}"`);
    expect(MESSAGES[key].en.trim().length).toBeGreaterThan(0);
    expect(MESSAGES[key].tc.trim().length).toBeGreaterThan(0);
    expect(MESSAGES[key].tc).not.toBe(MESSAGES[key].en);
  }
  // Both columns are asked for by name, and each line declares its own language so a screen
  // reader does not read the Chinese with English phonetics.
  expect(bilingual).toContain('translate("en", messageKey)');
  expect(bilingual).toContain('translate("tc", messageKey)');
  expect(bilingual).toContain('lang="en-HK"');
  expect(bilingual).toContain('lang="zh-Hant-HK"');
  // Every one of the five paragraphs goes through it, including the heading.
  expect(notice.match(/<Bilingual /g)).toHaveLength(KEYS.length);
});

it("keeps the words in the table and out of the view", () => {
  // No second translation table in a view: the component asks the core table for each language
  // by name and writes neither of them itself.
  expect(withoutComments(notice)).not.toMatch(/[\u4e00-\u9fff]/);
  expect(withoutComments(components)).not.toMatch(/\ben:\s*"/);
  expect(withoutComments(components)).not.toMatch(/\btc:\s*"/);
});

it("reuses the table's existing dismissal word instead of inventing a second one", () => {
  expect(notice).toContain('translate("en", "app.dismiss")');
  expect(notice).toContain('translate("tc", "app.dismiss")');
});

it("remembers nothing, so it returns on every launch", () => {
  expect(notice).not.toMatch(/localStorage|sessionStorage|indexedDB/);
  expect(app).not.toMatch(/[Ss]hutdown.*(localStorage|sessionStorage)/);
  expect(app).not.toMatch(/(localStorage|sessionStorage).*[Ss]hutdown/);
});

it("is themed in both appearances rather than left to the user agent", () => {
  // A <dialog> paints itself white in dark mode unless it is told otherwise.
  expect(styles).toContain("dialog.shutdown-dialog::backdrop");
  expect(styles).toContain("var(--surface-raised)");
});
