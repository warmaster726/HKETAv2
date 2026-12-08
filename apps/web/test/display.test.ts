import assert from "node:assert/strict";
import { test } from "vitest";
import {
  clusterTitle,
  directionLabel,
  distanceLabel,
  ellipsize,
  englishOrdinal,
  etaDisplay,
  plateCompanies,
  sentenceCase,
} from "../src/ui.js";

/**
 * The two pure formatters a rider reads on almost every row.
 *
 * Both were quietly wrong. `sentenceCase` de-shouts an operator remark by lower-casing the
 * whole string, which also lower-cased the codes inside it; `distanceLabel` picked its unit
 * from the measured number rather than from the one it was about to print, so a stop 999.6 m
 * away read "1000 m".
 */

test("a de-shouted remark keeps the codes inside it", () => {
  // The operator's own name, inside its own sentence.
  assert.equal(sentenceCase("KMB Cycle"), "KMB cycle");
  assert.equal(sentenceCase("LWB CYCLE"), "LWB cycle");
  // A route number with a digit is never a word.
  assert.equal(sentenceCase("N21A Overnight Service"), "N21A overnight service");
  // A dotted abbreviation, and a four-letter one with no vowel.
  assert.equal(sentenceCase("From H.K.U.S.T. TO HZMB PORT"), "From H.K.U.S.T. to HZMB port");
});

test("a shouted remark becomes a sentence with its proper nouns intact", () => {
  assert.equal(sentenceCase("SPECIAL DEPARTURE"), "Special departure");
  assert.equal(sentenceCase("FINAL BUS"), "Final bus");
});

test("a remark already written as a sentence is left alone", () => {
  // The rule only fires on shouted or Title Cased text; anything else survives untouched, so
  // "MacDonnell Road" does not become "Macdonnell road".
  const sentence = "Runs on Mondays to Fridays, from MacDonnell Road";
  assert.equal(sentenceCase(sentence), sentence);
});

test("a distance picks its unit from the number it prints", () => {
  assert.equal(distanceLabel(0), "0 m");
  assert.equal(distanceLabel(999.4), "999 m");
  // 999.6 m rounds to a thousand metres, which is a kilometre spelled wrongly.
  assert.equal(distanceLabel(999.6), "1.0 km");
  assert.equal(distanceLabel(1000), "1.0 km");
  assert.equal(distanceLabel(8550), "8.6 km");
  // Ten kilometres is "10 km": a decimal place there is noise, not precision.
  assert.equal(distanceLabel(9999.6), "10 km");
  assert.equal(distanceLabel(18_420), "18 km");
  // A negative distance is a bug upstream, not a direction.
  assert.equal(distanceLabel(-40), "0 m");
  assert.equal(distanceLabel(Number.NaN), "—");
});

test("an ordinal is spelled, not just numbered", () => {
  // The expanded departure list said "3 departure": a number dropped into a sentence.
  assert.equal(englishOrdinal(3), "3rd");
  assert.equal(englishOrdinal(4), "4th");
  assert.equal(englishOrdinal(21), "21st");
  assert.equal(englishOrdinal(22), "22nd");
  assert.equal(englishOrdinal(23), "23rd");
  // The teens are the exception every English speaker knows and every naive rule gets wrong.
  assert.equal(englishOrdinal(11), "11th");
  assert.equal(englishOrdinal(12), "12th");
  assert.equal(englishOrdinal(13), "13th");
  assert.equal(englishOrdinal(111), "111th");
});

test("a truncated remark counts characters, not code units", () => {
  // Chinese has no spaces: 38 UTF-16 units used to mean 19 characters, and a remark cut in
  // half that way is not the sentence the operator wrote.
  const chinese = "此路線只於星期一至星期五提供服務，星期日及公眾假期暫停服務，敬請留意。";
  const cutCn = ellipsize(chinese, 20);
  assert.equal([...cutCn].length, 21, "twenty characters plus the ellipsis");
  assert.ok([...chinese].join("").startsWith(cutCn.slice(0, -1)));

  // A surrogate pair is one character; half of one is a replacement glyph on the screen.
  const emoji = "🚌".repeat(40);
  assert.equal(ellipsize(emoji, 5), "🚌🚌🚌🚌🚌…");

  // English still cuts at a word — "Runs on Mond…" is not a sentence anyone wrote.
  assert.equal(ellipsize("Runs on Mondays to Fridays only", 12), "Runs on…");
  assert.equal(ellipsize("Runs on Mondays to Fridays only", 30), "Runs on Mondays to Fridays…");
  assert.equal(ellipsize("FINAL BUS"), "FINAL BUS");
});

/*
 * The route plate's bottom line: who runs the number.
 *
 * The plate's own colour is one company — the one working the number now — so the fact that a
 * second company runs it too lives in this line. It has to be stable (the same number must not
 * paint its segments red-then-blue for one company's row and blue-then-red for the other's) and
 * it has to be absent when there is nothing to say.
 */
test("a joint number's plate line names both companies, in one order", () => {
  assert.deepEqual(plateCompanies(["KMB", "CTB"]), ["KMB", "CTB"]);
  assert.deepEqual(plateCompanies(["CTB", "KMB"]), ["KMB", "CTB"], "same order either way round");
  // LWB is its own company and is drawn before Citybus, but after KMB names nothing of it.
  assert.deepEqual(plateCompanies(["LWB", "CTB"]), ["LWB", "CTB"]);
  assert.deepEqual(plateCompanies(["CTB", "LWB", "CTB"]), ["LWB", "CTB"], "no company twice");
});

test("one company is a plate of one colour, with no line under it", () => {
  assert.equal(plateCompanies(["KMB"]), null);
  assert.equal(plateCompanies(["KMB", "KMB"]), null);
  assert.equal(plateCompanies([]), null);
  assert.equal(plateCompanies(undefined), null);
});

/*
 * A bus that has left is not an arrival.
 *
 * Reported from use: at 10:30 a line still showed an arrival time of 08:31. A live prediction
 * printed "Due" for ever and a timetable time printed its own clock time for ever, both out of
 * a payload fetched hours earlier. `upcomingOnly` retires those rows in the lists; this is the
 * second net, for a departure shown on its own — traced, anchored, or a saved line's only bus.
 */
test("a departure whose time has gone reads as no prediction, not as a clock time", () => {
  const now = Date.parse("2026-11-08T10:30:00+08:00");
  const gone = (state: "live" | "scheduled") => ({
    service: {
      kind: "kmb" as const,
      operator: "KMB" as const,
      route: "1",
      direction: "O" as const,
    },
    stop: { operator: "KMB" as const, stopId: "x" },
    etaIso: "2026-11-08T08:31:00+08:00",
    etaSeq: 1,
    state,
    destination: null,
    remark: null,
    dataTimestamp: null,
  });

  for (const state of ["live", "scheduled"] as const) {
    const display = etaDisplay(gone(state), now, "en");
    assert.equal(display.primary, "No prediction");
    assert.equal(display.secondary, null, "no clock time survives either");
  }

  // Half a minute past its minute is still due: times are published to the minute.
  const due = { ...gone("live"), etaIso: "2026-11-08T10:29:30+08:00" };
  assert.equal(etaDisplay(due, now, "en").primary, "Due");

  // The shared grace ends strictly after three minutes, in both languages.
  const boundary = { ...gone("live"), etaIso: "2026-11-08T10:27:00+08:00" };
  assert.equal(etaDisplay(boundary, now, "en").primary, "Due");
  assert.equal(etaDisplay(boundary, now, "tc").primary, "即將到站");
  assert.equal(etaDisplay(boundary, now + 1, "en").primary, "No prediction");
  assert.equal(etaDisplay(boundary, now + 1, "tc").primary, "暫無預測");
  // A scheduled time retains its clock format; it never becomes a live Due countdown.
  assert.equal(etaDisplay({ ...boundary, state: "scheduled" }, now, "en").primary, "10:27");
  assert.equal(
    etaDisplay({ ...boundary, state: "scheduled" }, now + 1, "en").primary,
    "No prediction",
  );
});

test("route search calls a published NLB loop Circular, while a one-way service keeps its bound", () => {
  const loop = {
    operator: "NLB",
    direction: "O",
    origin: { en: "Yat Tung Estate", tc: "", sc: null },
    destination: {
      en: "Tung Chung Station Bus Terminus (Circular)",
      tc: "東涌站巴士總站（循環線）",
      sc: null,
    },
  };
  assert.equal(directionLabel(loop, "en"), "Circular");
  assert.equal(directionLabel(loop, "tc"), "循環線");
  assert.equal(
    directionLabel(
      { ...loop, destination: { en: "Tung Chung Station Bus Terminus", tc: "", sc: null } },
      "en",
    ),
    "Outbound",
  );
  assert.equal(directionLabel({ operator: "GMB", direction: "O" }, "en"), "");
});

test("merged stop titles omit generated operator/ID suffixes and pole codes, not geographic qualifiers", () => {
  const title = (en: string, tc: string, operator: "KMB" | "CTB" = "KMB") => ({
    name: { en, tc, sc: null },
    operators: [operator],
    members: [{ operator, stopId: "001115" }],
  });
  assert.equal(
    clusterTitle(title("Ngau Chi Wan Village (WT215)", "牛池灣村 (WT215)"), true, "en"),
    "Ngau Chi Wan Village",
  );
  assert.equal(
    clusterTitle(title("Ngau Chi Wan Village (WT215)", "牛池灣村 (WT215)"), true, "tc"),
    "牛池灣村",
  );
  assert.equal(clusterTitle(title("Pokfield Road", "蒲飛路", "CTB"), true, "en"), "Pokfield Road");
  assert.equal(
    clusterTitle(title("Central (Ferry Piers)", "中環（渡輪碼頭）"), true, "en"),
    "Central (Ferry Piers)",
  );
  assert.equal(
    clusterTitle(title("Pokfield Road, Pok Fu Lam Road", "蒲飛路，薄扶林道", "CTB"), true, "en"),
    "Pokfield Road, Pok Fu Lam Road",
  );
});
