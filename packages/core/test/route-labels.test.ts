import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expandRouteRow } from "../src/catalogue.js";
import { pickName } from "../src/i18n.js";
import { patternNote } from "../src/variants.js";
import type { RawRouteRow } from "../src/catalogue.js";
import type { RouteEntry } from "../src/types.js";

/**
 * The words on a variant row, in both languages, as the catalogue that ships writes them.
 *
 * Round 53 reported four things at once and they were the same fault: a Citybus row carried the
 * operator's timetable shorthand as its only label, in English, with the Chinese slot empty. In
 * 繁 mode that makes every alternate of a number read the same — CTB 9 shipped seven rows whose
 * labels were "Sun & PH Routeing (omit Cape D'Aguilar)" and "". The labels are now written by
 * `scripts/lib/journey-labels.mjs` at build time, so the assertions here read the *shipped*
 * file: a helper that works but was never run is exactly what a data test has to catch.
 *
 * Three claims, in the order a rider meets them:
 *
 *   the row has a name        every labelled row has its label in both languages
 *   the name is English       …and no label is still a timetable column ("Sun & PH", "omit")
 *   the row is a journey      no number lists the same stop sequence twice
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const raw = JSON.parse(readFileSync(join(ROOT, "data", "routes.index.json"), "utf8")) as {
  routes: RawRouteRow[];
};

const rows = raw.routes;
const entries = rows.map((row) => expandRouteRow(row));

/** The strings that are the operator's timetable, not a rider's words. */
const SHORTHAND = /\bSun\b|\bPH\b|routeing|\b(?:not )?omit\b|\bobserve\b|\b[Tt]erminat(?:e|ed)\b|\btermiate\b|\bDepatures\b|\bKTSP\b|^\[/;

const ctbOf = (code: string, dir: "O" | "I") =>
  entries.filter((e) => e.operator === "CTB" && e.code === code && e.direction === dir);

/* ------------------------------------------------------------------- both languages */

test("every labelled row carries its label in English and in Chinese", () => {
  const missing = entries
    .filter((e) => e.description && Boolean(e.description.en || e.description.tc))
    .filter((e) => !e.description?.en || !e.description?.tc)
    .map((e) => `${e.operator} ${e.code} ${e.direction} v${e.variant ?? "-"}: ${JSON.stringify(e.description)}`);
  assert.deepEqual(missing, [], "a label in one language only reads as untranslated in the other");
});

test("no label is still written in the operator's timetable shorthand", () => {
  const shorthand = entries
    .filter((e) => {
      const text = e.description?.en ?? "";
      return text !== "" && SHORTHAND.test(text);
    })
    .map((e) => `${e.operator} ${e.code}: ${e.description?.en}`);
  assert.deepEqual(shorthand, []);
});

test("a Citybus pattern remark says when the bus runs, in either language", () => {
  const patterns = entries.flatMap((e) => e.patterns ?? []);
  assert.ok(patterns.length > 0, "expected the Citybus pattern remarks");
  for (const pattern of patterns) {
    assert.ok(pattern.note.length > 0, "a pattern with no remark belongs in the row's absence");
    assert.ok(pattern.noteTc && pattern.noteTc.length > 0, `no Chinese for "${pattern.note}"`);
    // The Chinese is Chinese: a remark that fell through the vocabulary would keep its Latin.
    assert.ok(/[\u4e00-\u9fff]/.test(pattern.noteTc ?? ""), `"${pattern.noteTc}" is not Chinese`);
  }
});

test("patternNote follows the language on screen and never returns nothing", () => {
  const pattern = { note: "Express, Mon–Fri only, peak only", noteTc: "特快，只限星期一至五繁忙時間" };
  assert.equal(patternNote(pattern, "en"), "Express, Mon–Fri only, peak only");
  assert.equal(patternNote(pattern, "tc"), "特快，只限星期一至五繁忙時間");
  // A remark with no Chinese published: the English is shown rather than a blank line.
  assert.equal(patternNote({ note: "Circular" }, "tc"), "Circular");
  assert.equal(patternNote(undefined, "tc"), "");
});

/* ------------------------------------------------------------------- CTB 9, pinned */

test("CTB 9: every journey is named, and the default row is the journey it shows", () => {
  const outbound = ctbOf("9", "O");
  const inbound = ctbOf("9", "I");

  // Four outbound journeys and three inbound: the operator's own list, one row each.
  assert.equal(outbound.length, 4);
  assert.equal(inbound.length, 3);

  const labels = (list: RouteEntry[]) => list.map((e) => e.description?.tc ?? "");
  assert.deepEqual(labels(outbound), [
    "經鶴咀及大浪灣班次",
    "經鶴咀班次",
    "星期日及假日班次（不經鶴咀）",
    "星期日及假日經大浪灣班次（不經鶴咀）",
  ]);
  assert.deepEqual(labels(inbound), [
    "經大浪灣及鶴咀班次",
    "經鶴咀班次",
    "星期日及假日班次（不經鶴咀）",
  ]);

  // …and the English beside them, which used to be "Sun & PH Routeing (omit Cape D'Aguilar)".
  assert.deepEqual(
    outbound.map((e) => e.description?.en ?? ""),
    [
      "Via Cape D'Aguilar & Big Wave Bay",
      "Via Cape D'Aguilar",
      "Sundays & public holidays, not via Cape D'Aguilar",
      "Sundays & public holidays departure via Big Wave Bay (not via Cape D'Aguilar)",
    ],
  );

  // The plain row is the operator's 經鶴咀及大浪灣班次 — the journey whose stop list the feed
  // carries — so it is labelled, not left as an anonymous row beside three named ones.
  const plain = outbound.find((e) => e.variant === undefined);
  assert.equal(plain?.description?.tc, "經鶴咀及大浪灣班次");
});

test("CTB 9: no two rows are the same journey", () => {
  for (const dir of ["O", "I"] as const) {
    const lists = ctbOf("9", dir)
      .map((e) => e.stops?.join(",") ?? "")
      .filter(Boolean);
    assert.equal(new Set(lists).size, lists.length, `CTB 9 ${dir} lists a stop sequence twice`);
  }
});

/* ------------------------------------------------------------------- the whole catalogue */

test("no number lists the same stop sequence twice in one direction", () => {
  const groups = new Map<string, Set<string>>();
  const repeats: string[] = [];
  for (const entry of entries) {
    if (!entry.stops || entry.stops.length === 0) continue;
    const key = `${entry.operator}|${entry.code}|${entry.direction}`;
    const seen = groups.get(key) ?? new Set<string>();
    const signature = entry.stops.join(",");
    if (seen.has(signature)) repeats.push(`${key} v${entry.variant ?? "-"}`);
    seen.add(signature);
    groups.set(key, seen);
  }
  assert.deepEqual(repeats, [], "two rows a rider cannot tell apart is the listing error itself");
});

test("a Citybus variant the operator named is never left without its label", () => {
  const unnamed = entries
    .filter((e) => e.operator === "CTB" && e.variant !== undefined)
    .filter((e) => !e.description?.en && !e.description?.tc)
    .map((e) => `${e.code} ${e.direction} v${e.variant}`);
  // Six remain, from two numbers (A12, A22) whose journeys the operator's current list does not
  // enumerate at all: nothing is known about them, so nothing is printed. The list is pinned so
  // that a build which starts dropping labels is a test failure rather than a smaller number.
  assert.deepEqual(unnamed.sort(), [
    "A12 I v1",
    "A12 I v2",
    "A12 O v1",
    "A12 O v2",
    "A22 O v1",
    "A22 O v2",
  ]);
});

test("minibus descriptions use one word per kind of service", () => {
  const gmb = entries.filter((e) => e.operator === "GMB" && e.description?.en);
  const english = new Map<string, number>();
  for (const entry of gmb) {
    const label = entry.description?.en ?? "";
    // The class word is the head; a bracket qualifies it and is allowed to vary.
    const head = label.split(" (")[0] ?? label;
    english.set(head, (english.get(head) ?? 0) + 1);
  }
  // The feed says 短程班次 seven ways and 特別班次 six; a rider reads one word for each kind.
  for (const kind of ["Special departure", "Short working", "Supplementary service", "Overnight service"]) {
    assert.ok((english.get(kind) ?? 0) > 0, `no minibus row is labelled "${kind}"`);
  }
  for (const label of english.keys()) {
    assert.ok(!/short ?work/i.test(label) || label === "Short working", `"${label}" splits short workings`);
  }
});

/* ------------------------------------------------------------------ the language rule */

test("a Chinese-mode row is Chinese whatever language the rider typed", () => {
  /*
   * The rule round 53 asked for, at the level the app implements it: matching is language-
   * agnostic (a query matches any of the three name fields), and the *display* follows the
   * setting. So the same catalogue rows come back for "shek o" and for 石澳, and both render
   * in Chinese when the app is speaking Chinese.
   */
  const shekO = entries.filter((e) => e.code === "9" && e.operator === "CTB");
  assert.ok(shekO.length > 0);
  for (const entry of shekO) {
    const tcName = pickName(entry.destination, "tc");
    assert.ok(/[\u4e00-\u9fff]/.test(tcName), `${entry.code} shows "${tcName}" in Chinese mode`);
    const enName = pickName(entry.destination, "en");
    assert.ok(/[A-Za-z]/.test(enName), `${entry.code} shows "${enName}" in English mode`);
  }
  // And the label under the name follows the same rule.
  for (const entry of shekO) {
    assert.ok(/[\u4e00-\u9fff]/.test(pickName(entry.description, "tc")));
  }
});
