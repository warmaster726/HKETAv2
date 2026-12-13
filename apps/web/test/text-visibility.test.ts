import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { BackBar } from "../src/components.js";
import { LanguageProvider } from "../src/i18n.js";
import { Sidebar } from "../src/Sidebar.js";

const render = (node: ReactNode) =>
  renderToStaticMarkup(createElement(LanguageProvider, null, node));
const noop = () => {};

afterEach(() => vi.unstubAllGlobals());

it("shows complete labels in the expanded sidebar", () => {
  const html = render(
    createElement(Sidebar, {
      expanded: true,
      mobileOpen: false,
      currentPage: null,
      sections: ["location", "saved-lines", "bus-stops", "minibus-stops"],
      triggerRef: { current: null },
      onToggleExpanded: noop,
      onCloseMobile: noop,
      onOpenNearby: noop,
      onOpenSearch: noop,
      onJumpToSection: noop,
    }),
  );

  expect(html).toContain("Nearby stops");
  expect(html).toContain("Search routes or stops");
  expect(html).toContain("Jump to");
  expect(html).toContain("Saved lines");
  expect(html).toContain("Bus stops");
  expect(html).toContain("Minibus stops");
  expect(html).toContain("break-words");
  expect(html).not.toContain("truncate");
  // The planned second feature is not on screen: it has no row, no "in preparation" hint and
  // no disabled control a rider can press. Its wording lives in `PLANNED_MESSAGES` instead.
  expect(html).not.toContain("Second feature");
  expect(html).not.toContain("In preparation");
  expect(html).not.toContain("Coming up");
  expect(html).not.toContain("disabled");
});

it("wraps the complete back-navigation label on detail screens", () => {
  const label = "Kowloon Bay (Zero Carbon Building and nearby interchange)";
  const html = render(createElement(BackBar, { label, onBack: noop }));

  expect(html).toContain(label);
  expect(html).toContain("break-words");
  expect(html).not.toContain("truncate");
});
