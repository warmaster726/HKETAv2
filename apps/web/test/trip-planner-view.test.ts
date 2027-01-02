// @vitest-environment jsdom
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/i18n.js";
import { TripPlannerView } from "../src/views/TripPlannerView.js";

const NOW = Date.UTC(2027, 0, 2, 1, 30); // 09:30 Hong Kong

function mount() {
  vi.useFakeTimers({ shouldAdvanceTime: false });
  vi.setSystemTime(NOW);
  vi.stubGlobal("localStorage", { getItem: () => "en", setItem: () => undefined });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // The rail station index is fetched by the view; no stations are needed for these checks.
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ mtrStations: [] }), { status: 200 })),
  );

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  act(() => {
    root.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          LanguageProvider,
          null,
          createElement(TripPlannerView, {
            index: { stops: [], byKey: new Map() } as never,
            routes: [],
            position: { lat: 22.3, lng: 114.17, label: "location.central", source: "default" },
            backLabel: "Back",
            onBack: () => undefined,
          }),
        ),
      ),
    );
  });
  return { container, unmount: () => act(() => root.unmount()) };
}

function press(container: HTMLElement, label: string) {
  const button = [...container.querySelectorAll("button")].find(
    (node) => node.textContent?.trim() === label,
  );
  expect(button, `button "${label}"`).toBeTruthy();
  act(() => button!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}

function setTime(container: HTMLElement, value: string) {
  const input = container.querySelector<HTMLInputElement>('input[type="time"]');
  expect(input, "time input").toBeTruthy();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input!, value);
    input!.dispatchEvent(new Event("input", { bubbles: true }));
    input!.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("trip planner view: time out of range", () => {
  it("shows a +1d marker for a time earlier than now instead of rejecting it", () => {
    const { container, unmount } = mount();
    press(container, "Depart at");
    setTime(container, "08:00"); // 90 minutes before 09:30 HK
    expect(container.textContent).toContain("+1d");
    expect(container.textContent).toContain("Earlier than now");
    expect(container.textContent).not.toContain("already passed");
    unmount();
  });

  it("shows no day marker for a later time today, and +1d for just one minute before now", () => {
    const { container, unmount } = mount();
    press(container, "Arrive by");
    setTime(container, "10:00");
    expect(container.textContent).not.toContain("+1d");
    expect(container.textContent).not.toContain("Earlier than now");
    setTime(container, "09:29");
    expect(container.textContent).toContain("+1d");
    unmount();
  });

  it("keeps the invalid-time warning for malformed input", () => {
    const { container, unmount } = mount();
    press(container, "Depart at");
    setTime(container, "");
    expect(container.textContent).toContain("Enter a time as HH:MM");
    unmount();
  });
});
