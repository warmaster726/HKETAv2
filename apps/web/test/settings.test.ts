import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LanguageProvider } from "../src/i18n.js";
import { nextSegmentedIndex, SettingsBar } from "../src/components.js";

const render = () =>
  renderToStaticMarkup(
    createElement(
      LanguageProvider,
      null,
      createElement(SettingsBar, { theme: "system", onThemeChange: () => {} }),
    ),
  );

describe("keyboard-accessible preference controls", () => {
  it("keeps one tab stop in each radio group and labels both settings", () => {
    const html = render();
    expect(html.match(/role="radiogroup"/g)).toHaveLength(2);
    expect(html.match(/role="radio"/g)).toHaveLength(5);
    expect(html.match(/aria-checked="true"/g)).toHaveLength(2);
    expect(html.match(/tabindex="0"/g)).toHaveLength(2);
    expect(html.match(/tabindex="-1"/g)).toHaveLength(3);
    expect(html).toContain('aria-label="Language"');
    expect(html).toContain('aria-label="Appearance"');
    expect(html).toContain('aria-orientation="horizontal"');
  });

  it.each([
    [0, "ArrowRight", 3, 1],
    [2, "ArrowRight", 3, 0],
    [0, "ArrowLeft", 3, 2],
    [2, "ArrowLeft", 3, 1],
    [1, "Home", 3, 0],
    [1, "End", 3, 2],
  ] as const)("moves radio index %i with %s", (current, key, count, expected) => {
    expect(nextSegmentedIndex(current, key, count)).toBe(expected);
  });

  it("does not intercept unrelated keys or invalid radio indexes", () => {
    expect(nextSegmentedIndex(0, "Tab", 3)).toBeNull();
    expect(nextSegmentedIndex(-1, "ArrowRight", 3)).toBeNull();
    expect(nextSegmentedIndex(3, "ArrowLeft", 3)).toBeNull();
    expect(nextSegmentedIndex(0, "ArrowRight", 0)).toBeNull();
  });
});
