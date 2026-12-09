import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SaxesParser } from "saxes";
import proj4 from "proj4";
import { fetchRawSourceText } from "./raw-source.mts";

const CACHE_DIR = new URL("../../.cache/td/", import.meta.url).pathname;
export const TD_GMB_XML = {
  routes: "https://static.data.gov.hk/td/routes-fares-xml/ROUTE_GMB.xml",
  routeStops: "https://static.data.gov.hk/td/routes-fares-xml/RSTOP_GMB.xml",
  stops: "https://static.data.gov.hk/td/routes-fares-xml/STOP_GMB.xml",
  fares: "https://static.data.gov.hk/td/routes-fares-xml/FARE_GMB.xml",
} as const;

// EPSG:2326 (HK1980 Grid) -> EPSG:4326. The seven-parameter datum shift is part of
// the official CRS definition; raw X/Y values must never be emitted as lat/lng.
proj4.defs(
  "EPSG:2326",
  "+proj=tmerc +lat_0=22.31213333333334 +lon_0=114.1785555555556 +k=1 +x_0=836694.05 +y_0=819069.8 +ellps=intl +towgs84=-162.619,-276.959,-161.764,0.067753,-2.24365,-1.15883,-1.09425 +units=m +no_defs",
);

export type XmlRow = Record<string, string>;

export function parseXmlRows(xml: string, recordTag: string): XmlRow[] {
  const parser = new SaxesParser({ xmlns: false });
  const rows: XmlRow[] = [];
  let current: XmlRow | null = null;
  let tag = "";
  let value = "";
  parser.on("opentag", (node) => {
    tag = node.name;
    if (node.name === recordTag) current = {};
    value = "";
  });
  parser.on("text", (text) => {
    value += text;
  });
  parser.on("cdata", (text) => {
    value += text;
  });
  parser.on("closetag", (node) => {
    if (current && node.name === tag && node.name !== recordTag) current[node.name] = value.trim();
    if (node.name === recordTag && current) {
      rows.push(current);
      current = null;
    }
    tag = "";
    value = "";
  });
  parser.write(xml).close();
  return rows;
}

async function sourceText(url: string, refresh: boolean): Promise<string> {
  const path = join(CACHE_DIR, url.split("/").at(-1)!);
  if (!refresh && existsSync(path)) return readFileSync(path, "utf8").replace(/^\uFEFF/, "");
  const text = await fetchRawSourceText(url, {
    retries: 4,
    timeoutMs: 90_000,
    refreshCache: refresh,
    // A due GMB refresh must be fresh. A stale TD file may only serve non-due builds that
    // explicitly reuse the last validated artefact; otherwise staging a "fresh" OD matrix would
    // silently promote old data.
    staleIfTransientError: !refresh,
  });
  if (text === null) throw new Error(`TD XML source unavailable: ${url}`);
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(path, text.replace(/^\uFEFF/, ""));
  return text.replace(/^\uFEFF/, "");
}

export interface TdGmbXml {
  routes: XmlRow[];
  routeStops: XmlRow[];
  stops: XmlRow[];
  fares: XmlRow[];
  generated: Record<string, string | null>;
}

export async function loadTdGmbXml(refresh = false): Promise<TdGmbXml> {
  const entries = await Promise.all(
    Object.entries(TD_GMB_XML).map(async ([key, url]) => {
      const xml = await sourceText(url, refresh);
      const generated = /<dataroot\b[^>]*\bgenerated="([^"]+)"/i.exec(xml)?.[1] ?? null;
      const record =
        key === "routes"
          ? "ROUTE"
          : key === "routeStops"
            ? "RSTOP"
            : key === "stops"
              ? "STOP"
              : "FARE";
      return [key, parseXmlRows(xml, record), generated] as const;
    }),
  );
  const data: Record<string, XmlRow[] | Record<string, string | null>> = {};
  const generated: Record<string, string | null> = {};
  for (const [key, rows, timestamp] of entries) {
    data[key] = rows;
    generated[key] = timestamp;
  }
  return { ...data, generated } as TdGmbXml;
}

export function hk1980ToWgs84(easting: number, northing: number): [lng: number, lat: number] {
  if (!Number.isFinite(easting) || !Number.isFinite(northing))
    throw new Error("Invalid HK1980 coordinate");
  const [lng, lat] = proj4("EPSG:2326", "EPSG:4326", [easting, northing]);
  if (
    !Number.isFinite(lng) ||
    !Number.isFinite(lat) ||
    lat < 21 ||
    lat > 24 ||
    lng < 112 ||
    lng > 116
  ) {
    throw new Error(
      `HK1980 transform produced out-of-range WGS84 coordinate: ${easting},${northing} -> ${lng},${lat}`,
    );
  }
  return [lng, lat];
}
