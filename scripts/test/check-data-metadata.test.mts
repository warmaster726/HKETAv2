import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

// Exercise the real report path so timestamp-field changes cannot silently weaken the age gate.
test("data check recognizes capturedAt and clearly reports artifacts with no age metadata", () => {
  const output = execFileSync(process.execPath, ["--import", "tsx", "scripts/check-data.mts"], {
    cwd: ROOT,
    encoding: "utf8",
  });

  const gapFill = JSON.parse(
    readFileSync(join(ROOT, "data/kmb-getschedule-gap-fills.json"), "utf8"),
  ) as {
    capturedAt: string;
  };
  const captureDay = new Date(gapFill.capturedAt).toISOString().slice(0, 10);
  assert.match(output, new RegExp(`data/kmb-getschedule-gap-fills[.]json .*dated ${captureDay}`));
  assert.match(output, /data\/rail-stations\.index\.json .*no build date recorded/);
});
