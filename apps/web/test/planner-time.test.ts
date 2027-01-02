import { describe, expect, it } from "vitest";
import {
  clockAt,
  clockOffset,
  hongKongMinutesOfDay,
  parseClock,
} from "../src/data/planner-time.js";

// 2027-01-02 09:30 in Hong Kong is 01:30 UTC.
const NOW = Date.UTC(2027, 0, 2, 1, 30);

describe("Hong Kong clock", () => {
  it("reads the minutes past midnight in Hong Kong time, not UTC or the device zone", () => {
    expect(hongKongMinutesOfDay(NOW)).toBe(9 * 60 + 30);
  });

  it("wraps across midnight", () => {
    expect(hongKongMinutesOfDay(Date.UTC(2027, 0, 2, 17, 0))).toBe(60);
  });

  it("parses HH:MM and rejects anything else", () => {
    expect(parseClock("07:05")).toBe(425);
    expect(parseClock("23:59")).toBe(1439);
    expect(parseClock("24:00")).toBeNull();
    expect(parseClock("7:60")).toBeNull();
    expect(parseClock("")).toBeNull();
    expect(parseClock("noon")).toBeNull();
  });
});

describe("clock offset from now", () => {
  it("is the number of minutes between now and the chosen time", () => {
    expect(clockOffset("10:00", NOW)).toEqual({ ok: true, offsetMin: 30 });
    expect(clockOffset("09:30", NOW)).toEqual({ ok: true, offsetMin: 0 });
  });

  it("treats a time that has already passed today as the next occurrence of that clock time", () => {
    expect(clockOffset("09:29", NOW)).toEqual({ ok: true, offsetMin: 24 * 60 - 1 });
    expect(clockOffset("00:00", NOW)).toEqual({ ok: true, offsetMin: 14 * 60 + 30 });
    expect(clockOffset("09:30", NOW)).toEqual({ ok: true, offsetMin: 0 });
  });

  it("refuses text that is not a clock time", () => {
    expect(clockOffset("", NOW)).toEqual({ ok: false, reason: "invalid" });
  });

  it("formats the clock time an offset lands on, in Hong Kong time", () => {
    expect(clockAt(0, NOW)).toBe("09:30");
    expect(clockAt(95, NOW)).toBe("11:05");
    expect(clockAt(1000, NOW)).toBe("02:10");
  });
});
