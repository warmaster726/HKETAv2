import assert from "node:assert/strict";
import { test } from "node:test";
import { lwbRouteCodesFrom } from "../lib/lwb-route-codes.mts";

const feature = (companyCode: string, routeName: string) => ({
  type: "Feature",
  properties: {
    companyCode,
    routeNameE: routeName,
    routeNameC: "Localized Chinese route name",
    routeId: "internal-id-not-a-route-code",
  },
  geometry: {
    type: "LineString",
    coordinates: [
      [114, 22],
      [114.1, 22.1],
    ],
  },
});

const legacyFeature = (companyCode: string, routeName: string) => ({
  ...feature(companyCode, routeName),
  properties: { companyCode, routeName },
});

test("extracts unique LWB and LWB+CTB printed route codes only", () => {
  const codes = Array.from({ length: 31 }, (_, index) => `A${30 + index}`);
  const result = lwbRouteCodesFrom({
    type: "FeatureCollection",
    features: [
      ...codes.map((code) => feature("LWB", code)),
      feature("LWB+CTB", "E31"),
      feature("KMB", "1"),
      feature("CTB", "2"),
      feature("LWB", codes[0]!),
    ],
  });
  assert.deepEqual(
    result,
    [...codes, "E31"].sort((a, b) => a.localeCompare(b, "en", { numeric: true })),
  );
});

test("continues to accept legacy routeName fields", () => {
  const codes = Array.from({ length: 31 }, (_, index) => `B${index + 1}`);
  const result = lwbRouteCodesFrom({
    type: "FeatureCollection",
    features: codes.map((code) => legacyFeature("LWB", code)),
  });
  assert.deepEqual(
    result,
    [...codes].sort((a, b) => a.localeCompare(b, "en", { numeric: true })),
  );
});

test("prefers the current routeNameE field when legacy aliases are also present", () => {
  const codes = Array.from({ length: 31 }, (_, index) => `C${index + 1}`);
  const result = lwbRouteCodesFrom({
    features: codes.map((code) => ({
      ...legacyFeature("LWB", `OLD${code}`),
      properties: { companyCode: "LWB", routeName: `OLD${code}`, routeNameE: code },
    })),
  });
  assert.deepEqual(
    result,
    [...codes].sort((a, b) => a.localeCompare(b, "en", { numeric: true })),
  );
});

test("refuses an LWB-owned record without a recognizable printed route code", () => {
  assert.throws(
    () =>
      lwbRouteCodesFrom({
        features: [
          ...Array.from({ length: 31 }, (_, index) => feature("LWB", `A${index + 1}`)),
          { type: "Feature", properties: { companyCode: "LWB", routeId: 1234 } },
        ],
      }),
    /without a recognized route code/,
  );
});

test("refuses an implausibly small source response rather than publishing an empty ownership table", () => {
  assert.throws(() => lwbRouteCodesFrom({ features: [feature("LWB", "A30")] }), /implausible/);
});
