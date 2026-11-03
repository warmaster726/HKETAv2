#!/usr/bin/env node
/**
 * Are the data files we ship still something we could rebuild?
 *
 * The app cannot tell a stale file from a fresh one: a fare table from March renders exactly
 * like a fare table from this morning. So the check is about provenance rather than content —
 * every file under `data/` has to be named in docs/data-sources.md, the command that renames
 * it has to be a real script in package.json, and the file has to record when it was built.
 *
 * Usage:
 *   node scripts/check-data.mjs           report only, exit 1 on a missing row
 *   node scripts/check-data.mjs --strict  also fail on a file older than a year
 */

import { readFileSync, statSync } from "node:fs";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DOC = join(ROOT, "docs", "data-sources.md");
const DATA = join(ROOT, "data");
const strict = process.argv.includes("--strict");

const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const doc = existsSyncSafe(DOC) ? readFileSync(DOC, "utf8") : "";

function existsSyncSafe(path) {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}

/** The date a file says it was built, whichever field it uses. */
function builtAt(path) {
  try {
    const raw = JSON.parse(readFileSync(path, "utf8"));
    const stamp = raw.generatedAt ?? raw.tdBuiltAt ?? raw.source?.fetchedAt ?? null;
    if (!stamp) return null;
    const at = new Date(stamp);
    return Number.isNaN(at.getTime()) ? null : at;
  } catch {
    return null;
  }
}

const rows = [];
let failures = 0;

for (const name of readdirSync(DATA).sort()) {
  const path = join(DATA, name);
  const size = statSync(path).size;
  const documented = doc.includes(`data/${name}`);
  const at = builtAt(path);
  const days = at ? Math.floor((Date.now() - at.getTime()) / 86_400_000) : null;

  if (!documented) {
    failures += 1;
    rows.push(`✗ data/${name} — not named in docs/data-sources.md`);
    continue;
  }
  if (!at) {
    rows.push(`· data/${name} — ${(size / 1024).toFixed(0)} kB, no build date recorded`);
  } else {
    rows.push(`· data/${name} — ${(size / 1024).toFixed(0)} kB, built ${at.toISOString().slice(0, 10)} (${days} days ago)`);
    if (strict && days > 365) {
      failures += 1;
      rows.push(`  ✗ older than a year`);
    }
  }
}

// Every `npm run x` the page promises has to exist, or the page is a wish rather than a
// procedure.
const commands = [...doc.matchAll(/npm run ([a-z:-]+)/g)].map((m) => m[1]);
const known = new Set(Object.keys(pkg.scripts ?? {}));
for (const command of [...new Set(commands)].sort()) {
  if (!known.has(command)) {
    failures += 1;
    rows.push(`✗ npm run ${command} — documented in docs/data-sources.md, missing from package.json`);
  }
}

console.log(rows.join("\n"));
console.log(
  failures === 0
    ? `\n✔ ${commands.length} documented commands, every data file accounted for`
    : `\n✗ ${failures} problem${failures === 1 ? "" : "s"}`,
);
process.exit(failures === 0 ? 0 : 1);
