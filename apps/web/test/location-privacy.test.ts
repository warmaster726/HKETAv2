// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useAutoLocation } from "../src/data/location.js";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("follows the rider without writing their position to the device", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("isSecureContext", true);
  // What an earlier build left behind must go, not just stop being updated.
  localStorage.setItem("hkbus.lastFix", JSON.stringify({ lat: 22.4, lng: 114.2, at: Date.now() }));
  let report: PositionCallback = () => {};
  vi.stubGlobal("navigator", {
    geolocation: {
      watchPosition: (success: PositionCallback) => ((report = success), 1),
      clearWatch: () => {},
    },
  });
  let latest: ReturnType<typeof useAutoLocation> | undefined;
  function Probe() {
    latest = useAutoLocation({ lat: 22.28, lng: 114.16, label: "fallback" });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Probe)));
  expect(latest!.position.source).toBe("default");

  await act(async () =>
    report({ coords: { latitude: 22.3, longitude: 114.17, accuracy: 10 } } as GeolocationPosition),
  );
  expect(latest!.position).toMatchObject({ source: "gps", lat: 22.3, lng: 114.17 });
  expect(localStorage.length).toBe(0);
  await act(async () => root.unmount());
});
