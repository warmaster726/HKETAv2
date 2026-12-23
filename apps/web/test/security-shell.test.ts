/**
 * The HTML shell's side of the CSP contract.
 *
 * The Worker serves the app with `script-src 'self'` (see workers/api/src/index.ts).
 * That policy is only true if the shell itself carries no inline script and no inline
 * event handlers — one reintroduced inline snippet would silently break the theme
 * bootstrap or the app under the deployed CSP. These assertions read the shipped files,
 * so the failure appears in `npm test`, not in production.
 */
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const html = read("index.html");

it("the shell has no inline script: every script element loads an external file", () => {
  const scripts = [...new JSDOM(html).window.document.querySelectorAll("script")];
  expect(scripts.length).toBeGreaterThan(0);
  for (const script of scripts) {
    expect(script.getAttribute("src"), "script element must carry src").toBeTruthy();
    expect((script.textContent ?? "").trim(), "script element must be empty").toBe("");
  }
  // No inline event handlers either — they are script execution under CSP.
  expect(html).not.toMatch(/\son[a-z]+\s*=/i);
});

it("the theme bootstrap is external, synchronous, and reads the stored theme", () => {
  expect(html).toMatch(/<script src="\/theme-init\.js"><\/script>/);
  // defer/async would let the first paint happen before the theme is applied.
  expect(html).not.toMatch(/<script[^>]*(defer|async)[^>]*src="\/theme-init\.js"/);
  const bootstrap = read("public/theme-init.js");
  expect(bootstrap).toContain('localStorage.getItem("hkbus.theme")');
  expect(bootstrap).toContain("document.documentElement.dataset.theme");
});

it("a JavaScript-disabled browser is told what it needs, in both languages", () => {
  const noscript = html.match(/<noscript>([\s\S]*?)<\/noscript>/)?.[1] ?? "";
  expect(noscript).toContain("HKETA needs JavaScript");
  expect(noscript).toContain("HKETA 需要 JavaScript");
  expect(noscript).toContain('lang="zh-Hant-HK"');
});

it("the asset-layer headers mirror the Worker wrapper", () => {
  const headers = read("public/_headers");
  expect(headers).toContain("X-Content-Type-Options: nosniff");
  expect(headers).toContain("Referrer-Policy: strict-origin-when-cross-origin");
  expect(headers).toContain(
    "Permissions-Policy: geolocation=(self), camera=(), microphone=(), payment=(), usb=()",
  );
  expect(headers).toContain("Strict-Transport-Security: max-age=31536000; includeSubDomains");
  // The theme bootstrap may be cached briefly, never immutably under a stable name.
  expect(headers).toMatch(/\/theme-init\.js\n\s+Cache-Control: public, max-age=3600/);
});
