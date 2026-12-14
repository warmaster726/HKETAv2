// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { BackToTopButton } from "../src/BackToTopButton.js";
import { LanguageProvider } from "../src/i18n.js";

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

it("offers a floating back-to-top button only after scrolling and offsets the update notice", () => {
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

  try {
    act(() => root.render(createElement(LanguageProvider, null, createElement(BackToTopButton))));

    const button = document.querySelector<HTMLButtonElement>('button[aria-label="Back to top"]')!;
    expect(button.parentElement?.hidden).toBe(true);

    Object.defineProperty(window, "scrollY", { configurable: true, value: 500 });
    act(() => window.dispatchEvent(new Event("scroll")));
    expect(button.parentElement?.hidden).toBe(false);
    expect(button.parentElement?.getAttribute("aria-hidden")).toBe("false");
    expect(button.className).toContain("fixed");
    expect(button.className).toContain("pointer-events-auto");
    expect(button.parentElement?.className).toContain("pointer-events-none");
    act(() => button.click());
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
    matchMedia.mockReturnValue({ matches: true });
    act(() => button.click());
    expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: "auto" });
    act(() => button.focus());
    expect(document.activeElement).toBe(button);
    Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
    act(() => window.dispatchEvent(new Event("scroll")));
    expect(button.parentElement?.hidden).toBe(false);
    act(() => button.blur());
    expect(button.parentElement?.hidden).toBe(true);
    Object.defineProperty(window, "scrollY", { configurable: true, value: 500 });
    act(() => window.dispatchEvent(new Event("scroll")));

    act(() =>
      root.render(
        createElement(
          LanguageProvider,
          null,
          createElement(BackToTopButton, { updateNotice: true }),
        ),
      ),
    );
    expect(button.style.bottom).toContain("5.25rem");

    act(() =>
      root.render(
        createElement(LanguageProvider, null, createElement(BackToTopButton, { hidden: true })),
      ),
    );
    expect(button.parentElement?.hidden).toBe(true);
    expect(button.parentElement?.getAttribute("aria-hidden")).toBe("true");
    expect(button.tabIndex).toBe(-1);
  } finally {
    act(() => root.unmount());
  }
});
