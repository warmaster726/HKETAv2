import { writeFile } from "node:fs/promises";
import { nlbPageData, nlbPatternMetadata } from "./lib/nlb-patterns.mts";
import { NLB_WEBSITE_CA_CERTIFICATES } from "./lib/nlb-source.mts";
import { fetchRawSourceJson, fetchRawSourceText } from "./lib/raw-source.mts";
const read = async (url) => {
  const text = await fetchRawSourceText(url, {
    timeoutMs: 45_000,
    headers: { accept: "text/html" },
    // Only the NLB website has an incomplete chain; keep other hosts on normal roots.
    additionalCaCertificates: NLB_WEBSITE_CA_CERTIFICATES,
  });
  if (text === null) throw new Error(`NLB source not found: ${url}`);
  return text;
};
const initial = nlbPageData(await read("https://www.nlb.com.hk/en/route/1"));
const journeys: Record<string, ReturnType<typeof nlbPatternMetadata>> = {};
for (const listing of initial.routes.data.filter((route) => route.hasDetail)) {
  const id = listing.routeId;
  const detail =
    id === "1"
      ? initial["route-detail-1"].data
      : nlbPageData(await read(`https://www.nlb.com.hk/en/route/${id}`))[`route-detail-${id}`].data;
  if (!detail.stops?.length) throw new Error(`Missing stops for NLB journey ${id}`);
  const stopPayload = await fetchRawSourceJson<{ stops?: unknown[] }>(
    `https://rt.data.gov.hk/v2/transport/nlb/stop.php?action=list&routeId=${id}`,
  );
  const { stops } = stopPayload ?? {};
  journeys[id] = nlbPatternMetadata(detail, listing, stops);
}
await writeFile(
  new URL("../data/nlb-patterns.json", import.meta.url),
  JSON.stringify({
    source: "https://www.nlb.com.hk/en/route",
    stopIdNamespace: "nlb-api",
    generatedAt: new Date().toISOString(),
    journeys,
  }),
);
console.log(
  `NLB: ${Object.keys(journeys).length} official journey pages, ${Object.values(journeys).reduce((n, j) => n + j.patterns.length, 0)} pattern notes`,
);
