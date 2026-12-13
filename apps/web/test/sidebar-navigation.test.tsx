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

it("routes a sidebar section item to its main-page section", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.setItem("hkbus.lang", "en");
  document.body.innerHTML = '<div id="root"></div>';
  const root = createRoot(document.getElementById("root")!);
  const onJumpToSection = vi.fn();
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
            sections: ["location", "bus-stops"],
            triggerRef: { current: null },
            onToggleExpanded: () => {},
            onCloseMobile,
            onOpenNearby: () => {},
            onOpenSearch: () => {},
            onJumpToSection,
          }),
        ),
      ),
    );

    const sectionButton = [...document.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Bus stops"),
    );
    expect(sectionButton).toBeDefined();
    act(() => sectionButton!.click());
    expect(onJumpToSection).toHaveBeenCalledWith("bus-stops");
    expect(onCloseMobile).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
  }
});
