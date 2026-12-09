#!/usr/bin/env python3
"""Build the checked-in official MTR/Light Rail coordinate index.

Coordinate source: Lands Department GeoCommunity Database (iGeoCom), published on
DATA.GOV.HK as GeoJSON. Station/route identifiers and names come from MTR's official
station and Light Rail routes/stops CSVs. The join is by normalized English name;
Chinese names are checked as a second independent cross-check.

The script intentionally fails closed if a future release adds, removes, or renames a
station without a matching coordinate. Do not substitute OpenStreetMap or guessed
coordinates: update/verify the official mapping first.
"""

from __future__ import annotations

import csv
import io
import json
import re
import ssl
import sys
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT_FILE = ROOT / "data" / "rail-stations.index.json"

MTR_STATIONS_URL = "https://opendata.mtr.com.hk/data/mtr_lines_and_stations.csv"
LIGHT_RAIL_STOPS_URL = "https://opendata.mtr.com.hk/data/light_rail_routes_and_stops.csv"
IGEO_COM_URL = (
    "https://open.hkmapservice.gov.hk/OpenData/directDownload"
    "?productName=iGeoCom&sheetName=iGeoCom&productFormat=GEOJSON"
)

DATA_GOV_IGEO_COM_PAGE = (
    "https://data.gov.hk/en-data/dataset/"
    "hk-landsd-openmap-development-hkms-digital-geocom"
)
_DATA_GOV_MTR_PAGE = (
    "https://data.gov.hk/en-data/dataset/"
    "mtr-data-routes-fares-barrier-free-facilities"
)

# open.hkmapservice.gov.hk omits the Hongkong Post SSL CA 3 - 17 intermediate
# from its TLS handshake. Append that public intermediate only for iGeoCom; normal
# system roots, hostname checks, and expiry validation remain in force.
IGEO_COM_ADDITIONAL_CA = (
    ROOT / "scripts" / "lib" / "certificates" / "hkpost-ecert-ssl-ca-3-17.pem"
)

USER_AGENT = "HKETA rail-coordinate-index builder/1.0"


def download(url: str, *, additional_ca: Path | None = None) -> bytes:
    context = ssl.create_default_context()
    if additional_ca is not None:
        context.load_verify_locations(cafile=additional_ca)
    request = urllib.request.Request(
        url,
        headers={"User-Agent": USER_AGENT, "Accept": "application/json,text/csv,*/*"},
    )
    with urllib.request.urlopen(request, timeout=90, context=context) as response:
        if response.status != 200:
            raise RuntimeError(f"HTTP {response.status} downloading {url}")
        return response.read()


def csv_rows(url: str) -> list[dict[str, str]]:
    text = download(url).decode("utf-8-sig")
    return list(csv.DictReader(io.StringIO(text)))


def english_key(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", value.casefold())


def chinese_key(value: str) -> str:
    # iGeoCom prefixes railway names and suffixes them with 站. It uses 荔 where
    # MTR's source CSV uses the visually variant 茘 for Lai King/Lai Chi Kok.
    value = value.replace("香港鐵路", "").replace("輕鐵－", "").replace("輕鐵-", "")
    value = value.removesuffix("站").replace("茘", "荔")
    return re.sub(r"\s+", "", value)


def feature_index(features: list[dict], mode: str) -> dict[str, dict]:
    indexed: dict[str, dict] = {}
    for feature in features:
        properties = feature.get("properties") or {}
        if properties.get("TYPE") != mode:
            continue
        raw_name = str(properties.get("ENGLISHNAME") or "").strip()
        if mode == "RSN":
            raw_name = raw_name.removeprefix("Mass Transit Railway ").removesuffix(" Station")
        elif mode == "LRA":
            raw_name = raw_name.removeprefix("LR-")
        key = english_key(raw_name)
        if not key:
            continue
        if key in indexed:
            raise RuntimeError(f"Duplicate iGeoCom {mode} name after normalization: {raw_name}")
        indexed[key] = feature
    return indexed


def point(feature: dict, label: str) -> tuple[float, float]:
    geometry = feature.get("geometry") or {}
    coords = geometry.get("coordinates") or []
    if geometry.get("type") != "Point" or len(coords) < 2:
        raise RuntimeError(f"{label}: expected a GeoJSON Point")
    lng, lat = float(coords[0]), float(coords[1])
    if not (113.7 < lng < 114.5 and 22.1 < lat < 22.6):
        raise RuntimeError(f"{label}: out-of-Hong-Kong coordinate {lat},{lng}")
    return round(lat, 6), round(lng, 6)


def verify_chinese(official_name: str, feature: dict, mode: str, label: str) -> None:
    source_name = str(feature["properties"].get("CHINESENAME") or "")
    if mode == "RSN":
        source_name = source_name.removeprefix("香港鐵路")
    else:
        source_name = source_name.removeprefix("輕鐵－").removeprefix("輕鐵-")
    if chinese_key(official_name) != chinese_key(source_name):
        raise RuntimeError(
            f"{label}: Chinese-name cross-check failed: "
            f"MTR={official_name!r}, iGeoCom={source_name!r}"
        )


def sort_route(route: str) -> tuple[int, str]:
    match = re.match(r"(\d+)", route)
    return (int(match.group(1)) if match else 10**9, route)


def main() -> None:
    mtr_rows = csv_rows(MTR_STATIONS_URL)
    lrt_rows = csv_rows(LIGHT_RAIL_STOPS_URL)

    with zipfile.ZipFile(io.BytesIO(download(IGEO_COM_URL, additional_ca=IGEO_COM_ADDITIONAL_CA))) as archive:
        candidates = [name for name in archive.namelist() if name.lower().endswith(".geojson")]
        if len(candidates) != 1:
            raise RuntimeError(f"Expected one GeoJSON in the iGeoCom ZIP, got {candidates}")
        igeocom = json.loads(archive.read(candidates[0]))

    features = igeocom.get("features") or []
    mtr_features = feature_index(features, "RSN")
    lrt_features = feature_index(features, "LRA")

    mtr: dict[str, dict] = {}
    for row in mtr_rows:
        code = (row.get("Station Code") or "").strip()
        if not code:
            continue
        english = (row.get("English Name") or "").strip()
        chinese = (row.get("Chinese Name") or "").strip()
        entry = mtr.setdefault(
            code,
            {"name": {"en": english, "tc": chinese}, "lines": set()},
        )
        if entry["name"] != {"en": english, "tc": chinese}:
            raise RuntimeError(f"MTR station code {code} has conflicting names")
        line = (row.get("Line Code") or "").strip()
        if line:
            entry["lines"].add(line)

    light_rail: dict[str, dict] = {}
    for row in lrt_rows:
        stop_id = (row.get("Stop ID") or "").strip()
        if not stop_id:
            continue
        english = (row.get("English Name") or "").strip()
        chinese = (row.get("Chinese Name") or "").strip()
        entry = light_rail.setdefault(
            stop_id,
            {"name": {"en": english, "tc": chinese}, "routes": set()},
        )
        if entry["name"] != {"en": english, "tc": chinese}:
            raise RuntimeError(f"Light Rail stop ID {stop_id} has conflicting names")
        route = (row.get("Line Code") or "").strip()
        if route:
            entry["routes"].add(route)

    def coordinate_row(identifier: str, entry: dict, indexed: dict[str, dict], mode: str) -> dict:
        english = entry["name"]["en"]
        feature = indexed.get(english_key(english))
        if feature is None:
            raise RuntimeError(f"No official iGeoCom {mode} coordinate for {identifier} {english!r}")
        verify_chinese(entry["name"]["tc"], feature, mode, f"{identifier} {english}")
        lat, lng = point(feature, f"{identifier} {english}")
        if mode == "RSN":
            return {
                "stationCode": identifier,
                "name": entry["name"],
                "lat": lat,
                "lng": lng,
                "lines": sorted(entry["lines"]),
            }
        return {
            "stationId": identifier,
            "name": entry["name"],
            "lat": lat,
            "lng": lng,
            "routes": sorted(entry["routes"], key=sort_route),
        }

    mtr_stations = [
        coordinate_row(code, entry, mtr_features, "RSN")
        for code, entry in sorted(mtr.items(), key=lambda item: item[1]["name"]["en"].casefold())
    ]
    light_rail_stops = [
        coordinate_row(stop_id, entry, lrt_features, "LRA")
        for stop_id, entry in sorted(light_rail.items(), key=lambda item: int(item[0]))
    ]

    if len(mtr_stations) != 97 or len(light_rail_stops) != 68:
        raise RuntimeError(
            f"Unexpected official identifier coverage: {len(mtr_stations)} MTR stations, "
            f"{len(light_rail_stops)} Light Rail stops"
        )
    if any(not station["lines"] for station in mtr_stations):
        raise RuntimeError("At least one MTR station has no line code")
    if any(not stop["routes"] for stop in light_rail_stops):
        raise RuntimeError("At least one Light Rail stop has no route number")

    payload = {
        "schemaVersion": 1,
        "sources": {
            "coordinates": {
                "publisher": "Lands Department, Government of the Hong Kong Special Administrative Region",
                "dataset": "GeoCommunity Database (iGeoCom)",
                "page": DATA_GOV_IGEO_COM_PAGE,
                "download": IGEO_COM_URL,
            },
            "stationAndRouteIds": {
                "publisher": "MTR Corporation Limited",
                "dataset": "MTR routes, fares and barrier-free facilities",
                "page": _DATA_GOV_MTR_PAGE,
                "mtrStationsCsv": MTR_STATIONS_URL,
                "lightRailRoutesAndStopsCsv": LIGHT_RAIL_STOPS_URL,
            },
            "attribution": (
                "Location coordinates © Lands Department, Government of the Hong Kong Special Administrative Region, "
                "via DATA.GOV.HK. Station and route identifiers/names © MTR Corporation Limited, via DATA.GOV.HK."
            ),
        },
        "mtrStations": mtr_stations,
        "lightRailStops": light_rail_stops,
    }
    OUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    OUT_FILE.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {OUT_FILE.relative_to(ROOT)}: {len(mtr_stations)} MTR stations, {len(light_rail_stops)} Light Rail stops")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"rail index build failed: {error}", file=sys.stderr)
        raise
