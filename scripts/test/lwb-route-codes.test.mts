import assert from "node:assert/strict";
import { test } from "node:test";
import { lwbRouteCodesFrom } from "../lib/lwb-route-codes.mts";

const feature = (companyCode: string, routeName: string) => ({
  type: "Feature",
  properties: { companyCode, routeName },
  geometry: {
    type: "LineString",
    coordinates: [
      [114, 22],
      [114.1, 22.1],
    ],
  },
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
