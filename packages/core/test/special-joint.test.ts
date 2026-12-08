import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  directionChoices,
  isCurrentEntry,
  isJointGroup,
  isSpecialVariant,
  oppositeDirection,
  routeVariants,
  runnerOf,
  searchRoutes,
  specialDepartures,
  variantChoices,
  variantLabel,
  isJointRoute,
  isSpecialDeparture,
  jointGroups,
  jointOperatorsForRoute,
  cycleOperator,
  jointOperatorsOf,
  normalizeTerminus,
  operatedByRemark,
  sameJointLine,
  terminusCompatible,
  type LocalizedNames,
  type RouteEntry,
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

/** LWB rides on the KMB feed, so its service kind is "kmb" with the LWB operator. */
const lwb = (route: string, direction: "I" | "O" = "O"): ServiceRef => ({
  kind: "kmb",
  operator: "LWB",
  route,
  direction,
  serviceType: 1,
});

const gmb = (routeCode: string, routeId: number, routeSeq: number): ServiceRef => ({
  kind: "gmb",
  operator: "GMB",
  region: "HKI",
  routeCode,
  routeId,
  routeSeq,
});

describe("isSpecialDeparture", () => {
  it("flags KMB short-workings through service_type", () => {
    assert.equal(isSpecialDeparture({ service: kmb("5C", "O", 2) }), true);
    assert.equal(isSpecialDeparture({ service: kmb("5C", "O", 1) }), false);
    assert.equal(isSpecialDeparture({ service: kmb("5C") }), false);
  });

  it("does not treat Citybus or minibus rows as special by default", () => {
    assert.equal(isSpecialDeparture({ service: ctb("102") }), false);
    assert.equal(isSpecialDeparture({ service: gmb("54", 2001234, 1) }), false);
  });

  it("flags the operator's own special remarks, including the final bus", () => {
    assert.equal(isSpecialDeparture({ service: kmb("N21"), remark: names("Final Bus") }), true);
    assert.equal(isSpecialDeparture({ service: kmb("N21"), remark: names("Last Bus") }), true);
    assert.equal(
      isSpecialDeparture({ service: kmb("70"), remark: names("Special Departure") }),
      true,
    );
    // The route's own days are not a special departure; see `specialWords` for the case where
    // the same sentence belongs to a journey that is special in its own right.
    assert.equal(
      isSpecialDeparture({
        service: ctb("25A"),
        remark: names("Only operates on Mondays to Fridays"),
      }),
      false,
    );
    assert.equal(
      isSpecialDeparture({
        service: ctb("25A"),
        remark: names("Departs from Central (Exchange Square)"),
      }),
      true,
    );
  });

  it("leaves ordinary remarks and empty remarks alone", () => {
    assert.equal(isSpecialDeparture({ service: kmb("1A"), remark: names("Scheduled Bus") }), false);
    assert.equal(isSpecialDeparture({ service: kmb("1A"), remark: names("") }), false);
    assert.equal(isSpecialDeparture({ service: kmb("1A"), remark: null }), false);
    assert.equal(isSpecialDeparture({ service: kmb("1A") }), false);
  });

  it("is independent of whether the time is live or from the timetable", () => {
    // The two questions are separate: a special departure can be predicted or timetabled,
    // and a normal departure can be either too.
    const special = { service: kmb("5C", "O", 2) };
    const normal = { service: kmb("5C", "O", 1) };
    assert.equal(isSpecialDeparture(special), true);
    assert.equal(isSpecialDeparture(normal), false);
  });
});

describe("specialDepartures", () => {
  const at = (iso: string, serviceType: number, remark = "") => ({
    service: kmb("5C", "O", serviceType),
    etaIso: iso,
    remark: remark ? names(remark) : null,
  });

  it("does not erase an unfurled non-baseline native observation by timestamp alone", () => {
    // 5C is published twice with identical times at this stop: once as the normal service
    // and once as service_type 2. There is only one bus, so nothing is special.
    const rows = [at("2026-11-02T09:29:54+08:00", 1), at("2026-11-02T09:29:54+08:00", 2)];
    assert.deepEqual(specialDepartures(rows), [rows[1]]);
  });

  it("flags a special departure that has no normal counterpart", () => {
    const rows = [
      at("2026-11-02T09:29:54+08:00", 1),
      at("2026-11-02T10:07:50+08:00", 2),
      at("2026-11-02T11:00:00+08:00", 2),
    ];
    assert.deepEqual(
      specialDepartures(rows).map((r) => r.etaIso),
      ["2026-11-02T10:07:50+08:00", "2026-11-02T11:00:00+08:00"],
    );
  });

  it("keeps a final bus marked even when it has no time yet", () => {
    const rows = [{ service: kmb("N21"), etaIso: null, remark: names("Final Bus") }];
    assert.equal(specialDepartures(rows).length, 1);
  });

  it("does not compare across operators, so a partner's bus does not clear a flag", () => {
    // The two companies' rows are separate services even on a joint route; only the same
    // route code is compared, and only to suppress a duplicate of the same bus.
    const rows = [
      { service: ctb("102"), etaIso: "2026-11-02T09:30:00+08:00", remark: names("KMB Cycle") },
      at("2026-11-02T09:30:00+08:00", 1),
    ];
    assert.deepEqual(specialDepartures(rows), []);
  });
});

describe("terminusCompatible", () => {
  it("matches the same terminus written the same way, ignoring case", () => {
    assert.equal(terminusCompatible(names("Mei Foo"), names("MEI FOO")), true);
  });

  it("matches across the operators' abbreviations", () => {
    // Real pairs from the two catalogues.
    assert.equal(
      terminusCompatible(
        names("Sham Shui Po (Yen Chow St)"),
        names("Sham Shui Po (Yen Chow Street)"),
      ),
      true,
    );
    assert.equal(
      terminusCompatible(names("Kennedy Town (Belcher Bay)"), names("KENNEDY TOWN (BELCHER BAY)")),
      true,
    );
  });

  it("matches when one name nests the other inside a district", () => {
    assert.equal(
      terminusCompatible(names("Sham Shui Po (Pak Tin Estate)"), names("Pak Tin Estate")),
      true,
    );
    assert.equal(
      terminusCompatible(names("Cheung Sha Wan (So Uk Estate)"), names("So Uk Estate")),
      true,
    );
    assert.equal(
      terminusCompatible(names("Kowloon City Ferry"), names("Kowloon City Ferry Pier")),
      true,
    );
  });

  it("matches a bare district against a named point in it, as containment", () => {
    // Citybus writes "Wan Chai" for routes KMB calls "WAN CHAI (FLEMING ROAD)", so this has
    // to be tolerated here — but `sameJointLine` only trusts it for routes already known to
    // be jointly operated.
    assert.equal(terminusCompatible(names("Wan Chai (Fleming Road)"), names("Wan Chai")), true);
    assert.equal(terminusCompatible(names("Central (Exchange Square)"), names("Central")), true);
  });

  it("never matches different places, or a missing name", () => {
    assert.equal(terminusCompatible(names("Mei Foo"), names("Shau Kei Wan")), false);
    assert.equal(terminusCompatible(names("Mei Foo"), null), false);
    assert.equal(terminusCompatible(null, names("Mei Foo")), false);
  });
});

describe("sameJointLine", () => {
  it("joins the same number and terminus across companies", () => {
    assert.equal(
      sameJointLine(
        { service: kmb("102"), destination: names("Mei Foo") },
        { service: ctb("102"), destination: names("Mei Foo") },
      ),
      true,
    );
  });

  it("joins across the companies' independent bound codes", () => {
    // KMB and Citybus number the two directions of a joint route differently, so the
    // same physical bus can be "outbound" for one and "inbound" for the other.
    assert.equal(
      sameJointLine(
        { service: kmb("101", "O"), destination: names("Kwun Tong") },
        { service: ctb("101", "I"), destination: names("Kennedy Town") },
      ),
      true,
    );
  });

  it("keeps different numbers apart", () => {
    assert.equal(
      sameJointLine(
        { service: kmb("102"), destination: names("Mei Foo") },
        { service: ctb("112"), destination: names("Mei Foo") },
      ),
      false,
    );
  });

  it("keeps two bounds of one number apart when the table says they do not correspond", () => {
    // 101 is the classic swap: KMB's outbound is Citybus's inbound. Two rows both filed as
    // "outbound" are the two ends of the line, whoever runs them.
    assert.equal(
      sameJointLine(
        { service: kmb("101"), destination: names("Kwun Tong (Yue Man Square)") },
        { service: ctb("101"), destination: names("Kennedy Town") },
      ),
      false,
    );
  });

  it("uses the official GTFS route/direction correspondence instead of terminus spellings", () => {
    // The unique shared TD route/direction crosswalk currently establishes the inbound bound.
    // Similar names alone would not make this row eligible.
    assert.equal(
      sameJointLine(
        { service: kmb("985", "I"), destination: names("Wan Chai") },
        { service: ctb("985", "I"), destination: names("Causeway Bay") },
      ),
      true,
    );
  });

  it("does not trust containment for a route it does not know to be joint", () => {
    // Route "8" is not in the joint table, so a bare district name is not enough to marry
    // two different services together.
    assert.equal(
      sameJointLine(
        { service: kmb("8"), destination: names("Central (Exchange Square)") },
        { service: ctb("8"), destination: names("Central") },
      ),
      false,
    );
  });

  it("still joins a known joint route across the operators' spellings", () => {
    assert.equal(
      sameJointLine(
        { service: kmb("104"), destination: names("Sham Shui Po (Pak Tin Estate)") },
        { service: ctb("104"), destination: names("Pak Tin Estate") },
      ),
      true,
    );
  });

  it("never joins two rows from the same company, or anything with a minibus", () => {
    assert.equal(
      sameJointLine(
        { service: kmb("5C"), destination: names("Star Ferry") },
        { service: kmb("5C"), destination: names("Star Ferry") },
      ),
      false,
    );
    assert.equal(
      sameJointLine(
        { service: gmb("54", 2001234, 1), destination: names("Kwun Tong") },
        { service: kmb("54"), destination: names("Kwun Tong") },
      ),
      false,
    );
  });
});

describe("jointOperatorsForRoute", () => {
  it("knows the routes both companies publish", () => {
    for (const code of ["102", "104", "112", "118", "904", "N171"]) {
      assert.equal(isJointRoute(code), true, code);
      assert.deepEqual(jointOperatorsForRoute(code), ["KMB", "CTB"]);
    }
  });

  /**
   * S1 is run by LWB and Citybus together between Tung Chung Station and the airport, and
   * both feeds publish it — but each names the airport end differently: LWB's S1 is a
   * "circular", so it writes "AIRPORT (CIRCULAR)", while Citybus writes "AIRPORT (PASSENGER
   * TERMINAL 1 / ASIAWORLD-EXPO)". Comparing the names as written said two different places,
   * so the generated table could not see a route both companies run.
   */
  it("knows S1, whose two feeds name the airport differently", () => {
    assert.equal(isJointRoute("S1"), true);
    assert.deepEqual(jointOperatorsForRoute("S1"), ["KMB", "CTB"]);
  });

  it("leaves single-company routes, minibuses and nonsense alone", () => {
    assert.deepEqual(jointOperatorsForRoute("5C"), []);
    assert.deepEqual(jointOperatorsForRoute("A21"), []);
    assert.deepEqual(jointOperatorsForRoute(""), []);
    assert.deepEqual(jointOperatorsForRoute(null), []);
  });
});

describe("operatedByRemark", () => {
  it("reads the company out of a joint line's remark", () => {
    assert.equal(operatedByRemark(names("KMB Cycle")), "KMB");
    assert.equal(operatedByRemark(names("CTB Cycle")), "CTB");
    assert.equal(operatedByRemark(names("Citybus journey")), "CTB");
  });

  it("says nothing for ordinary remarks", () => {
    assert.equal(operatedByRemark(names("Final Bus")), null);
    assert.equal(operatedByRemark(names("")), null);
    assert.equal(operatedByRemark(null), null);
  });
});

describe("terminusCompatible and the word circular", () => {
  it("reads a circular's end as the place it turns round at", () => {
    assert.equal(
      terminusCompatible(
        names("Airport (Circular)"),
        names("Airport (Passenger Terminal 1 / AsiaWorld-Expo)"),
      ),
      true,
    );
    assert.equal(
      terminusCompatible(names("Queen Mary Hospital (Circular)"), names("Queen Mary Hospital")),
      true,
    );
  });

  it("still refuses two different places that both happen to be circular", () => {
    assert.equal(
      terminusCompatible(names("Airport (Circular)"), names("Central (Macao Ferry)")),
      false,
    );
    assert.equal(
      terminusCompatible(names("Tsim Sha Tsui (Circular)"), names("Shau Kei Wan")),
      false,
    );
  });

  it("leaves no stray space where the word was", () => {
    assert.equal(normalizeTerminus(names("Airport (Circular)")), "AIRPORT");
  });
});

describe("jointGroups", () => {
  type Row = { id: string; service: ServiceRef; destination: LocalizedNames | null };

  const row = (id: string, service: ServiceRef, dest: string | null): Row => ({
    id,
    service,
    destination: dest === null ? null : names(dest),
  });

  it("groups the two companies of a cross-harbour route and reports it as joint", () => {
    const rows = [
      row("a", kmb("102", "I"), "Shau Kei Wan"),
      row("b", ctb("102", "I"), "Shau Kei Wan"),
    ];
    const groups = jointGroups(rows);
    assert.equal(groups.length, 1);
    assert.equal(groups[0]!.length, 2);
    assert.equal(isJointGroup(groups[0]!), true);
  });

  it("does not call two rows from the same company joint", () => {
    const rows = [
      row("a", kmb("5C", "O", 1), "Star Ferry"),
      row("b", kmb("5C", "O", 2), "Star Ferry"),
    ];
    const groups = jointGroups(rows);
    assert.equal(groups.length, 2);
    assert.ok(groups.every((g) => !isJointGroup(g)));
  });

  it("keeps unrelated rows as singletons and preserves order", () => {
    const rows = [
      row("a", kmb("102"), "Shau Kei Wan"),
      row("b", ctb("102"), "Shau Kei Wan"),
      row("c", kmb("8"), "Wan Chai"),
    ];
    const groups = jointGroups(rows);
    assert.deepEqual(
      groups.map((g) => g.map((r) => r.id)),
      [["a", "b"], ["c"]],
    );
  });

  it("does not infer joint operation between KMB and LWB from a shared code and terminus", () => {
    const rows = [row("a", kmb("B1"), "Shenzhen Bay"), row("b", lwb("B1"), "Shenzhen Bay")];
    const groups = jointGroups(rows);
    assert.equal(groups.length, 2);
    assert.ok(groups.every((group) => !isJointGroup(group)));
  });

  it("leaves minibus rows out of pairing entirely", () => {
    const rows = [
      row("a", gmb("54", 2001234, 1), "Kwun Tong"),
      row("b", gmb("54", 2001234, 2), "Kwun Tong"),
      row("c", kmb("54"), "Kwun Tong"),
    ];
    const groups = jointGroups(rows);
    assert.equal(groups.length, 3);
    assert.ok(groups.every((g) => g.length === 1 && !isJointGroup(g)));
  });
});

describe("route variants", () => {
  const entry = (code: string, direction: "O" | "I", serviceType?: number): RouteEntry => ({
    operator: "KMB",
    code,
    direction,
    origin: names(`origin ${direction}`),
    destination: names("Tsz Wan Shan (Central)"),
    serviceType,
  });

  it("tells a short-working apart from the ordinary service", () => {
    assert.equal(isSpecialVariant(entry("5C", "O", 1)), false);
    assert.equal(isSpecialVariant(entry("5C", "O")), false);
    assert.equal(isSpecialVariant(entry("5C", "O", 2)), true);
    // The ordinary service carries no name — not "Standard", not a stand-in for it.
    assert.equal(variantLabel(entry("5C", "O", 1)), "");
    // KMB publishes no name for a service type, so the fallback is a number — and it counts the
    // number's special journeys rather than echoing KMB's code. 110 is filed under service
    // types 1, 2, 5 and 6, which is not a series anybody can follow; the pills read 1, 2, 3.
    assert.equal(variantLabel(entry("5C", "O", 2)), "Special trip");
    const ordinary = entry("110", "O", 1);
    const first = entry("110", "O", 2);
    const second = entry("110", "O", 5);
    const third = entry("110", "O", 6);
    const siblings = [ordinary, first, second, third];
    assert.equal(variantLabel(first, siblings), "Special trip 1");
    assert.equal(variantLabel(second, siblings), "Special trip 2");
    assert.equal(variantLabel(third, siblings), "Special trip 3");
    // Nothing to count when the number runs one special journey.
    assert.equal(
      variantLabel(entry("5C", "O", 2), [entry("5C", "O", 1), entry("5C", "O", 2)]),
      "Special trip",
    );
  });

  it("lists every variant of the same line, ordinary service first", () => {
    const routes = [
      entry("5C", "O", 2),
      entry("5C", "O", 1),
      entry("5C", "I", 1),
      entry("5X", "O", 1),
    ];
    assert.deepEqual(
      routeVariants(routes, entry("5C", "O", 1)).map((r) => r.serviceType),
      [1, 2],
    );
  });

  it("falls back to the entry itself when the operator publishes one variant", () => {
    const routes = [entry("5C", "O", 1)];
    assert.deepEqual(routeVariants(routes, entry("5C", "O", 1)), [entry("5C", "O", 1)]);
  });

  it("carries the variant across a direction change when it exists", () => {
    const routes = [
      entry("5C", "O", 1),
      entry("5C", "O", 2),
      entry("5C", "I", 1),
      entry("5C", "I", 2),
    ];
    assert.equal(oppositeDirection(routes, entry("5C", "O", 2))?.serviceType, 2);
    assert.equal(oppositeDirection(routes, entry("5C", "O", 1))?.direction, "I");
  });

  it("offers the ordinary service the other way when the variant is one-directional", () => {
    const routes = [entry("5C", "O", 1), entry("5C", "O", 2), entry("5C", "I", 1)];
    const alternate = oppositeDirection(routes, entry("5C", "O", 2));
    assert.equal(alternate?.direction, "I");
    assert.equal(alternate?.serviceType, 1);
  });

  it("says there is no opposite direction when the line is one-way", () => {
    assert.equal(oppositeDirection([entry("5C", "O", 1)], entry("5C", "O", 1)), null);
  });

  it("knows which variant is on screen", () => {
    assert.equal(isCurrentEntry(entry("5C", "O", 2), entry("5C", "O", 2)), true);
    assert.equal(isCurrentEntry(entry("5C", "O", 1), entry("5C", "O", 2)), false);
    assert.equal(isCurrentEntry(entry("5C", "I", 2), entry("5C", "O", 2)), false);
  });

  it("puts the ordinary service above its special variants in search results", () => {
    const routes = [entry("5C", "O", 2), entry("5C", "O", 1)];
    const hits = searchRoutes(routes, "5c", 6);
    assert.deepEqual(
      hits.map((h) => h.entry.serviceType),
      [1, 2],
    );
  });
});

describe("route screen switches", () => {
  const row = (code: string, direction: "O" | "I", serviceType?: number): RouteEntry => ({
    operator: "KMB",
    code,
    direction,
    origin: names(`origin ${direction}`),
    destination: names(`dest ${direction}`),
    serviceType,
  });

  it("offers both directions of an ordinary line", () => {
    const routes = [row("1A", "O"), row("1A", "I")];
    const dirs = directionChoices(routes, row("1A", "O"));
    assert.equal(dirs.O?.direction, "O");
    assert.equal(dirs.I?.direction, "I");
  });

  it("says a direction does not exist rather than inventing one", () => {
    const dirs = directionChoices([row("HK1", "O", 1)], row("HK1", "O", 1));
    assert.equal(dirs.O?.direction, "O");
    assert.equal(dirs.I, null);
  });

  it("keeps the variant when changing direction, and falls back when it is not published", () => {
    const routes = [row("3D", "I", 1), row("3D", "I", 2), row("3D", "O", 1)];
    assert.equal(directionChoices(routes, row("3D", "I", 2)).O?.serviceType, 1);
    assert.equal(directionChoices(routes, row("3D", "I", 1)).O?.direction, "O");
  });

  it("lists one switch per variant of the line, current direction first", () => {
    const routes = [row("3D", "I", 1), row("3D", "I", 2), row("3D", "O", 1)];
    const choices = variantChoices(routes, row("3D", "I", 1));
    assert.deepEqual(
      choices.map((c) => c.serviceType),
      [1, 2],
    );
    // 3D outbound has no special, so the special switch points at the inbound row.
    assert.equal(variantChoices(routes, row("3D", "O", 1))[1]?.direction, "I");
  });

  it("shows a single switch for a line with no variants", () => {
    const routes = [row("1A", "O"), row("1A", "I")];
    assert.equal(variantChoices(routes, row("1A", "O")).length, 1);
  });
});

describe("runnerOf", () => {
  const arrival = (operator: ServiceRef, remark: string | null = null) => ({
    service: operator,
    remark: remark === null ? null : names(remark),
  });

  it("credits a bus to the company its own feed belongs to", () => {
    assert.equal(runnerOf(arrival(kmb("102"))), "KMB");
    assert.equal(runnerOf(arrival(ctb("102"))), "CTB");
    assert.equal(runnerOf(arrival(lwb("X1"))), "LWB");
  });

  it("trusts the remark when the feed credits the partner", () => {
    // Citybus lists KMB's buses on a joint route with this remark.
    assert.equal(runnerOf(arrival(ctb("102"), "KMB Cycle")), "KMB");
    assert.equal(runnerOf(arrival(kmb("102"), "CTB Cycle")), "CTB");
  });

  it("falls back to the feed operator for ordinary remarks", () => {
    assert.equal(runnerOf(arrival(ctb("102"), "Final Bus")), "CTB");
    assert.equal(runnerOf(arrival(kmb("102"), "Scheduled Bus")), "KMB");
  });
});

describe("jointOperatorsOf", () => {
  /*
   * What a route plate is painted with, and what the line page names. Jointness is a property
   * of the number: two rows of 104 used to be two rows because each company published it, and on
   * one plate the number has to say both names even where only one company's row is in hand.
   */
  it("names both companies for a joint number, whatever row asks", () => {
    assert.deepEqual(jointOperatorsOf("KMB", "104"), ["KMB", "CTB"]);
    assert.deepEqual(jointOperatorsOf("CTB", "104"), ["CTB", "KMB"]);
    assert.deepEqual(
      jointOperatorsOf("KMB", "n171"),
      ["KMB", "CTB"],
      "the number is not case sensitive",
    );
  });

  it("keeps LWB as the company it is, rather than relabelling its airport routes KMB", () => {
    // S1 is LWB's and Citybus's. The table names KMB because KMB publishes the other long-haul
    // numbers, and an LWB row that inherited that name would be labelled with a company that
    // does not run it.
    assert.deepEqual(jointOperatorsOf("LWB", "S1"), ["LWB", "CTB"]);
  });

  it("never joins a minibus to a bus that happens to share its number", () => {
    assert.deepEqual(jointOperatorsOf("GMB", "104"), ["GMB"]);
    assert.deepEqual(jointOperatorsOf("GMB", "69"), ["GMB"]);
  });

  it("leaves a number no two companies run alone", () => {
    assert.deepEqual(jointOperatorsOf("KMB", "5C"), ["KMB"]);
    assert.deepEqual(jointOperatorsOf("CTB", "780"), ["CTB"]);
    assert.deepEqual(jointOperatorsOf("KMB", null), ["KMB"]);
  });
});

describe("cycleOperator", () => {
  /*
   * A joint number is worked in cycles: KMB runs a stretch of the timetable, then Citybus does.
   * The plate is painted for whoever is working it now, so the row answers "whose bus am I
   * waiting for" without the number's characters having to change colour to suit a two-tone
   * ground.
   */
  const bus = (operator: "KMB" | "CTB", etaIso: string | null, remark?: string) => ({
    service: { kind: "kmb" as const, operator },
    etaIso,
    remark: remark ? names(remark) : null,
  });

  it("takes the company of the next bus", () => {
    assert.equal(
      cycleOperator(
        [bus("CTB", "2026-11-06T20:10:00+08:00"), bus("KMB", "2026-11-06T20:40:00+08:00")],
        "KMB",
      ),
      "CTB",
    );
  });

  it("reads the cycle off the remark, which is how the feed marks the other company's buses", () => {
    // Citybus publishes KMB's buses on its own feed, marked "KMB Cycle".
    assert.equal(
      cycleOperator([bus("CTB", "2026-11-06T20:10:00+08:00", "KMB Cycle")], "CTB"),
      "KMB",
    );
  });

  it("keeps the last cycle when nothing is still to come", () => {
    // Every row is a "no prediction" placeholder: the final bus has gone, and the company that
    // ran it is still the one the row is about.
    assert.equal(
      cycleOperator([bus("KMB", null), bus("CTB", null), bus("CTB", null)], "KMB"),
      "CTB",
    );
  });

  it("falls back to the row's own company when the feed lists nothing", () => {
    assert.equal(cycleOperator([], "KMB"), "KMB");
  });

  it("prefers a bus with a time over a placeholder listed before it", () => {
    // Timed rows sort ahead of untimed ones everywhere in the app, but a caller that does not
    // sort still gets the answer about a real bus rather than about a placeholder.
    assert.equal(
      cycleOperator([bus("KMB", null), bus("CTB", "2026-11-06T20:10:00+08:00")], "KMB"),
      "CTB",
    );
  });
});
