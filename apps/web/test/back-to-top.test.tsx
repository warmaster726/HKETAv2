// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/i18n.js";
import { Sidebar } from "../src/Sidebar.js";

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

it("offers back-to-top inside sidebar navigation without covering app content", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const matchMedia = vi.fn().mockReturnValue({ matches: false });
  vi.stubGlobal("matchMedia", matchMedia);
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal(
    "requestAnimationFrame",
    vi.fn(() => 1),
  );
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
  localStorage.setItem("hkbus.lang", "en");
  document.body.innerHTML = '<div id="root"></div>';
  const root = createRoot(document.getElementById("root")!);
  const onCloseMobile = vi.fn();

  try {
    act(() =>
      root.render(
        createElement(
          LanguageProvider,
          null,
          createElement(Sidebar, {
            expanded: true,
            mobileOpen: false,
            currentPage: "nearby",
            sections: ["location"],
            triggerRef: { current: null },
            onToggleExpanded: () => {},
            onCloseMobile,
            onOpenNearby: () => {},
            onOpenSearch: () => {},
            onJumpToSection: () => {},
          }),
        ),
      ),
    );

    expect(document.querySelector('button[aria-label="Back to top"]')).toBeNull();

    Object.defineProperty(window, "scrollY", { configurable: true, value: 500 });
    act(() => window.dispatchEvent(new Event("scroll")));
    const button = document.querySelector<HTMLButtonElement>('button[aria-label="Back to top"]')!;
    expect(button.closest("nav")).not.toBeNull();
    expect(button.className).toContain("w-full");
    expect(button.className).not.toContain("fixed");

    act(() => button.focus());
    Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
    act(() => window.dispatchEvent(new Event("scroll")));
    expect(button.isConnected).toBe(true);
    act(() => button.blur());
    expect(document.querySelector('button[aria-label="Back to top"]')).toBeNull();

    Object.defineProperty(window, "scrollY", { configurable: true, value: 500 });
    act(() => window.dispatchEvent(new Event("scroll")));
    const visibleButton = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Back to top"]',
    )!;
    act(() => visibleButton.click());
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
    expect(onCloseMobile).toHaveBeenCalledOnce();
    matchMedia.mockReturnValue({ matches: true });
    act(() => visibleButton.click());
    expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: "auto" });
    onCloseMobile.mockClear();
    act(() =>
      root.render(
        createElement(
          LanguageProvider,
          null,
          createElement(Sidebar, {
            expanded: true,
            mobileOpen: true,
            currentPage: "nearby",
            sections: ["location"],
            triggerRef: { current: null },
            onToggleExpanded: () => {},
            onCloseMobile,
            onOpenNearby: () => {},
            onOpenSearch: () => {},
            onJumpToSection: () => {},
          }),
        ),
      ),
    );
    expect(
      document.querySelector("#mobile-navigation button[aria-label='Back to top']"),
    ).not.toBeNull();
    act(() =>
      document
        .querySelector<HTMLButtonElement>("#mobile-navigation button[aria-label='Back to top']")!
        .click(),
    );
    expect(onCloseMobile).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
  }
});
