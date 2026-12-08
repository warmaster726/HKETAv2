// @vitest-environment jsdom
/**
 * The last line of defence, exercised with real React rendering.
 *
 * A render fault must produce a readable card in the reader's language, not a white
 * screen; a stale-chunk fault must trigger exactly one automatic recovery reload per
 * session; a successful mount must reset that one-shot.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { LanguageProvider } from "../src/i18n.js";
import { AppErrorBoundary, isChunkLoadError } from "../src/ErrorBoundary.js";
import { reloadOntoLatest } from "../src/version.js";

vi.mock("../src/version.js", () => ({
  reloadOntoLatest: vi.fn(async () => {}),
  runningVersion: () => null,
  shortVersion: () => "",
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  sessionStorage.clear();
  vi.mocked(reloadOntoLatest).mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

function Boom({ message = "test fault" }: { message?: string }): never {
  throw new Error(message);
}

async function render(node: React.ReactNode) {
  await act(async () => {
    root.render(
      <LanguageProvider>
        <AppErrorBoundary>{node}</AppErrorBoundary>
      </LanguageProvider>,
    );
  });
}

it("a render fault becomes a readable card with a reload action, not a white screen", async () => {
  localStorage.setItem("hkbus.lang", "en");
  await render(<Boom />);
  expect(container.textContent).toContain("Something went wrong");
  expect(container.textContent).toContain("your saved lines are kept");
  expect(container.querySelector('[role="alert"]')).not.toBeNull();

  const button = container.querySelector("button");
  expect(button?.textContent).toBe("Reload the app");
  await act(async () => {
    button?.click();
  });
  expect(reloadOntoLatest).toHaveBeenCalledTimes(1);

  // The technical detail is available but collapsed, for a bug report.
  expect(container.querySelector("details")?.textContent).toContain("test fault");
});

it("the fallback speaks Traditional Chinese when that is the chosen language", async () => {
  localStorage.setItem("hkbus.lang", "tc");
  await render(<Boom />);
  expect(container.textContent).toContain("發生錯誤");
  expect(container.textContent).toContain("重新載入應用程式");
  expect(container.querySelector('[role="alert"]')?.getAttribute("lang")).toBe("zh-Hant-HK");
});

it("a stale-chunk fault reloads onto the latest build exactly once per session", async () => {
  const chunkMessage =
    "Failed to fetch dynamically imported module: https://hketa.example/assets/RouteView-old.js";
  await render(<Boom message={chunkMessage} />);
  expect(reloadOntoLatest).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain("A newer version of the app is available");
  expect(sessionStorage.getItem("hkbus.boundary.recovered")).toBe("1");

  // The same fault again in the same session must not loop reloads.
  await act(async () => root.unmount());
  root = createRoot(container);
  await render(<Boom message={chunkMessage} />);
  expect(reloadOntoLatest).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain("Something went wrong");
});

it("a successful mount clears the one-shot recovery flag", async () => {
  sessionStorage.setItem("hkbus.boundary.recovered", "1");
  await render(<p>healthy</p>);
  expect(container.textContent).toContain("healthy");
  expect(sessionStorage.getItem("hkbus.boundary.recovered")).toBeNull();
});

it("recognises the chunk-failure shapes of the three big engines", () => {
  expect(
    isChunkLoadError(new Error("Failed to fetch dynamically imported module: https://x/y.js")),
  ).toBe(true);
  expect(isChunkLoadError(new Error("Loading chunk 42 failed."))).toBe(true);
  expect(isChunkLoadError(new Error("Importing a module script failed."))).toBe(true);
  expect(isChunkLoadError(new Error("error loading dynamically imported module"))).toBe(true);
  expect(isChunkLoadError(new Error("Cannot read properties of undefined"))).toBe(false);
  expect(isChunkLoadError("plain string")).toBe(false);
});
