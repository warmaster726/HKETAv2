#!/usr/bin/env node
/**
 * Turn the mobile-site census into the catalogue's build input.
 *
 * `npm run variants:ctb -- --all` writes what the operator's mobile site answers, one number
 * at a time, into `.cache/ctb-mobile/variants.json` — a verbose cache with the fields it was
 * convenient to scrape. `data/ctb-variants.json` is the file the build reads, and this is the
 * step between them: same journeys, in a shape the repository can carry.
 *
 *   npm run variants:build            # cache → data/ctb-variants.json
 *   npm run variants:build -- --check # report what a rebuild would change, write nothing
 *
 * The shape is a tuple per stop — `[id, adult, child, elderly]` — rather than an object with
 * named fields. The same data written out by name is 743 kB; as tuples it is 194 kB and 19 kB
 * gzipped, which is what makes it reasonable to commit a file describing 400 bus numbers.
 *
 * Nothing is dropped here that the build needs: 正常路線 journeys are kept (the build uses
 * them for the ordinary row and for the audit), and so are the 臨時 diversions (the build
 * holds them back, but the decision belongs there, where it is tested, not here).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import type {
  CtbVariantJourney,
  CtbVariantStop,
  CtbVariantsFile,
  FareStopTuple,
} from "./lib/data-types.mts";
import { stripAppendedTranslation } from "./lib/journey-labels.mts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CACHE = join(ROOT, ".cache", "ctb-mobile", "variants.json");
const OUT = join(ROOT, "data", "ctb-variants.json");

const check = process.argv.includes("--check");

if (!existsSync(CACHE)) {
  console.error(
    "✖ .cache/ctb-mobile/variants.json is missing — run `npm run variants:ctb -- --all`",
  );
  process.exit(3);
}

const cache = JSON.parse(readFileSync(CACHE, "utf8")) as {
  numbers?: Record<string, unknown>;
  refreshErrors?: Record<string, string>;
  nameErrors?: Record<string, string>;
};
const unresolved = [
  ...Object.keys(cache.refreshErrors ?? {}),
  ...Object.keys(cache.nameErrors ?? {}),
];
if (unresolved.length > 0) {
  console.error(
    `✖ refusing to build from an incomplete Citybus mobile census: ${[...new Set(unresolved)]
      .slice(0, 20)
      .join(" ")}. Resume \`npm run variants:ctb -- --all --require-complete\` first.`,
  );
  process.exit(1);
}
const numbers: Record<string, CtbVariantJourney[]> = {};
let journeys = 0;
let stops = 0;
let skipped: string[] = [];

for (const code of Object.keys(cache.numbers ?? {}).sort(byBusNumber)) {
  const rows = cache.numbers?.[code];
  // A number the fetch could not read is recorded as `{error}`; it is not a number with no
  // variants, and writing it as an empty list would claim exactly that.
  if (!Array.isArray(rows)) {
    skipped.push(code);
    continue;
  }
  const list: CtbVariantJourney[] = [];
  for (const journey of rows) {
    if (journey.dir !== "I" && journey.dir !== "O") continue;
    const stopsOf: FareStopTuple[] = ((journey.stops ?? []) as CtbVariantStop[]).map((stop) => {
      const id = String(stop.id ?? stop[0] ?? "");
      const adult = num(stop.adult ?? stop[1]);
      const child = num(stop.child ?? stop[2]);
      const elderly = num(stop.elderly ?? stop[3]);
      return [id, adult, child, elderly];
    });
    if (stopsOf.length === 0) continue;
    list.push({
      key: String(journey.key ?? ""),
      name: stripAppendedTranslation(String(journey.name ?? ""), cleanName(journey.nameEn)),
      // The operator's name for this journey in English, which is the only description of a
      // pattern the operator writes. Null when the English list did not mention the journey —
      // the build then says nothing about it rather than translating the Chinese one itself.
      nameEn: cleanName(journey.nameEn),
      dir: journey.dir as "I" | "O",
      stops: stopsOf,
    });
  }
  if (list.length === 0) continue;
  // Stable order, so a rebuild of the same cache writes the same file byte for byte.
  list.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.dir < b.dir ? -1 : 1));
  numbers[code] = list;
  journeys += list.length;
  stops += list.reduce((sum, journey) => sum + journey.stops.length, 0);
}

const out: CtbVariantsFile = {
  version: 1,
  generatedAt: new Date().toISOString(),
  source:
    "https://mobile.citybus.com.hk/nwp3/ — routesearch.php → getvariance.php → getstopinroute.php",
  note:
    "Every journey the operator publishes for a Citybus number, with its stops, the " +
    "adult/child/elderly fare to board at each, and the operator's own name for the journey " +
    "in each language: stops are [id, adult, child, elderly]. " +
    "Built by `npm run variants:build` from `.cache/ctb-mobile/variants.json`, which " +
    "`npm run variants:ctb -- --all` fills. See docs/citybus-mobile-api.md.",
  numbers,
};

const bytes = Buffer.byteLength(JSON.stringify(out));
const gz = gzipSync(Buffer.from(JSON.stringify(out))).length;
const summary =
  `${Object.keys(numbers).length} numbers, ${journeys} journeys, ${stops} stop entries, ` +
  `${(bytes / 1024).toFixed(0)} kB / ${Number((gz / 1024).toFixed(3))} kB gzipped`;

/** Bus numbers sort as numbers first, then as text: 1, 2, 10, 11A, 101. */
function byBusNumber(a: string, b: string): number {
  const na = Number.parseInt(a, 10);
  const nb = Number.parseInt(b, 10);
  const aNum = Number.isFinite(na) && String(na) === a.replace(/[^0-9].*$/, "");
  const bNum = Number.isFinite(nb) && String(nb) === b.replace(/[^0-9].*$/, "");
  if (aNum && bNum && a !== b) {
    if (na !== nb) return na - nb;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The operator's English sentence, tidied to what it means.
 *
 * Two tokens in these strings are the site's encoding rather than the operator's wording:
 * `~AND~` for "&" and `~SQ~` for an apostrophe. The fragment is pasted into HTML attributes,
 * so neither character can travel as itself, and both are all over the journey names —
 * "Sun~AND~PH Routeing", "Cape D~SQ~Aguilar", 64 of the 946 names between them. They are
 * undone here and nowhere else: everything else is printed verbatim, including the
 * operator's own spelling, its abbreviations and its capitalisation. A double space where a
 * run of markup used to be is collapsed, because it is an artefact of the encoding too.
 */
function cleanName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/~AND~/g, " & ").replace(/~SQ~/g, "'").replace(/\s+/g, " ").trim();
  return text || null;
}

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
  return Number.isFinite(n) ? Math.round(n * 10) / 10 : 0;
}

if (check) {
  const current = existsSync(OUT)
    ? (JSON.parse(readFileSync(OUT, "utf8")) as { numbers?: Record<string, CtbVariantJourney[]> })
    : null;
  const onDisk = current
    ? `${Object.keys(current.numbers ?? {}).length} numbers, ${Object.values(
        current.numbers ?? {},
      ).reduce((sum, list) => sum + list.length, 0)} journeys`
    : "nothing";
  console.log(`data/ctb-variants.json now: ${onDisk}`);
  console.log(`what the cache holds: ${summary}`);
  process.exit(0);
}

if (skipped.length > 0) {
  console.error(
    `✖ refusing to write an incomplete Citybus census: ${skipped.length} number(s) failed ` +
      `(${skipped.slice(0, 20).join(" ")}${skipped.length > 20 ? " …" : ""}). ` +
      "Resume `npm run variants:ctb -- --all --require-complete` first.",
  );
  process.exit(1);
}

writeFileSync(OUT, JSON.stringify(out));
console.log(`✔ data/ctb-variants.json — ${summary}`);
console.log(
  "  next: tsx scripts/build-stop-index.mts --routes-only, then npm run audit:ctb-standard",
);
