import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { MESSAGES, patternNote, translate, type MessageKey } from "@hkbus/core";
import { DataLoadError, describeLoadError, getStaticJson } from "../src/api.js";

const read = (path: string) =>
  JSON.parse(readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8"));
const catalogue = read("data/routes.index.json");
const directory = read("data/stops.index.json");
const metadata = read("data/nlb-patterns.json");
const tc = (key: MessageKey, vars?: Record<string, string | number>) => translate("tc", key, vars);
afterEach(() => vi.unstubAllGlobals());

it("all shipped stops, termini, descriptions and service-pattern wording have Traditional Chinese counterparts", () => {
  for (const stop of directory.stops)
    expect(stop.n[1]?.trim(), `${stop.o}:${stop.id}`).toBeTruthy();
  for (const row of [...catalogue.routes, ...directory.gmbRoutes, ...directory.nlbJourneys]) {
    const id = `${row.o ?? "directory"}:${row.code}:${row.rid ?? row.routeId ?? ""}`;
    for (const field of ["orig", "dest", "desc"])
      if (row[field]?.[0]?.trim()) expect(row[field][1]?.trim(), `${id}:${field}`).toBeTruthy();
    for (const pattern of row.patterns ?? []) {
      expect(pattern.noteTc?.trim(), `${id}:${pattern.note}`).toBeTruthy();
      expect(patternNote(pattern, "tc")).toBe(pattern.noteTc.trim());
      expect(pattern.noteTc).toMatch(/[\u3400-\u9fff]/);
    }
  }
  for (const [id, journey] of Object.entries(metadata.journeys) as [string, any][]) {
    if (journey.serviceNote?.en) expect(journey.serviceNote.tc?.trim(), id).toBeTruthy();
    for (const pattern of journey.patterns)
      expect(pattern.noteTc?.trim(), `${id}:${pattern.note}`).toBeTruthy();
  }
});

it("both installation manifests provide the matching localized description without changing app identity or icons", () => {
  const en = read("apps/web/public/manifest.webmanifest");
  const tcManifest = read("apps/web/public/manifest-tc.webmanifest");
  expect(en.lang).toBe("en-HK");
  expect(tcManifest.lang).toBe("zh-Hant-HK");
  expect(en.description).toBe(MESSAGES["app.description"].en);
  expect(tcManifest.description).toBe(MESSAGES["app.description"].tc);
  expect({ ...en, lang: tcManifest.lang, description: tcManifest.description }).toEqual(tcManifest);
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const descriptionTag = html.match(/<meta\b(?=[^>]*\bname=["']description["'])[^>]*>/is)?.[0];
  expect(descriptionTag).toBeDefined();
  expect(descriptionTag?.replace(/\s+/g, " ")).toContain(`content="${en.description}"`);
});

it.each([
  ["offline", () => Promise.reject(new Error("network_fault_code")), "檢查網絡連線"],
  ["http", () => Promise.resolve(new Response("", { status: 404 })), "請稍後再試"],
  [
    "html",
    () =>
      Promise.resolve(new Response("<html></html>", { headers: { "content-type": "text/html" } })),
    "請稍後再試",
  ],
  [
    "json",
    () =>
      Promise.resolve(
        new Response("invalid-json", { headers: { "content-type": "application/json" } }),
      ),
    "請稍後再試",
  ],
] as const)(
  "localizes a simple next step for %s data failures",
  async (_kind, response, wording) => {
    vi.stubGlobal("fetch", vi.fn(response));
    let caught: unknown;
    try {
      await getStaticJson("/data/stops.index.json");
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(DataLoadError);
    const shown = describeLoadError(caught, tc);
    expect(shown.message).toMatch(/[\u3400-\u9fff]/);
    expect(shown.detail).toContain(wording);
    expect(shown.detail).not.toMatch(/HTTP|JSON|\/data\/|sandbox|deploy/i);
  },
);

it("unexpected technical errors show a friendly message, not diagnostics", () => {
  const err = new Error("untranslated_external_diagnostic");
  const shown = describeLoadError(err, tc);
  expect(shown.message).toBe(MESSAGES["error.data"].tc);
  expect(shown.detail).toBe(MESSAGES["error.noDetail"].tc);
  expect(shown.detail).not.toContain(err.message);
  const untranslated = describeLoadError(err);
  expect(untranslated.detail).not.toContain(err.stack ?? err.name);
});

it("public interface copy avoids development-only implementation terms", () => {
  const values = Object.values(MESSAGES).flatMap((message) => [message.en, message.tc]);
  const publicCopy = values.join(" ");
  expect(publicCopy).not.toMatch(
    /\b(?:HTTP|JSON|GTFS|API|sandboxed|deployment|npm|cache|cached|feed|directory|poles)\b/i,
  );
  expect(MESSAGES["app.footer"].en).toContain("unofficial app");
  expect(Object.keys(MESSAGES).some((key) => key.startsWith("stop.gtfs"))).toBe(false);
  expect(MESSAGES["app.build"].en).toBe("Build {version}");
  expect(MESSAGES["app.build"].tc).toBe("版本 {version}");
  expect("app.loadingDirectory" in MESSAGES).toBe(false);
});
