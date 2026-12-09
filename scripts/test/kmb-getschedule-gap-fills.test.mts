import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  attachKmbGetscheduleGapFills,
  type KmbGetscheduleGapFills,
  type KmbGetschedulePattern,
} from "../lib/kmb-getschedule-gap-fills.mts";
import type { RouteRow } from "../lib/data-types.mts";

function assessment(scheduleStatus: "empty" | "timed-data-present" = "empty") {
  return {
    scheduleStatus,
    originStopId: "0123456789ABCDEF",
    identityBasis: "KMB-announced-ETA route/direction/serviceType" as const,
  };
}

function pattern(signature = "gap-1"): KmbGetschedulePattern {
  return {
    originStopId: "0123456789ABCDEF",
    coverageComplete: true,
    entries: [
      {
        dayType: "MF",
        kind: "window",
        startSeconds: 7 * 3600,
        endSeconds: 8 * 3600,
        signature,
      },
    ],
  };
}

function evidence(
  assessments: KmbGetscheduleGapFills["assessments"],
  patterns: KmbGetscheduleGapFills["patterns"] = {},
): KmbGetscheduleGapFills {
  return {
    version: 1,
    source: "kmb-getschedule",
    capturedAt: "2026-12-01T03:26:03.004Z",
    gtfsRevision: "2026-11-18",
    assessments,
    patterns,
  };
}

test("reviewed KMB assessments attach to their subset without inventing status for other rows", () => {
  const rows: RouteRow[] = [
    { o: "KMB", code: "1", dir: "O" },
    { o: "KMB", code: "34", dir: "I", st: 2 },
    { o: "KMB", code: "98A", dir: "O", st: 1 },
    { o: "CTB", code: "1", dir: "O" },
  ];
  const profile = pattern();
  const { routes: out, warnings } = attachKmbGetscheduleGapFills(
    rows,
    evidence(
      {
        "KMB:34:I:2": assessment("empty"),
        "KMB:98A:O:1": assessment("timed-data-present"),
      },
      { "KMB:98A:O:1": profile },
    ),
  );

  // The ordinary route outside the reviewed sample must stay unassessed, not become "empty".
  assert.deepEqual(out[0], { o: "KMB", code: "1", dir: "O" });
  assert.equal("kmbStatus" in out[0]!, false);
  assert.equal(out[1]!.kmbStatus, "empty");
  assert.equal(out[2]!.kmbStatus, "timed-data-present");
  assert.deepEqual(out[2]!.kmbSchedule, {
    source: "kmb-getschedule",
    capturedAt: "2026-12-01T03:26:03.004Z",
    gtfsRevision: "2026-11-18",
    originStopId: profile.originStopId,
    coverageComplete: true,
    entries: profile.entries,
  });
  assert.deepEqual(out[3], rows[3]);
  assert.deepEqual(warnings, []);
});

test("an empty assessment may legitimately have no observed origin stop", () => {
  const noOrigin = { ...assessment("empty"), originStopId: null };
  const { routes: out } = attachKmbGetscheduleGapFills(
    [{ o: "KMB", code: "3S", dir: "O", st: 1 }],
    evidence({ "KMB:3S:O:1": noOrigin }),
  );
  assert.equal(out[0]!.kmbStatus, "empty");
});

test("timed-data-present and non-null malformed origins still require native identity", () => {
  for (const originStopId of [null, "not-a-native-id"]) {
    const invalid = { ...assessment("timed-data-present"), originStopId };
    assert.throws(
      () =>
        attachKmbGetscheduleGapFills(
          [{ o: "KMB", code: "98A", dir: "O", st: 1 }],
          evidence({ "KMB:98A:O:1": invalid }),
        ),
      /Invalid or missing KMB schedule assessment for KMB:98A:O:1/,
    );
  }
});

test("a valid stale assessment is reported without failing or attaching to another row", () => {
  const { routes: out, warnings } = attachKmbGetscheduleGapFills(
    [{ o: "KMB", code: "34", dir: "I", st: 2 }],
    evidence({
      "KMB:34:I:2": assessment(),
      "KMB:1:O:1": assessment(),
    }),
  );
  assert.equal(out.length, 1);
  assert.equal(out[0]!.kmbStatus, "empty");
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!, /assessments did not match a catalogue row: KMB:1:O:1/);
});

test("a stale positive profile is reported and not attached to an unrelated row", () => {
  const { routes: out, warnings } = attachKmbGetscheduleGapFills(
    [{ o: "KMB", code: "34", dir: "I", st: 2 }],
    evidence(
      {
        "KMB:34:I:2": assessment(),
        "KMB:98A:O:1": assessment("timed-data-present"),
      },
      { "KMB:98A:O:1": pattern() },
    ),
  );
  assert.equal(out.length, 1);
  assert.equal(out[0]!.kmbSchedule, undefined);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0]!, /gap-fill mappings did not match a catalogue row: KMB:98A:O:1/);
  assert.match(warnings[1]!, /assessments did not match a catalogue row: KMB:98A:O:1/);
});

test("a malformed assessment fails closed even when its route is absent", () => {
  const malformed = {
    ...assessment(),
    identityBasis: "guessed-from-route-number",
  } as unknown as KmbGetscheduleGapFills["assessments"][string];
  assert.throws(
    () =>
      attachKmbGetscheduleGapFills(
        [{ o: "KMB", code: "34", dir: "I", st: 2 }],
        evidence({
          "KMB:34:I:2": assessment(),
          "KMB:1:O:1": malformed,
        }),
      ),
    /Invalid or missing KMB schedule assessment for KMB:1:O:1/,
  );
});

test("a malformed assessment on an existing row fails closed", () => {
  const malformed = {
    ...assessment(),
    identityBasis: "guessed-from-route-number",
  } as unknown as KmbGetscheduleGapFills["assessments"][string];
  assert.throws(
    () =>
      attachKmbGetscheduleGapFills(
        [{ o: "KMB", code: "34", dir: "I", st: 2 }],
        evidence({ "KMB:34:I:2": malformed }),
      ),
    /Invalid or missing KMB schedule assessment for KMB:34:I:2/,
  );
});

test("a positive gap profile cannot attach without its reviewed assessment", () => {
  assert.throws(
    () =>
      attachKmbGetscheduleGapFills(
        [{ o: "KMB", code: "98A", dir: "O", st: 1 }],
        evidence({}, { "KMB:98A:O:1": pattern() }),
      ),
    /Invalid or missing KMB schedule assessment for KMB:98A:O:1/,
  );
});

test("duplicate assigned positive-evidence signatures fail closed", () => {
  const duplicate = pattern("same-signature");
  const other = pattern("same-signature");
  assert.throws(
    () =>
      attachKmbGetscheduleGapFills(
        [
          { o: "KMB", code: "98A", dir: "O", st: 1 },
          { o: "KMB", code: "98A", dir: "O", st: 3 },
        ],
        evidence(
          {
            "KMB:98A:O:1": assessment("timed-data-present"),
            "KMB:98A:O:3": assessment("timed-data-present"),
          },
          {
            "KMB:98A:O:1": duplicate,
            "KMB:98A:O:3": other,
          },
        ),
      ),
    /Duplicate KMB getschedule signature assigned twice: same-signature/,
  );
});

test("the committed reviewed map attaches to the committed route-only catalogue", () => {
  const routes = JSON.parse(readFileSync("data/routes.index.json", "utf8")).routes as RouteRow[];
  const reviewed = JSON.parse(
    readFileSync("data/kmb-getschedule-gap-fills.json", "utf8"),
  ) as KmbGetscheduleGapFills;
  const { routes: out, warnings } = attachKmbGetscheduleGapFills(routes, reviewed);
  const assessed = out.filter((row) => row.o === "KMB" && row.kmbStatus);
  const withProfiles = out.filter((row) => row.o === "KMB" && row.kmbSchedule);

  assert.equal(Object.keys(reviewed.assessments).length, 164);
  assert.equal(Object.keys(reviewed.patterns).length, 76);
  assert.equal(assessed.length, 164);
  assert.equal(assessed.filter((row) => row.kmbStatus === "empty").length, 86);
  assert.equal(withProfiles.length, 76);
  assert.equal(
    out.find((row) => row.o === "KMB" && row.code === "1" && row.dir === "O")?.kmbStatus,
    undefined,
  );
  assert.deepEqual(warnings, []);
});
