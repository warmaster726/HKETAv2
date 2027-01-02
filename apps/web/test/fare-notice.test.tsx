// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FareAdjustmentNotice } from "../src/FareAdjustmentNotice.js";
import { LanguageProvider } from "../src/i18n.js";
import {
  FARE_NOTICE_ACK_KEY,
  FARE_NOTICE_EFFECTIVE_DAY,
  FARE_NOTICE_GRACE_DAYS,
  fareNoticeLastDay,
  formatFareNoticeDate,
  isFareNoticeExpired,
  readFareNoticeAcknowledged,
  shouldShowFareNotice,
  writeFareNoticeAcknowledged,
} from "../src/data/fareNotice.js";

/** Noon in Hong Kong on the given day, as a timestamp. */
const hkNoon = (day: string) => Date.parse(`${day}T04:00:00Z`);

let root: Root | null = null;

function renderNotice(now: number) {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
  act(() =>
    root!.render(
      createElement(LanguageProvider, null, createElement(FareAdjustmentNotice, { now })),
    ),
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "requestAnimationFrame",
    vi.fn((callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    }),
  );
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  localStorage.clear();
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  document.body.innerHTML = "";
  document.body.style.overflow = "";
  vi.unstubAllGlobals();
});

describe("fare notice lifecycle", () => {
  it("stays visible through the grace period and is deprecated after it", () => {
    expect(fareNoticeLastDay()).toBe("2027-01-10");
    expect(FARE_NOTICE_GRACE_DAYS).toBe(7);
    expect(FARE_NOTICE_EFFECTIVE_DAY).toBe("2027-01-03");

    // Before, on, and shortly after the effective day.
    expect(shouldShowFareNotice({ now: hkNoon("2027-01-02") })).toBe(true);
    expect(shouldShowFareNotice({ now: hkNoon("2027-01-03") })).toBe(true);
    expect(shouldShowFareNotice({ now: hkNoon("2027-01-07") })).toBe(true);
    // The last grace day still shows; the day after does not.
    expect(shouldShowFareNotice({ now: hkNoon("2027-01-10") })).toBe(true);
    expect(shouldShowFareNotice({ now: hkNoon("2027-01-11") })).toBe(false);
    expect(shouldShowFareNotice({ now: hkNoon("2027-06-01") })).toBe(false);
  });

  it("counts the grace period in Hong Kong days, not device days", () => {
    // 2027-01-10 23:59 in Hong Kong is still the last visible day;
    // 2027-01-11 00:00 in Hong Kong is already deprecated.
    expect(isFareNoticeExpired(Date.parse("2027-01-10T15:59:00Z"))).toBe(false);
    expect(isFareNoticeExpired(Date.parse("2027-01-10T16:00:00Z"))).toBe(true);
  });

  it("is deprecated once acknowledged, at any date", () => {
    expect(shouldShowFareNotice({ now: hkNoon("2027-01-02"), acknowledged: true })).toBe(false);
    expect(shouldShowFareNotice({ now: hkNoon("2027-01-03"), acknowledged: true })).toBe(false);
    expect(shouldShowFareNotice({ now: hkNoon("2027-01-20"), acknowledged: true })).toBe(false);
  });

  it("records the acknowledgement on the device under a per-notice key", () => {
    expect(readFareNoticeAcknowledged()).toBe(false);
    writeFareNoticeAcknowledged();
    expect(localStorage.getItem(FARE_NOTICE_ACK_KEY)).toBe("1");
    expect(readFareNoticeAcknowledged()).toBe(true);
  });

  it("names the effective day in both languages", () => {
    expect(formatFareNoticeDate("en")).toContain("2027");
    expect(formatFareNoticeDate("en")).toContain("January");
    expect(formatFareNoticeDate("tc")).toContain("2027");
  });
});

describe("fare notice popup", () => {
  it("pops up with the adjustment and the effective date, in English", () => {
    localStorage.setItem("hkbus.lang", "en");
    renderNotice(hkNoon("2027-01-02"));

    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.textContent).toContain("Fare adjustment from");
    expect(dialog.textContent).toContain("2027");
    expect(dialog.textContent).toContain("January");
    expect(dialog.textContent).toContain("7.3% to 9%");
    expect(dialog.textContent).toContain("published fare");
    expect(dialog.textContent).toContain("before you board");
    expect(
      [...document.querySelectorAll("button")].some((button) =>
        button.textContent?.includes("Got it"),
      ),
    ).toBe(true);
    // The page behind the popup is locked while it is open.
    expect(document.body.style.overflow).toBe("hidden");
  });

  it("speaks Traditional Chinese when the interface is Chinese", () => {
    localStorage.setItem("hkbus.lang", "tc");
    renderNotice(hkNoon("2027-01-02"));

    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("車資調整");
    expect(dialog.textContent).toContain("7.3%");
    expect(dialog.textContent).toContain("知道了");
    expect(dialog.textContent).not.toContain("Fare adjustment");
  });

  it("does not pop up once acknowledged or once expired", () => {
    localStorage.setItem("hkbus.lang", "en");
    localStorage.setItem(FARE_NOTICE_ACK_KEY, "1");
    renderNotice(hkNoon("2027-01-02"));
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    act(() => root!.unmount());
    root = null;
    localStorage.removeItem(FARE_NOTICE_ACK_KEY);
    renderNotice(hkNoon("2027-01-11"));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("acknowledging dismisses the popup and keeps it dismissed", () => {
    localStorage.setItem("hkbus.lang", "en");
    renderNotice(hkNoon("2027-01-02"));

    const acknowledge = [...document.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Got it"),
    )!;
    act(() => acknowledge.click());

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(readFareNoticeAcknowledged()).toBe(true);
    expect(document.body.style.overflow).toBe("");

    // A fresh mount — the next load — stays dismissed.
    act(() => root!.unmount());
    root = null;
    renderNotice(hkNoon("2027-01-02"));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("Escape counts as acknowledging, and the backdrop does not", () => {
    localStorage.setItem("hkbus.lang", "en");
    renderNotice(hkNoon("2027-01-02"));

    // A stray tap on the backdrop must not count as having read the notice.
    const backdrop = document.querySelector('[aria-hidden="true"]')!;
    act(() => backdrop.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(readFareNoticeAcknowledged()).toBe(false);

    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(readFareNoticeAcknowledged()).toBe(true);
  });
});
