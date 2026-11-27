import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { MESSAGES } from "@hkbus/core";

/**
 * The withdrawal notice, pinned to the two properties that are easy to lose.
 *
 * The wording itself belongs to the message table and is checked there — both languages, same
 * holes, Traditional characters, not a copy of the English. What nothing else can see is that
 * the notice is deliberately *not* dismissible for good. A "do not show again" would be one
 * localStorage line, it would look like the version banner beside it, and it would quietly turn
 * the app's only channel to the people who installed it into a message most of them read once.
 *
 * The other property is the modal contract. `showModal()` is what makes the notice reachable:
 * focus moves inside, Escape closes it, focus goes back to whatever had it. A positioned div
 * with the same markup looks identical on screen and is none of those things.
 */

const read = (path: string) =>
  readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

const components = read("components.tsx");
const app = read("App.tsx");
const styles = read("styles.css");

/** The notice's own source, from its doc comment to the next export. */
const start = components.indexOf("export function ShutdownNotice");
const end = components.indexOf("export function", start + 1);
const notice = components.slice(start, end === -1 ? components.length : end);

it("is mounted once, outside every screen branch, so any launch shows it", () => {
  expect(app.match(/<ShutdownNotice\s*\/>/g)).toHaveLength(1);
  expect(app).toContain("ShutdownNotice");
});

it("is a real modal dialog rather than a positioned div", () => {
  expect(notice).toContain("<dialog");
  expect(notice).toContain("showModal()");
  // `method="dialog"` is what lets the button close it without a handler of its own, so the
  // browser keeps focus restoration rather than the app reimplementing it.
  expect(notice).toContain('method="dialog"');
});

it("takes both halves of the message from the table", () => {
  expect(notice).toContain('t("app.shutdownTitle")');
  expect(notice).toContain('t("app.shutdownBody")');
  for (const key of ["app.shutdownTitle", "app.shutdownBody"] as const) {
    expect(MESSAGES[key].en.trim().length).toBeGreaterThan(0);
    expect(MESSAGES[key].tc.trim().length).toBeGreaterThan(0);
    expect(MESSAGES[key].tc).not.toBe(MESSAGES[key].en);
  }
});

it("reuses the table's existing dismissal word instead of inventing a second one", () => {
  expect(notice).toContain('t("app.dismiss")');
});

it("remembers nothing, so it returns on every launch", () => {
  expect(notice).not.toMatch(/localStorage|sessionStorage|indexedDB/);
  // And nothing outside the notice stores a dismissal on its behalf.
  expect(app).not.toMatch(/[Ss]hutdown.*(localStorage|sessionStorage)/);
  expect(app).not.toMatch(/(localStorage|sessionStorage).*[Ss]hutdown/);
});

it("is themed in both appearances rather than left to the user agent", () => {
  // A <dialog> paints itself white in dark mode unless it is told otherwise.
  expect(styles).toContain("dialog.shutdown-dialog");
  expect(styles).toContain("dialog.shutdown-dialog::backdrop");
  expect(styles).toContain("var(--surface-raised)");
});
