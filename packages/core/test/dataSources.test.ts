import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Every data file has to be refreshenable, and this is the test that keeps it true.
 *
 * The app cannot tell a stale fare table from a fresh one, so the only thing standing between
 * "the prices are old" and "the prices are still correct" is a documented, runnable rebuild
 * path. A file added without one is data nobody can update — which is exactly how the Citybus
 * fares drifted two years out of date. So: every file under `data/` must be named in
 * docs/data-sources.md, every `npm run …` that page promises must exist in package.json, and
 * every script those commands point at must be on disk.
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const DOC = join(ROOT, "docs", "data-sources.md");
const DATA = join(ROOT, "data");
const doc = existsSync(DOC) ? readFileSync(DOC, "utf8") : "";
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
  scripts: Record<string, string>;
};

test("the data page exists and names every file we ship", () => {
  assert.ok(doc.length > 500, "docs/data-sources.md is missing or empty");
  const files = existsSync(DATA) ? readdirSync(DATA).filter((name) => name.endsWith(".json")) : [];
  assert.ok(files.length >= 5, `expected the data files, found ${files.length}`);
  for (const file of files) {
    assert.ok(
      doc.includes(`data/${file}`),
      `data/${file} has no row in docs/data-sources.md — nothing documents how to rebuild it`,
    );
  }
});

test("every command the data page promises is a real script", () => {
  const commands = [...doc.matchAll(/npm run ([a-z:-]+)/g)]
    .map((m) => m[1])
    .filter((name): name is string => typeof name === "string");
  assert.ok(commands.length >= 8, `expected the refresh chain, found ${commands.length} commands`);
  for (const command of new Set(commands)) {
    assert.ok(
      pkg.scripts[command],
      `docs/data-sources.md names \`npm run ${command}\`, which does not exist`,
    );
  }
});

test("every script the commands point at is on disk", () => {
  for (const [name, command] of Object.entries(pkg.scripts)) {
    const match = command.match(/\b(scripts\/[\w./-]+\.m?[jt]s)\b/);
    const script = match?.[1];
    if (!script || script.includes("*")) continue;
    assert.ok(existsSync(join(ROOT, script)), `npm run ${name} runs ${script}, which is not there`);
  }
});

test("the refresh chain runs in order", () => {
  // Expand one npm-script indirection so the canonical build chain has a single definition.
  const expand = (name: string, seen = new Set<string>()): string => {
    if (seen.has(name)) return "";
    const nextSeen = new Set(seen).add(name);
    return (pkg.scripts[name] ?? "").replace(/npm run ([a-z:-]+)/g, (command, child: string) =>
      pkg.scripts[child] ? `${command} ${expand(child, nextSeen)}` : command,
    );
  };
  // Each step reads the artefact written before it. The catalogue must be rebuilt from refreshed
  // operator stop/fare data before either GTFS crosswalk validates its native stop lists.
  const chain = expand("data:refresh");
  // The two GTFS builders refresh and attach profiles after the searchable catalogue rebuild.
  // The full Citybus stop crawl remains the deliberately separate `npm run refresh:data` slow path.
  const order = [
    "fares:ctb",
    "fares:index",
    "fares:stops",
    "data:routes",
    "gtfs:schedules",
    "gtfs:ctb-schedules",
  ].map((name) => chain.indexOf(`npm run ${name}`));
  for (const check of ["data:check", "audit:routes"]) {
    assert.ok(
      chain.indexOf(`npm run ${check}`) > (order.at(-1) ?? -1),
      `data:refresh does not end with \`npm run ${check}\`, so it can leave the data unchecked`,
    );
  }
  assert.ok(chain.includes("data:refresh") === false, "the chain should not call itself");
  for (let i = 1; i < order.length; i += 1) {
    const previous = order[i - 1] ?? -1;
    const current = order[i] ?? -1;
    assert.ok(previous !== -1 && current > previous, `data:refresh runs step ${i + 1} too early`);
  }
});
