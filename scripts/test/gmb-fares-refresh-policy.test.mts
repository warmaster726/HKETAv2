import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import test from "node:test";
import { gmbFaresRefreshOptions } from "../lib/gmb-fares-refresh-policy.mts";

const ROOT = new URL("../../", import.meta.url).pathname;
const FARE_FILE = join(ROOT, "data/gmb-fares.json");
const sha256 = (file: string): string =>
  createHash("sha256").update(readFileSync(file)).digest("hex");

test("scheduled non-due builds retain the last validated fare artefact", () => {
  assert.deepEqual(gmbFaresRefreshOptions("false"), { skip: true, refresh: false });
});

test("a scheduled skip refuses to continue when the validated artifact is missing", () => {
  assert.throws(
    () => gmbFaresRefreshOptions("false", [], false),
    /Cannot skip.*data\/gmb-fares\.json is missing/,
  );
  assert.deepEqual(gmbFaresRefreshOptions("false", ["--refresh"], false), {
    skip: false,
    refresh: true,
  });
});

test("scheduled due builds force a fresh TD XML read", () => {
  assert.deepEqual(gmbFaresRefreshOptions("true"), { skip: false, refresh: true });
});

test("manual refresh flags override the scheduled skip", () => {
  assert.deepEqual(gmbFaresRefreshOptions("false", ["--refresh"]), { skip: false, refresh: true });
  assert.deepEqual(gmbFaresRefreshOptions("false", ["--refresh-gmb-xml"]), {
    skip: false,
    refresh: true,
  });
});

test("ordinary local builds preserve the existing refresh behavior", () => {
  assert.deepEqual(gmbFaresRefreshOptions(undefined), { skip: false, refresh: false });
});

test("a scheduled non-due build exits before reading XML or changing the committed artifact", () => {
  const before = sha256(FARE_FILE);
  const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/build-gmb-fares.mts"], {
    cwd: ROOT,
    env: { ...process.env, GMB_FARES_REFRESH: "false" },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /GMB fares are not due; retaining the last validated/);
  assert.equal(
    sha256(FARE_FILE),
    before,
    "a skipped run must not rewrite the committed fare artifact",
  );
});
