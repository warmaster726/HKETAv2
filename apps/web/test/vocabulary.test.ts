import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, relative } from "node:path";
import { test } from "vitest";
import { MESSAGES, type GmbRegion } from "@hkbus/core";
import type { MarkReason } from "../src/lineLabels.js";

/**
 * The words and the vocabulary, checked against the code that is actually there.
 *
 * `translations.test.ts` asks whether a key the app uses exists and speaks both languages. This
 * file asks the opposite question, which nothing asked before: is a key the table still carries
 * one the app uses — and is a name the code no longer has really gone from the code?
 *
 * Both questions matter most right after a simplification. Round 69 replaced the app's four
 * parallel "is this bus special" answers (and the fifth, `specialVerdict`) with one producer, and
 * a leftover call to any of them would be a second owner growing back; the strings they used to
 * print are dead the same way.
 */

const WEB_SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
const REPO = join(WEB_SRC, "..", "..", "..");

function sources(dir: string): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sources(path));
    else if (/\.tsx?$/.test(name)) out.push({ path, text: readFileSync(path, "utf8") });
  }
  return out;
}

/** Comments talk about the code; only code counts as a use. */
function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

const appFiles = sources(WEB_SRC).map((file) => ({ ...file, text: withoutComments(file.text) }));
const packageFiles = sources(join(REPO, "packages"))
  // The message table itself is not a caller: it spells every key out, which would make the
  // reverse check below pass for any key at all.
  .filter((file) => /\/src\//.test(file.path) && !/\/i18n\.ts$/.test(file.path))
  .map((file) => ({ ...file, text: withoutComments(file.text) }));

test("no source names a function or type that was removed", () => {
  /*
   * Each of these was deleted in round 69, with the rule it duplicated. A reference would be a
   * compile error in TypeScript — but only if the referring file is still typechecked, and a
   * comment or a string would silently survive. The list is written out so that re-adding one of
   * the names is a deliberate act with a test to change.
   */
  const removed = [
    // the app's four parallel answers to "is this bus special?"
    "patternMark",
    "patternViolet",
    "departureViolet",
    "feedHighlights",
    // the tags those answers printed
    "SpecialTag",
    "SpecialWords",
    "RemarkMessages",
    "VariantTag",
    // the fifth answer, with its own four reasons
    "specialVerdict",
    "patternIsSpecial",
    "SpecialReason",
    "SpecialVerdict",
  ];

  const found: string[] = [];
  for (const file of [...appFiles, ...packageFiles]) {
    for (const name of removed) {
      // `PatternMark` is not `patternMark`; word boundaries keep the two apart.
      if (new RegExp(`\\b${name}\\b`).test(file.text)) {
        found.push(`${relative(REPO, file.path)}: ${name}`);
      }
    }
  }
  assert.deepEqual(found, []);
});

test("every message key is one the app asks for", () => {
  /*
   * The table is the app's whole vocabulary, so a key nothing asks for is a sentence that was
   * left behind — a label that moved, or a screen that was deleted. Four went in round 69
   * (`special.trip`, `special.departure`, `stop.normalRun`, `route.pattern`) and thirteen more
   * were found by this test when it was written, unused since earlier rounds.
   *
   * Three families are asked for by template, so they are listed by shape rather than by use:
   * `operator.<CODE>.short` (the short operator name), `mark.<reason>` (the attribute a violet
   * pill names) and `region.<REGION>` (the minibus region). Everything else must appear in the
   * code, in either language, as a literal.
   */
  const dynamic: RegExp[] = [/^operator\.[A-Z]+\.short$/, /^mark\./, /^region\./];
  /*
   * A key counts as asked for when the code spells it out, wherever it does so. That is broader
   * than "inside a `t(...)` call" on purpose: this app also carries keys as values — a fetch
   * error is thrown with its message key (`new DataLoadError(…, "error.http")`), and the default
   * location stores `label: "location.central"` to translate at render. A key nothing spells out
   * at all is the one that is dead, and that is what this catches.
   */
  const known = new Set(Object.keys(MESSAGES));
  const asked = new Set<string>();
  for (const file of [...appFiles, ...packageFiles]) {
    for (const literal of file.text.matchAll(/"([A-Za-z][\w.]*)"/g)) {
      if (known.has(literal[1]!)) asked.add(literal[1]!);
    }
  }
  assert.ok(asked.size > 100, `expected the app to ask for its vocabulary, found ${asked.size}`);

  const unused = Object.keys(MESSAGES).filter(
    (key) => !asked.has(key) && !dynamic.some((shape) => shape.test(key)),
  );
  assert.deepEqual(unused, [], "message keys nothing asks for");
});

test("no mark prints the name of the feed its words came from", () => {
  /*
   * A pill is a sparkle and the operator's own words — "Special trip 3", "Alternate route",
   * "Last bus". It used to print a word in front of them naming the attribute: "Service" for a
   * KMB service type, "Pattern" for a Citybus variant, "Note" for a remark. That word said which
   * feed the words came from, which is this app's bookkeeping and not the rider's business, and
   * it was the only thing on the pill that changed when the same bus came from the other
   * company. `MarkContents` prints `mark.text` alone, so no `mark.` string may come back — the
   * unused-keys test above would flag one that did.
   */
  const reasons: MarkReason[] = ["service", "pattern", "departure"];
  for (const reason of reasons) {
    assert.equal(
      MESSAGES[`mark.${reason}` as keyof typeof MESSAGES],
      undefined,
      `a mark names itself; "mark.${reason}" would put a word in front of its own text`,
    );
  }
});
test("every minibus region the catalogue publishes has a name", () => {
  // Same join as the marks: `translate(lang, \`region.${service.region}\`)`, built at runtime.
  const regions: GmbRegion[] = ["HKI", "KLN", "NT"];
  for (const region of regions) {
    const entry = MESSAGES[`region.${region}` as keyof typeof MESSAGES];
    assert.ok(entry, `region.${region} is missing`);
    assert.ok(entry.en.trim() && entry.tc.trim(), `region.${region} is not in both languages`);
    // The department's own wording is 專線小巴; "Minibus" alone named no place, which is why
    // the region was added.
    assert.match(entry.tc, /專線小巴/, `region.${region} does not name the minibus region`);
  }
});
