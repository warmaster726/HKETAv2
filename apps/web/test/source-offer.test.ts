import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

/**
 * AGPL-3.0 section 13 — the source offer.
 *
 * The app is a network service: anyone who deploys a modified copy must let its users reach the
 * corresponding source. The footer link is that offer, so these tests pin the three things that
 * make it real: the link exists in the shipped UI, it opens in a new tab without leaking the
 * opener, and its URL is compiled in rather than read from remote data.
 */

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

it("the app footer links to the running copy's source code", () => {
  const app = read("apps/web/src/App.tsx");
  const footer = app.match(/<footer[\s\S]*?<\/footer>/)?.[0] ?? "";
  expect(footer).toContain('t("app.source")');
  expect(footer).toContain("href={__SOURCE_REPO_URL__}");
  // A new tab from a public app must not hand the source tab a reference to this one.
  expect(footer).toContain('target="_blank"');
  expect(footer).toContain('rel="noopener noreferrer"');
});

it("the source URL is a compiled constant with a documented deployment override", () => {
  const vite = read("apps/web/vite.config.ts");
  expect(vite).toContain("process.env.VITE_SOURCE_URL");
  expect(vite).toContain('"https://github.com/warmaster726/HKETAv2"');
  expect(vite).toContain("__SOURCE_REPO_URL__: JSON.stringify(SOURCE_REPO_URL)");
  // The override is trimmed of trailing slashes so the link never ends in a stray path segment.
  expect(vite).toMatch(/VITE_SOURCE_URL[\s\S]*?\.replace\(/);
});

it("the source link is labelled in both languages", () => {
  const i18n = read("packages/core/src/i18n.ts");
  expect(i18n).toContain('"app.source": { en: "Source code", tc: "原始碼" }');
});

it("the Hong Kong-blocked Worker page also offers the source code", () => {
  const worker = read("workers/api/src/index.ts");
  expect(worker).toContain('const SOURCE_REPO_URL = "https://github.com/warmaster726/HKETAv2"');
  expect(worker).toContain(
    '<a href="${SOURCE_REPO_URL}" rel="noopener noreferrer">Source code</a>',
  );
  expect(worker).toContain('<a href="${SOURCE_REPO_URL}" rel="noopener noreferrer">原始碼</a>');
});
