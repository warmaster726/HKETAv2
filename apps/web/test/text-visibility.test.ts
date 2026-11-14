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
      triggerRef: { current: null },
      onToggleExpanded: noop,
      onCloseMobile: noop,
      onOpenNearby: noop,
      onOpenSearch: noop,
    }),
  );

  expect(html).toContain("Second feature");
  expect(html).toContain("In preparation");
  expect(html).toContain("break-words");
  expect(html).not.toContain("truncate");
});

it("wraps the complete back-navigation label on detail screens", () => {
  const label = "Kowloon Bay (Zero Carbon Building and nearby interchange)";
  const html = render(createElement(BackBar, { label, onBack: noop }));

  expect(html).toContain(label);
  expect(html).toContain("break-words");
  expect(html).not.toContain("truncate");
});
