import test from "node:test";
import assert from "node:assert/strict";
import { hk1980ToWgs84, parseXmlRows } from "../lib/td-gmb-xml.mts";

test("TD GMB XML parser reads decoded leaf values", () => {
  assert.deepEqual(
    parseXmlRows("<root><ITEM><NAME>A &amp; B</NAME><ID>12</ID></ITEM></root>", "ITEM"),
    [{ NAME: "A & B", ID: "12" }],
  );
});

test("HK1980 coordinates are transformed to WGS84 longitude, latitude", () => {
  const [lng, lat] = hk1980ToWgs84(836561, 815610);
  assert.ok(Math.abs(lng - 114.1797) < 0.001);
  assert.ok(Math.abs(lat - 22.2794) < 0.001);
  assert.ok(lng > 112 && lng < 116);
  assert.ok(lat > 21 && lat < 24);
});
