// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MESSAGES } from "@hkbus/core";
import { LanguageProvider, useLanguage } from "../src/i18n.js";

let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  document.head.innerHTML =
    '<meta name="description" content="initial"><link rel="manifest" href="/manifest.webmanifest">';
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
function Switch() {
  const { lang, setLang } = useLanguage();
  return createElement("button", { onClick: () => setLang(lang === "tc" ? "en" : "tc") }, lang);
}
it.each(["en", "tc"] as const)(
  "keeps document language, description and installation manifest in %s and updates them on switching",
  (lang) => {
    localStorage.setItem("hkbus.lang", lang);
    act(() => root.render(createElement(LanguageProvider, null, createElement(Switch))));
    const check = (value: "en" | "tc") => {
      expect(document.documentElement.lang).toBe(value === "tc" ? "zh-Hant-HK" : "en-HK");
      expect(document.querySelector('meta[name="description"]')?.getAttribute("content")).toBe(
        MESSAGES["app.description"][value],
      );
      expect(document.querySelector('link[rel="manifest"]')?.getAttribute("href")).toBe(
        value === "tc" ? "/manifest-tc.webmanifest" : "/manifest.webmanifest",
      );
    };
    check(lang);
    act(() => document.querySelector("button")!.click());
    check(lang === "tc" ? "en" : "tc");
  },
);
