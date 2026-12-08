import { readFileSync } from "node:fs";
const census = JSON.parse(
  readFileSync(new URL("../../data/nlb-patterns.json", import.meta.url), "utf8"),
);
if (census.stopIdNamespace !== "nlb-api")
  throw new Error(
    "NLB pattern stop IDs must use the native API namespace; refresh patterns:nlb first",
  );
const metadata = census.journeys;

/** Build every NLB journey separately: routeId is a pattern, not just a number. */
export async function buildNlbIndex(fetchJson) {
  const base = "https://rt.data.gov.hk/v2/transport/nlb";
  const { routes } = await fetchJson(`${base}/route.php?action=list`);
  const ends = new Map<number, string[]>(
    routes.map(
      (r) =>
        [
          r.routeId,
          String(r.routeName_e)
            .split(" > ")
            .map((s) => s.trim()),
        ] as [number, string[]],
    ),
  );
  const first = new Map<string, (typeof routes)[number]>();
  for (const r of [...routes].sort((a, b) => a.routeId - b.routeId))
    if (!first.has(r.routeNo)) first.set(r.routeNo, r);
  const stops = new Map(),
    stopRoutes = {},
    stopFares = {},
    journeys = [];
  // Sequential requests keep the public endpoint's load modest.
  for (const r of routes) {
    const { stops: rows } = await fetchJson(`${base}/stop.php?action=list&routeId=${r.routeId}`);
    if (!rows?.length) throw new Error(`NLB routeId ${r.routeId}: empty stop list`);
    const [orig, dest] = ends.get(r.routeId),
      [a, b] = ends.get(first.get(r.routeNo).routeId);
    const dir = dest === b ? "O" : dest === a || orig === b ? "I" : "O";
    const split = (key) =>
      String(r[key] ?? "")
        .split(" > ")
        .map((s) => s.trim());
    const en = split("routeName_e"),
      tc = split("routeName_c"),
      sc = split("routeName_s");
    const ids = rows.map((s) => String(s.stopId));
    journeys.push({
      routeId: r.routeId,
      code: r.routeNo,
      dir,
      first: ids[0],
      last: ids.at(-1),
      orig: [en[0] ?? "", tc[0] ?? "", sc[0] ?? ""],
      dest: [en[1] ?? "", tc[1] ?? "", sc[1] ?? ""],
      stops: ids,
      ...(r.overnightRoute ? { night: 1 } : {}),
      ...(r.specialRoute ? { special: 1 } : {}),
    });
    const cheap: Record<string, number> = {},
      holiday: Record<string, number> = {},
      noboard: string[] = [];
    rows.forEach((s, i) => {
      const id = String(s.stopId);
      stops.set(id, {
        o: "NLB",
        id,
        n: [s.stopName_e.trim(), s.stopName_c.trim(), s.stopName_s.trim()],
        lat: Number(s.latitude),
        lng: Number(s.longitude),
      });
      (stopRoutes[id] ??= []).push(r.routeId);
      // Arrival-only is structural, even if the API repeats a positive fare at the terminus.
      if (i === rows.length - 1 && !ids.slice(0, i).includes(id)) {
        noboard.push(id);
        return;
      }
      if (Number(s.fare) > 0) cheap[id] = Number(s.fare);
      if (Number(s.fareHoliday) > 0) holiday[id] = Number(s.fareHoliday);
    });
    const full =
      Math.max(0, ...(Object.values(cheap) as number[])) ||
      Math.max(0, ...(Object.values(holiday) as number[]));
    stopFares[`NLB:${r.routeNo}:${dir}:${r.routeId}`] = {
      full,
      priced: Object.keys(cheap),
      cheap: Object.fromEntries(
        (Object.entries(cheap) as [string, number][]).filter(([, fare]) => fare < full),
      ),
      holiday,
      noboard,
    };
  }
  decorateNlbJourneys(journeys);
  const routeRows = nlbRouteRows(journeys);
  return {
    stops: [...stops.values()],
    journeys,
    nlbStopRoutes: stopRoutes,
    nlbStopFares: stopFares,
    routeRows,
  };
}

/** Use the operator's own "Special departures" designation, not journey length. */
export function decorateNlbJourneys(journeys) {
  const groups = new Map();
  for (const journey of journeys) {
    const source = metadata[journey.routeId];
    if (!source) throw new Error(`Missing official pattern census for NLB ${journey.routeId}`);
    if (source.optionalStops.some((id) => !journey.stops.includes(id))) {
      throw new Error(
        `NLB journey ${journey.routeId}: optional stop is absent from its native stop sequence`,
      );
    }
    journey.optionalStops = [...source.optionalStops];
    journey.patterns = [
      ...(source.serviceNote?.en
        ? [
            {
              note: source.serviceNote.en,
              ...(source.serviceNote.tc ? { noteTc: source.serviceNote.tc } : {}),
            },
          ]
        : []),
      ...source.patterns,
    ];
    journey.specialDeparture = source.specialDeparture;
    delete journey.variant;
    const key = `${journey.code}:${journey.dir}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(journey);
  }
  for (const group of groups.values()) {
    // Full-length is not necessarily ordinary: route 4's Shui Hau extension is the exception.
    group.sort(
      (a, b) => Number(a.specialDeparture) - Number(b.specialDeparture) || a.routeId - b.routeId,
    );
    group.slice(1).forEach((journey, index) => {
      journey.variant = index + 1;
    });
    for (const journey of group)
      journey.onlyStops = journey.stops.filter(
        (id) => !group.some((other) => other !== journey && other.stops.includes(id)),
      );
  }
  return journeys;
}

/** The same catalogue translation in full, route-only, and NLB-only builds. */
export function nlbRouteRows(journeys) {
  decorateNlbJourneys(journeys);
  return journeys.map((j) => ({
    o: "NLB",
    code: j.code,
    dir: j.dir,
    rid: j.routeId,
    orig: j.orig,
    dest: j.dest,
    stops: j.stops,
    onlyStops: j.onlyStops,
    optionalStops: j.optionalStops,
    patterns: j.patterns,
    ...(j.special || j.specialDeparture ? { special: true } : {}),
    ...(j.variant ? { v: j.variant, desc: j.orig.map((s, i) => `${s} > ${j.dest[i]}`) } : {}),
  }));
}
