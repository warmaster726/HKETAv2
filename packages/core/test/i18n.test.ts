import assert from "node:assert/strict";
import test from "node:test";
import {
  LANGUAGES,
  MESSAGES,
  PLANNED_MESSAGES,
  pickName,
  translate,
  type MessageKey,
} from "../src/i18n.js";
import { variantKind, variantLabel } from "../src/variants.js";
import type { RouteEntry } from "../src/types.js";

const keys = Object.keys(MESSAGES) as MessageKey[];

/**
 * The table is the interface's whole vocabulary, so its faults are all visible from here: a
 * missing half, a hole one language has and the other does not, or a Chinese string that is
 * still English. Walking it is cheaper than noticing it on a phone in Chinese.
 */
test("every message has both languages, and neither is empty", () => {
  assert.ok(keys.length > 100, `expected the whole table, found ${keys.length} keys`);
  for (const key of keys) {
    const entry = MESSAGES[key];
    assert.ok(entry.en.trim().length > 0, `${key} has no English`);
    assert.ok(entry.tc.trim().length > 0, `${key} has no Traditional Chinese`);
  }
});

test("a hole in one language is a hole in the other", () => {
  const holes = (text: string) =>
    [...text.matchAll(/\{(\w+)\}/g)]
      .map((m) => m[1])
      .sort()
      .join(",");
  for (const key of keys) {
    assert.equal(holes(MESSAGES[key].tc), holes(MESSAGES[key].en), `${key} names different holes`);
  }
});

test("the Chinese column is Traditional Chinese, not a copy of the English", () => {
  /*
   * Keys whose text is the same in both languages on purpose: product names, and the
   * language switch's own labels. Anything else repeating the English is an untranslated key.
   */
  // The product's name is a name in both languages: HKETA is what it is called in Chinese
  // too, so `app.title` repeats on purpose rather than being an untranslated key.
  const sameOnPurpose = new Set<MessageKey>(["app.title"]);
  // Characters that exist only in Simplified Chinese. A Traditional string that uses one is
  // either a typo or a copy-paste from a Simplified source. Characters the two scripts share
  // (未, 里, 后, 中 …) are deliberately absent — they would flag correct text.
  const simplifiedOnly =
    /[们东车为这个说时点开关门问间来对应发还过进远运动听说读写买卖长风飞马鸟龙龟让见现电话铁边]/;

  for (const key of keys) {
    const { en, tc } = MESSAGES[key];
    if (!sameOnPurpose.has(key)) {
      assert.notEqual(tc, en, `${key} is not translated`);
    }
    const stray = tc.match(simplifiedOnly);
    assert.equal(stray, null, `${key} uses the Simplified character ${stray?.[0]}`);
  }
});

test("translate fills holes and never leaves one unfilled", () => {
  const key = "eta.minutes" as const;
  assert.equal(translate("en", key, { n: 4 }), "4 min");
  assert.equal(translate("tc", key, { n: 4 }), "4 分鐘");

  // A missing variable leaves the placeholder visible rather than printing "undefined".
  assert.equal(translate("tc", key, {}), "{n} 分鐘");
  assert.equal(translate("tc", key), "{n} 分鐘");
});

test("the language list offers exactly the languages the table has", () => {
  assert.deepEqual(LANGUAGES.map((l) => l.id).sort(), ["en", "tc"]);
  for (const language of LANGUAGES) {
    assert.ok(language.label.trim().length > 0, `${language.id} has no switch label`);
    assert.ok(language.title.trim().length > 0, `${language.id} has no accessible name`);
  }
});

/**
 * Names come from the operators, so the rule is "take theirs", never "make one up".
 */
test("pickName follows the language on screen and never invents a name", () => {
  const both = { en: "Central Ferry Piers", tc: "中環碼頭", sc: "中环码头" };
  assert.equal(pickName(both, "en"), "Central Ferry Piers");
  assert.equal(pickName(both, "tc"), "中環碼頭");

  // Traditional Chinese first, then whatever Chinese the source has — the script it does not
  // publish is still better than an empty row.
  assert.equal(pickName({ en: "Central", tc: null, sc: "中环" }, "tc"), "中环");
  // Nothing Chinese at all: the English name, not a translation.
  assert.equal(pickName({ en: "Central", tc: null }, "tc"), "Central");
  // Nothing at all: empty, which the caller already renders as a dash.
  assert.equal(pickName(null, "tc"), "");
  assert.equal(pickName(undefined, "en"), "");
});

/**
 * The variant label is said in both languages now, so the classification behind it has to be
 * the same in both — this is the guard that the wording moved and the rule did not.
 */
test("a variant's kind survives the trip through both languages", () => {
  const standard: RouteEntry = {
    operator: "KMB",
    code: "1A",
    direction: "O",
    origin: { en: "A", tc: "甲", sc: null },
    destination: { en: "B", tc: "乙", sc: null },
    serviceType: 1,
  };
  const special: RouteEntry = { ...standard, serviceType: 2 };
  const clash: RouteEntry = { ...standard, serviceType: 3 };

  /*
   * The number is the journey's place in the number's own series of specials — 1, 2 — and not
   * KMB's `service_type`, which is what it used to be. KMB files the four journeys of 110 under
   * service types 1, 2, 5 and 6, so numbering by code left a picker reading "Special trip 2",
   * "Special trip 5", "Special trip 6": three journeys a rider cannot count.
   */
  assert.deepEqual(variantKind(standard, [standard, special, clash]), { kind: "standard" });
  assert.deepEqual(variantKind(special, [standard, special, clash]), { kind: "special", n: 1 });
  assert.deepEqual(variantKind(clash, [standard, special, clash]), { kind: "special", n: 2 });

  // The ordinary journey carries no name at all, so no tag can call it "Standard" by another word.
  assert.equal(variantLabel(standard, [standard, special]), "");
  assert.equal(variantLabel(special, [standard, special, clash]), "Special trip 1");
  // A lone special needs no number: the words already say everything about it.
  assert.equal(variantLabel(special, [standard, special]), "Special trip");

  const alternate: RouteEntry = { ...standard, variant: 1 };
  const alternate2: RouteEntry = { ...standard, variant: 2 };
  assert.deepEqual(variantKind(alternate, [alternate]), { kind: "alternate" });
  assert.deepEqual(variantKind(alternate, [alternate, alternate2]), { kind: "alternate", n: 1 });
  assert.equal(variantLabel(alternate, [alternate, alternate2]), "Alternate 1");
});

test("the words the round fixed are still the words", () => {
  // Pinned because they were chosen deliberately: "Due" reads as a debt, "5 min" as a clock.
  assert.equal(translate("tc", "eta.due"), "即將到站");
  assert.equal(translate("tc", "operator.CTB"), "城巴");
  assert.equal(translate("tc", "route.outbound"), "去程");
  // The fare's accessible name: the accepted wording, and the one the user rejected absent.
  assert.equal(translate("tc", "fare.noBoarding"), "此站不設上車");
});

/**
 * A plan keeps its wording; production does not show it.
 *
 * `PLANNED_MESSAGES` is deliberately outside `MESSAGES`, so no screen can reach it through
 * `t(...)` and nothing renders it. It is still checked like the shipped table — both languages,
 * no empty half — because it is the reviewed text that returns to the interface when the plan
 * ships. The overlap check is the important half: a key in both tables would let a future
 * sidebar row appear without anyone adding it to the vocabulary on purpose.
 */
test("planned wording stays bilingual and cannot leak into the shipped table", () => {
  for (const [key, entry] of Object.entries(PLANNED_MESSAGES)) {
    assert.ok(entry.en.trim().length > 0, `${key} has no English`);
    assert.ok(entry.tc.trim().length > 0, `${key} has no Traditional Chinese`);
    assert.notEqual(entry.tc, entry.en, `${key} is not translated`);
    assert.equal(Object.hasOwn(MESSAGES, key), false, `${key} is still shipped vocabulary`);
  }
});
