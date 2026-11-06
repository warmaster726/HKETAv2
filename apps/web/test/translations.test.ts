import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, relative } from "node:path";
import { test } from "vitest";
import { MESSAGES } from "@hkbus/core";

/**
 * Both languages, everywhere a label shows.
 *
 * The app is bilingual by rule: English and Traditional Chinese wherever the interface says
 * something. The message table is checked in `@hkbus/core` (both halves present, same holes,
 * the Chinese is not a copy of the English, no Simplified characters). What that cannot see is
 * the places a string *escapes* the table — a key spelled wrong, an `aria-label` written inline,
 * a sentence typed straight into the JSX. Those are checked here, by reading the source.
 *
 * The one thing a file cannot tell us is whether a Chinese sentence is good Chinese; that is a
 * reading job, and `docs/i18n.md` records where to look.
 */

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "src");

function sources(dir = SRC): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sources(path));
    else if (/\.tsx?$/.test(name)) out.push({ path, text: readFileSync(path, "utf8") });
  }
  return out;
}

/** Comments talk about the code; only the code itself is on screen. */
function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

const files = sources();

test("every message key the app asks for exists", () => {
  // A wrong key prints as the key itself — in both languages, which is worse than a
  // translation missing in one. The key set is the table's, not a second list.
  const known = new Set(Object.keys(MESSAGES));
  const unknown: string[] = [];
  let asked = 0;
  for (const { path, text } of files) {
    for (const match of withoutComments(text).matchAll(
      /(?:\bt\(|translate\(\s*(?:lang|"en"|"tc")\s*,)\s*"([A-Za-z][\w.]*)"/g,
    )) {
      asked += 1;
      if (!known.has(match[1]!)) unknown.push(`${relative(SRC, path)}: ${match[1]}`);
    }
  }
  assert.ok(asked > 100, `expected the app to ask for the whole vocabulary, found ${asked} calls`);
  assert.deepEqual(unknown, []);
});

test("no label is written inline where the table should speak", () => {
  // `aria-label="Close"` is a label: it is read aloud, in one language, to a Chinese user.
  // Anything of that kind has to be an expression, so it can come from the table.
  const inline: string[] = [];
  for (const { path, text } of files) {
    const code = withoutComments(text);
    for (const match of code.matchAll(
      /\b(aria-label|placeholder|title|alt|aria-description)="([^"{]*[A-Za-z][^"{]*)"/g,
    )) {
      inline.push(`${relative(SRC, path)}: ${match[1]}="${match[2]!.trim()}"`);
    }
  }
  assert.deepEqual(inline, []);
});

test("Chinese lives in the table and in detection, nowhere else", () => {
  // No exceptions in the app: the message table is the only place Chinese is written. Units are
  // not a case — `m` and `km` are printed in both languages, as Hong Kong's own signs do. (The
  // one Chinese literal that is matched rather than printed, the 循環 that marks a loop, is in
  // `@hkbus/domain`, which this test does not read.)
  const allowed: RegExp[] = [];
  const allowedLines: RegExp[] = [];
  const cjk = /[\u4e00-\u9fff]/;
  const found: string[] = [];
  for (const { path, text } of files) {
    const name = relative(SRC, path).split(/[\\/]/).pop()!;
    if (allowed.some((pattern) => pattern.test(name))) continue;
    withoutComments(text)
      .split("\n")
      .forEach((line, i) => {
        if (cjk.test(line) && !allowedLines.some((ok) => ok.test(line))) {
          found.push(`${relative(SRC, path)}:${i + 1}: ${line.trim()}`);
        }
      });
  }
  assert.deepEqual(found, []);
});

test("English does not live in the JSX as text either", () => {
  // A word typed between tags never reaches the table. Class names, keys and units are not
  // text nodes, so only a run of two or more words is treated as a sentence.
  const found: string[] = [];
  for (const { path, text } of files) {
    withoutComments(text)
      .split("\n")
      .forEach((line, i) => {
        for (const match of line.matchAll(/>\s*([A-Za-z][^<>{}\n]*?)\s*</g)) {
          const phrase = match[1]!.trim();
          // Code that happens to sit between two angle brackets is not a sentence: a phrase
          // here is words, punctuation and the odd dash, and nothing that closes a statement.
          const looksLikeCode = /[(){}\[\]=;]|\|\||&&|\?\?|=>/.test(phrase);
          if (!looksLikeCode && /\s/.test(phrase) && /[a-z]/.test(phrase)) {
            found.push(`${relative(SRC, path)}:${i + 1}: ${phrase}`);
          }
        }
      });
  }
  assert.deepEqual(found, []);
});
