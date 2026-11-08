import { test } from "node:test";
import assert from "node:assert/strict";

import { boardingFare, cheapestFare, holidayFull, type FareBook } from "../src/fares.js";
import { holidayCoverage, hongKongDay, isHolidayFareDay } from "../src/holidays.js";

/**
 * One price, chosen by the date.
 *
 * New Lantao Bus publishes a `fareHoliday` beside its weekday fare and charges it on Sundays and
 * public holidays: route 1 to Tai O is $12.7 on a weekday and $21.4 on a Sunday. A screen that
 * printed both prices would be asking the rider to work out which one they are about to pay, so
 * the day decides — and the day is the government's own calendar, not a guess.
 */

const book: FareBook = {
  "NLB:1:O": {
    full: 12.7,
    cheap: { "2": 11.9, "8": 9.4 },
    holiday: { "1": 21.4, "2": 20.6, "8": 16.2 },
    noboard: ["55"],
  },
  // A route with no holiday column at all: every other operator in the app.
  "KMB:1A:O": { full: 8.2, cheap: { "7": 5.8 } },
};

const holiday = { holiday: true };
const weekday = { holiday: false };

test("a Sunday is a holiday fare day, a Saturday is not", () => {
  // 8 November 2026 is a Sunday; the 7th is a Saturday.
  assert.equal(isHolidayFareDay(new Date("2026-11-08T12:00:00+08:00")), true);
  assert.equal(isHolidayFareDay(new Date("2026-11-07T12:00:00+08:00")), false);
  // The day is the Hong Kong day, not the UTC one: 00:30 HK on a Sunday is still Sunday.
  assert.equal(isHolidayFareDay(new Date("2026-11-07T16:30:00Z")), true);
});

test("a public holiday in the middle of the week is a holiday fare day", () => {
  // 1 July 2026 is a Wednesday.
  assert.equal(isHolidayFareDay(new Date("2026-07-01T12:00:00+08:00")), true);
  assert.equal(hongKongDay(new Date("2026-07-01T12:00:00+08:00")), "2026-07-01");
  // And an ordinary Wednesday is not.
  assert.equal(isHolidayFareDay(new Date("2026-07-08T12:00:00+08:00")), false);
});

test("the calendar has not run out", () => {
  const { first, last, count } = holidayCoverage();
  assert.ok(count > 40, `only ${count} holidays`);
  assert.ok(first <= "2026-01-01", `starts ${first}`);
  // The feed carries the current year and the two around it; when this starts failing, run
  // `node scripts/build-holidays.mjs`. The app never invents a holiday, so running out is a
  // missed dearer fare on a handful of days, not a wrong price on all of them.
  assert.ok(last >= "2027-12-26", `ends ${last}`);
});

test("the day picks the price: NLB route 1 is $12.7 on a weekday and $21.4 on a holiday", () => {
  assert.deepEqual(boardingFare(book, "NLB:1:O", "1", weekday), { fare: 12.7, status: "full" });
  assert.deepEqual(boardingFare(book, "NLB:1:O", "1", holiday), { fare: 21.4, status: "full" });
  // Section fares move with the day too, and stay "section" against the holiday full fare.
  assert.deepEqual(boardingFare(book, "NLB:1:O", "2", holiday), { fare: 20.6, status: "section" });
  assert.deepEqual(boardingFare(book, "NLB:1:O", "2", weekday), { fare: 11.9, status: "section" });
  // "No boarding" does not depend on the day.
  assert.equal(boardingFare(book, "NLB:1:O", "55", holiday).status, "no-boarding");
});

test("an operator without a holiday column charges the same on a holiday", () => {
  assert.deepEqual(boardingFare(book, "KMB:1A:O", "7", holiday), { fare: 5.8, status: "section" });
});

test("the holiday full fare and the holiday 'from' figure come off the holiday column", () => {
  assert.equal(holidayFull(book["NLB:1:O"]), 21.4);
  assert.equal(cheapestFare(book["NLB:1:O"], holiday), 16.2);
  assert.equal(cheapestFare(book["NLB:1:O"], weekday), 9.4);
});
