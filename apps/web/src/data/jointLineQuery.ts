import { useMemo } from "react";
import { useQueries } from "@tanstack/react-query";
import type { JointJourney, RouteEntry } from "@hkbus/core";
import { fetchRouteStops, routeStopsKey } from "./routes.js";
import type { StopIndex } from "./stopIndex.js";
import { useLanguage } from "../i18n.js";
import { jointLineChoices, jointRowsOf, type JointLineChoices } from "./jointLine.js";

/**
 * The joint line's switches, with the stop sequences they need.
 *
 * Split from `jointLine.ts` so the rules stay a pure function over rows and journeys: this file
 * is only the fetching, and everything the pills say is decided by a function a test can call.
 *
 * The two companies publish stop sequences in different places and neither is on the line page
 * already — KMB's come from a feed call per (route, direction, service type), Citybus's are
 * baked into the catalogue. Both are fetched through the same function the line page uses for
 * its own stop list and under the same query key, so the row the rider is looking at costs
 * nothing extra and a joint number costs only the sequences it has not already got.
 */
export function useJointLine(input: {
  entry: RouteEntry | null;
  index: StopIndex | undefined;
  routes: readonly RouteEntry[];
  origin: { lat: number; lng: number };
}): JointLineChoices | null {
  const { entry, index, routes, origin } = input;
  const { lang } = useLanguage();

  const rows = useMemo(
    () => (entry && index ? jointRowsOf(routes, entry) : []),
    [entry, index, routes],
  );

  const sequences = useQueries({
    queries: rows.map((row) => ({
      queryKey: ["route-stops", routeStopsKey(row)],
      queryFn: ({ signal }) => fetchRouteStops(row, index as StopIndex, origin, signal),
      staleTime: 10 * 60 * 1000,
    })),
    combine: (results): string[][] | null =>
      results.every((result) => result.data)
        ? results.map((result) => (result.data?.rows ?? []).map((row) => row.stop.stopId))
        : null,
  });

  return useMemo(() => {
    if (!entry || !index || !sequences) return null;
    const journeys: JointJourney[] = rows.map((row, i) => ({
      operator: row.operator,
      code: row.code,
      direction: row.direction,
      serviceType: row.serviceType,
      variant: row.variant,
      origin: row.origin,
      destination: row.destination,
      stops: sequences[i] ?? [],
    }));
    return jointLineChoices({
      entry,
      rows,
      journeys,
      lang,
      stopAt: (operator, stopId) => index.byKey.get(`${operator}:${stopId}`),
    });
  }, [entry, index, rows, sequences, lang]);
}
