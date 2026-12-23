import { test } from "node:test";
import assert from "node:assert/strict";
import { feedRevisionUrl } from "../src/feedRevision.js";
import { poleCodeOf, withoutBracketedCode } from "../src/geo.js";
import { shortVersion } from "../src/version.js";

const en = (name: string) => ({ en: name, tc: "" });

test("pole codes come off in every published form", () => {
  assert.deepEqual(poleCodeOf(en("NELSON STREET (MK515)")), {
    name: "NELSON STREET",
    code: "MK515",
  });
  assert.deepEqual(poleCodeOf(en("A （ KT512a ） ")), { name: "A", code: "KT512a" });
  assert.deepEqual(poleCodeOf(en("STAR FERRY - YT914")), { name: "STAR FERRY", code: "YT914" });
  assert.deepEqual(poleCodeOf(en("CENTRAL (FERRY PIERS)")), {
    name: "CENTRAL (FERRY PIERS)",
    code: null,
  });
  assert.equal(withoutBracketedCode("Nelson Street (mk515) "), "Nelson Street");
  assert.equal(withoutBracketedCode("Central (Ferry)"), "Central (Ferry)");
});

test("a feed base may end in any number of slashes", () => {
  assert.equal(feedRevisionUrl("https://x/a///"), feedRevisionUrl("https://x/a"));
});

test("hostile input does not make these readers slow", () => {
  const spaces = " ".repeat(100_000);
  const started = performance.now();
  poleCodeOf(en(`a${spaces}x`));
  withoutBracketedCode(`a${spaces}x`);
  feedRevisionUrl(`${"/".repeat(100_000)}x`);
  shortVersion("index-".repeat(20_000));
  assert.ok(performance.now() - started < 1_000);
});
