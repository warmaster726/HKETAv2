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

test("appended translations are removed beyond one exact route or formatting", () => {
  const chinese = "特別班次（青衣西）";
  assert.equal(
    stripAppendedTranslation(`${chinese} Special Departure (Tsing Yi West)`, null),
    chinese,
  );
  assert.equal(
    stripAppendedTranslation(
      `${chinese} Special Departure（Tsing Yi West）`,
      "special departure (tsing yi west)",
    ),
    chinese,
  );
  assert.equal(
    stripAppendedTranslation(`${chinese} Special Departure`, "Unrelated English wording"),
    chinese,
  );
  assert.equal(
    stripAppendedTranslation(
      "特別班次 Special Departure",
      "Special Departure to Tuen Mun Station - Exit C1",
    ),
    "特別班次",
  );
  assert.equal(
    stripAppendedTranslation("特別班次 Tsing Yi West", "Special Departure to Tsing Yi West"),
    "特別班次",
  );
  assert.equal(
    stripAppendedTranslation("青衣西 Tsing Yi West", "Hong Kong Tsing Yi West"),
    "青衣西 Tsing Yi West",
  );
  assert.equal(
    stripAppendedTranslation("青衣西 Tsing Yi West", "Special Departure to Tsing Yi West"),
    "青衣西 Tsing Yi West",
  );
  assert.equal(stripAppendedTranslation("特別班次 Special", null), "特別班次");
  assert.equal(
    stripAppendedTranslation(
      "星期日及假日路線 Sun & PH Routeing (omit Chater Rd)",
      "Sun & PH Routeing (omit Chater Rd)",
    ),
    "星期日及假日路線",
  );
});

test("ordinary Latin text inside a Chinese name is not treated as a translation", () => {
  assert.equal(stripAppendedTranslation("經 MTR 站", null), "經 MTR 站");
  assert.equal(stripAppendedTranslation("經 MTR 站", "via MTR Station"), "經 MTR 站");
  assert.equal(stripAppendedTranslation("香港 MTR", "Hong Kong MTR"), "香港 MTR");
  assert.equal(stripAppendedTranslation("香港 MTR", "MTR"), "香港 MTR");
  assert.equal(
    stripAppendedTranslation(
      "特別班次，往屯門站-C1",
      "Special Departure to Tuen Mun Station - Exit C1",
    ),
    "特別班次，往屯門站-C1",
  );
  assert.equal(
    stripAppendedTranslation("特別班次(青衣西) (Special Departure)", null),
    "特別班次(青衣西)",
  );
  assert.equal(stripAppendedTranslation("特別班次) Special Departure", null), "特別班次)");
  assert.equal(stripAppendedTranslation("特別班次，往屯門站-C1", "C1"), "特別班次，往屯門站-C1");
  assert.equal(
    stripAppendedTranslation(
      "特別班次，往屯門站-C1 Special Departure",
      "Special Departure to Tuen Mun Station - Exit C1",
    ),
    "特別班次，往屯門站-C1",
  );
  assert.equal(
    stripAppendedTranslation("特別班次，往屯門站-C1 Exit", "Exit C1"),
    "特別班次，往屯門站-C1",
  );
  assert.equal(stripAppendedTranslation("香港 CLP", "Hong Kong CLP"), "香港 CLP");
  assert.equal(
    stripAppendedTranslation("中電總部 CLP Headquarters", "Not via CLP Headquarters"),
    "中電總部 CLP Headquarters",
  );
  assert.equal(
    stripAppendedTranslation("中電總部 CLP Special Departure", "Special Departure"),
    "中電總部 CLP",
  );
  assert.equal(
    stripAppendedTranslation("香港 MTR Special Departure", "Special Departure"),
    "香港 MTR",
  );
  assert.equal(
    stripAppendedTranslation("香港 Disneyland Special Departure", "Special Departure"),
    "香港 Disneyland",
  );
  assert.equal(
    stripAppendedTranslation("香港 MTR Station Special Departure", "Special Departure"),
    "香港 MTR Station",
  );
  assert.equal(
    stripAppendedTranslation("香港 The Peak Special Departure", "Special Departure"),
    "香港 The Peak",
  );
  assert.equal(
    stripAppendedTranslation("香港 Disneyland) Special Departure", "Special Departure"),
    "香港 Disneyland)",
  );
  assert.equal(
    stripAppendedTranslation("香港 Holiday Inn Special Departure", "Special Departure"),
    "香港 Holiday Inn",
  );
});

test("valid bilingual place names stay intact while duplicated translations are separated", () => {
  assert.equal(
    stripAppendedTranslation("香港 Disneyland", "Hong Kong Disneyland"),
    "香港 Disneyland",
  );
  assert.equal(
    stripAppendedTranslation("香港 Disneyland Resort", "Hong Kong Disneyland Resort"),
    "香港 Disneyland Resort",
  );
  assert.equal(
    stripAppendedTranslation("香港 MTR Station", "Hong Kong MTR Station"),
    "香港 MTR Station",
  );
  assert.equal(
    stripAppendedTranslation("青衣西 Tsing Yi West", "Hong Kong Tsing Yi West"),
    "青衣西 Tsing Yi West",
  );

  assert.equal(stripAppendedTranslation("香港 Disneyland", "Disneyland"), "香港 Disneyland");
  assert.equal(stripAppendedTranslation("香港 Disneyland", "To Disneyland"), "香港 Disneyland");
  assert.equal(stripAppendedTranslation("香港 The Peak", "Hong Kong The Peak"), "香港 The Peak");
  assert.equal(stripAppendedTranslation("往 The Peak", "To The Peak"), "往 The Peak");
  assert.equal(stripAppendedTranslation("香港 Terminal", "Hong Kong Terminal"), "香港 Terminal");
  assert.equal(stripAppendedTranslation("香港 KTSP", "Hong Kong KTSP"), "香港 KTSP");
  assert.equal(stripAppendedTranslation("香港 MTR Station", "MTR Station"), "香港 MTR Station");
  assert.equal(
    stripAppendedTranslation("青衣西 Tsing Yi West", "Tsing Yi West"),
    "青衣西 Tsing Yi West",
  );
  assert.equal(
    stripAppendedTranslation("香港 Holiday Inn", "Hong Kong Holiday Inn"),
    "香港 Holiday Inn",
  );
  assert.equal(
    stripAppendedTranslation("香港 Public Square", "Hong Kong Public Square"),
    "香港 Public Square",
  );
  assert.equal(
    stripAppendedTranslation("香港 School Road", "Hong Kong School Road"),
    "香港 School Road",
  );
  assert.equal(
    stripAppendedTranslation("香港 Express Rail Station", "Hong Kong Express Rail Station"),
    "香港 Express Rail Station",
  );
  assert.equal(stripAppendedTranslation("特別班次 MTR Station", "MTR Station"), "特別班次");
  assert.equal(stripAppendedTranslation("特別班次 MTR Station", null), "特別班次 MTR Station");
  assert.equal(
    stripAppendedTranslation("特別班次 MTR Station Special Departure", "Special Departure"),
    "特別班次 MTR Station",
  );

  /* Phrase-level timetable words still identify a clause, including after a place name. */
  for (const [suffix, english] of [
    ["Public Holidays", "Public Holidays"],
    ["School Days", "School Days"],
    ["Express Service", "Express Service"],
    ["Circular Route", "Circular Route"],
    ["Peak Hours", "Peak Hours"],
    ["Late Night", "Late Night"],
    ["Evening Peak", "Evening Peak"],
  ]) {
    assert.equal(stripAppendedTranslation(`香港 ${suffix}`, english), "香港");
  }
});

test("a long Chinese journey label is classified without exponential backtracking", () => {
  const started = performance.now();
  // The final character is outside the label vocabulary, which forces a full failure.
  const text = `${"星期日".repeat(200)}${"（）".repeat(200)}站 Disneyland`;
  assert.equal(stripAppendedTranslation(text, "Hong Kong Disneyland"), text);
  assert.ok(performance.now() - started < 1_000);
  assert.equal(
    stripAppendedTranslation("星期日特別班次 Tsing Yi West", "Tsing Yi West"),
    "星期日特別班次",
  );
});
