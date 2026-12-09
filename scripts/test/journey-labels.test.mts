import assert from "node:assert/strict";
import { test } from "node:test";
import {
  refineEnglishLabel,
  stripAppendedTranslation,
  tidyChineseLabel,
  unrefined,
} from "../lib/journey-labels.mts";

test("a mobile Chinese name does not repeat its appended English translation", () => {
  const chinese = "不停中電總部（啟德體育園大型活動期間）";
  const english = "Omit CLP Headquarters (During KTSP Major Events)";
  const name = stripAppendedTranslation(`${chinese}${english}`, english);
  const nameEn = refineEnglishLabel(english);

  assert.equal(tidyChineseLabel(name), chinese);
  assert.equal(nameEn, "Not via CLP Headquarters (during Kai Tak Sports Park major events)");
  assert.equal(unrefined(tidyChineseLabel(name)), false);
  assert.equal(unrefined(nameEn), false);
});

test("ordinary Latin text inside a Chinese name is not treated as a translation", () => {
  assert.equal(stripAppendedTranslation("經 MTR 站", null), "經 MTR 站");
  assert.equal(stripAppendedTranslation("經 MTR 站", "via MTR Station"), "經 MTR 站");
});
