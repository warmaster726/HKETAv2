import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import test from "node:test";
import { ctbFaresRefreshOptions } from "../lib/ctb-fares-refresh-policy.mts";

const ROOT = new URL("../../", import.meta.url).pathname;
const FARE_FILE = join(ROOT, "data/ctb-fares.json");
const HKBUS_CACHE = join(ROOT, ".cache/hkbus");
const sha256 = (file: string): string =>
  createHash("sha256").update(readFileSync(file)).digest("hex");

test("open-data workflow builds retain the committed Citybus fare artefact", () => {
  assert.deepEqual(ctbFaresRefreshOptions("false"), { skip: true, refresh: false });
});

test("a disabled Citybus fare refresh fails closed when the committed artifact is missing", () => {
  assert.throws(
    () => ctbFaresRefreshOptions("false", [], false),
    /Cannot skip.*data\/ctb-fares\.json is missing/,
  );
  assert.deepEqual(ctbFaresRefreshOptions("false", ["--refresh"], false), {
    skip: false,
    refresh: true,
  });
});

test("explicit refresh overrides a disabled Citybus fare refresh", () => {
  assert.deepEqual(ctbFaresRefreshOptions("false", ["--refresh"]), {
    skip: false,
    refresh: true,
  });
  assert.deepEqual(ctbFaresRefreshOptions("true"), { skip: false, refresh: true });
});

test("ordinary local builds preserve the existing Citybus fare refresh behavior", () => {
  assert.deepEqual(ctbFaresRefreshOptions(undefined), { skip: false, refresh: false });
});

test("a disabled run exits before creating .cache/hkbus or rewriting data/ctb-fares.json", () => {
  const before = sha256(FARE_FILE);
  const hadCache = existsSync(HKBUS_CACHE);
  const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/build-ctb-fares.mts"], {
    cwd: ROOT,
    env: { ...process.env, CTB_FARES_REFRESH: "false" },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Citybus hkbus fare refresh is disabled; retaining/);
  assert.equal(
    sha256(FARE_FILE),
    before,
    "a skipped run must not rewrite the committed Citybus fare artifact",
  );
  if (!hadCache) {
    assert.equal(
      existsSync(HKBUS_CACHE),
      false,
      "a skipped run must not recreate the excluded .cache/hkbus directory",
    );
  }
});
