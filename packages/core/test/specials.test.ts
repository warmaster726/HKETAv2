import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isSpecialDeparture,
  remarkKind,
  runningServiceTypes,
  specialDepartures,
  type LocalizedNames,
  type ServiceRef,
} from "../src/index.js";

const names = (en: string): LocalizedNames => ({ en, tc: en, sc: null });

const kmb = (route: string, direction: "I" | "O" = "O", serviceType = 1): ServiceRef => ({
  kind: "kmb",
  operator: "KMB",
  route,
  direction,
  serviceType,
});

const ctb = (route: string, direction: "I" | "O" = "O"): ServiceRef => ({
  kind: "ctb",
  operator: "CTB",
  route,
  direction,
});

describe("remarkKind", () => {
  it("separates a status line from a service note", () => {
    // Both contain the words "final bus", and only one of them is about the bus being
    // special: the other says there is no bus left to catch.
    assert.equal(remarkKind(names("The final bus has departed from this stop")), "status");
    assert.equal(remarkKind(names("Final Bus")), "service");
    assert.equal(remarkKind(names("Last Bus")), "service");
  });

  it("knows a timetable note and a company mark", () => {
    assert.equal(remarkKind(names("This route only operates on Mondays to Fridays")), "schedule");
    assert.equal(remarkKind(names("KMB Cycle")), "operator");
    assert.equal(remarkKind(names("Scheduled Bus")), "status");
    assert.equal(remarkKind(names("")), null);
    assert.equal(remarkKind(null), null);
  });
});

describe("isSpecialDeparture", () => {
  const at = (remark: string, serviceType = 1) => ({
    service: kmb("2F", "O", serviceType),
    remark: names(remark),
  });

  it("keeps the operator's own service words and drops the status ones", () => {
    assert.equal(isSpecialDeparture(at("Special Departure")), true);
    assert.equal(isSpecialDeparture(at("Departs from Central (Exchange Square)")), true);
    assert.equal(isSpecialDeparture(at("Final Bus")), true);
    // A weekday note is an attribute of the *route*, not of one bus: a weekday-only route is
    // not a special departure on a weekday, so on its own it earns nothing. The words are still
    // available to a departure that is special for another reason (`specialWords`).
    assert.equal(isSpecialDeparture(at("This route only operates on Mondays to Fridays")), false);
    assert.equal(isSpecialDeparture(at("The final bus has departed from this stop")), false);
    assert.equal(isSpecialDeparture(at("Scheduled Bus")), false);
  });

  it("trusts a non-standard service type whatever the remark says", () => {
    assert.equal(isSpecialDeparture(at("The final bus has departed from this stop", 2)), true);
  });
});

describe("specialDepartures", () => {
  const row = (iso: string | null, serviceType: number, remark = "", state = "live") => ({
    service: kmb("2F", "O", serviceType),
    etaIso: iso,
    remark: remark ? names(remark) : null,
    state,
  });

  it("does not flag the same bus re-published seconds apart", () => {
    // Live KMB: 2F answers 21:35:00 on service_type 1 and 21:35:08 on type 2 for one
    // vehicle. Matching to the second left that duplicate standing, badged "Special".
    const rows = [row("2026-11-02T21:35:00+08:00", 1), row("2026-11-02T21:35:08+08:00", 2)];
    assert.deepEqual(specialDepartures(rows), [rows[1]]);
  });

  it("does not flag the same bus when the two rows disagree about its state", () => {
    // The state is the feed's confidence, not the bus's identity: one list can call the
    // same prediction "live" and the other "scheduled".
    const rows = [
      row("2026-11-02T21:35:00+08:00", 1, "", "live"),
      row("2026-11-02T21:35:00+08:00", 2, "", "scheduled"),
    ];
    assert.deepEqual(specialDepartures(rows), [rows[1]]);
  });

  it("keeps a special that is more than a minute and a half away from any ordinary bus", () => {
    const rows = [row("2026-11-02T21:35:00+08:00", 1), row("2026-11-02T21:37:00+08:00", 2)];
    assert.deepEqual(
      specialDepartures(rows).map((r) => r.etaIso),
      ["2026-11-02T21:37:00+08:00"],
    );
  });

  it("does not let another company's bus clear the flag", () => {
    const rows = [
      { service: ctb("102"), etaIso: "2026-11-02T21:35:00+08:00", remark: null, state: "live" },
      {
        service: kmb("102", "O", 2),
        etaIso: "2026-11-02T21:35:00+08:00",
        remark: null,
        state: "live",
      },
    ];
    assert.equal(specialDepartures(rows).length, 1, "the KMB special is a different bus");
  });

  it("does not let the same number in the other direction clear the flag", () => {
    const rows = [
      { service: kmb("2F", "I", 1), etaIso: "2026-11-02T21:35:00+08:00", state: "live" },
      { service: kmb("2F", "O", 2), etaIso: "2026-11-02T21:35:00+08:00", state: "live" },
    ];
    assert.equal(specialDepartures(rows).length, 1);
  });

  it("still shows a special that has no time yet", () => {
    const rows = [
      { service: kmb("N21"), etaIso: null, remark: names("Final Bus"), state: "no-signal" },
    ];
    assert.equal(specialDepartures(rows).length, 1);
  });

  it("drops the status line that used to badge ordinary rows", () => {
    // What a quiet stop looked like: every ordinary row carried "The final bus has
    // departed from this stop" in purple, as if it were a special service.
    const rows = [
      row("2026-11-02T21:35:00+08:00", 1, "The final bus has departed from this stop"),
      row("2026-11-02T22:05:00+08:00", 1, "The final bus has departed from this stop"),
    ];
    assert.deepEqual(specialDepartures(rows), []);
  });
});

describe("runningServiceTypes", () => {
  it("reports the variants that have a bus, not the ones that have a timetable", () => {
    const rows = [
      { serviceType: 1, direction: "O" as const, etaIso: "2026-11-02T21:35:00+08:00" },
      { serviceType: 2, direction: "O" as const, etaIso: null },
      { serviceType: 3, direction: "O" as const, etaIso: "2026-11-02T21:41:00+08:00" },
    ];
    assert.deepEqual(runningServiceTypes(rows, "O"), [1, 3]);
  });

  it("scopes to one direction, and reads a missing type as the ordinary service", () => {
    const rows = [
      { serviceType: 1, direction: "I" as const, etaIso: "2026-11-02T21:35:00+08:00" },
      { direction: "O" as const, etaIso: "2026-11-02T21:36:00+08:00" },
    ];
    assert.deepEqual(runningServiceTypes(rows, "O"), [1]);
    assert.deepEqual(runningServiceTypes(rows), [1]);
  });
});
