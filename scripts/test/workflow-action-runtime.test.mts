import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const workflows = new URL("../../.github/workflows/", import.meta.url);
const files = readdirSync(workflows).filter((file) => file.endsWith(".yml"));
const retiredNode20Action =
  /^\s*-\s*uses:\s*actions\/(?:checkout|setup-node|cache(?:\/(?:restore|save))?|upload-artifact|download-artifact)@v[1-4](?:\s|$)/m;

test("first-party workflow actions do not pin Node-20-era major releases", () => {
  for (const file of files) {
    const source = readFileSync(new URL(file, workflows), "utf8");
    assert.doesNotMatch(
      source,
      retiredNode20Action,
      `${file} contains an old first-party action major`,
    );
  }
});

test("artifact upload and download stay on Node 24-compatible generations", () => {
  const ci = readFileSync(new URL("ci.yml", workflows), "utf8");
  assert.match(ci, /actions\/upload-artifact@v7/);
  assert.match(ci, /actions\/download-artifact@v8/);
  assert.match(ci, /name: worker-web-assets-\$\{\{ github\.sha \}\}/);
});
