import assert from "node:assert/strict";
import { test } from "node:test";
import { countryName, regionDecision } from "../src/index.js";

test("Hong Kong is the only network the app serves", () => {
  assert.deepEqual(regionDecision("HK"), { allowed: true, country: "HK", reason: "allowed" });
  for (const code of ["US", "GB", "CN", "MO", "TW", "SG", "JP"]) {
    assert.deepEqual(regionDecision(code), { allowed: false, country: code, reason: "outside" });
  }
});

test("the code is compared without caring about case or padding", () => {
  // The edge sends upper case; a proxy, a test run or a curl may not.
  assert.equal(regionDecision("hk").allowed, true);
  assert.equal(regionDecision(" Hk ").allowed, true);
  assert.equal(regionDecision("us").allowed, false);
});

test("Tor, unknown and missing all fail closed, and are not countries", () => {
  /*
   * `T1` is a Tor exit and `XX` is "no location" — neither is a place, and neither may be
   * reported as one. Everything here is refused because the app fails closed on not knowing.
   */
  for (const value of ["T1", "XX", "", "   ", null, undefined]) {
    const decision = regionDecision(value);
    assert.equal(decision.allowed, false, `${String(value)} must be refused`);
    assert.equal(decision.country, "XX");
    assert.equal(decision.reason, "unknown");
  }
});

test("the allowlist is a parameter, so widening it is one argument, not a rewrite", () => {
  const gba = ["HK", "MO", "CN", "TW"];
  assert.equal(regionDecision("MO", gba).allowed, true);
  assert.equal(regionDecision("mo", gba).allowed, true);
  assert.equal(regionDecision("US", gba).allowed, false);
  // An empty allowlist refuses everyone rather than letting everyone in.
  assert.equal(regionDecision("HK", []).allowed, false);
});

test("a blocked visitor is told where they were seen", () => {
  assert.equal(countryName("US"), "United States");
  // ICU calls it "Hong Kong SAR China"; the point is that it names the place, not the code.
  assert.match(countryName("HK"), /Hong Kong/);
  assert.equal(countryName("XX"), "an unknown location");
  // An unrecognised code never throws during a refusal, whatever ICU decides to call it.
  assert.equal(typeof countryName("ZZ"), "string");
  assert.ok(countryName("ZZ").length > 0);
});


test("country names and unknown locations have Traditional Chinese counterparts", () => {
  assert.equal(countryName("US", "tc"), "美國");
  assert.match(countryName("HK", "tc"), /香港/);
  assert.equal(countryName("XX", "tc"), "未知地區");
  assert.equal(typeof countryName("invalid", "tc"), "string");
});
