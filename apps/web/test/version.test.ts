// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { runningVersion, shortVersion } from "../src/version.js";

afterEach(() => {
  document.head.innerHTML = "";
});

it("extracts the executing bundle version shown in the footer", () => {
  const script = document.createElement("script");
  script.type = "module";
  script.src = "/assets/index-8rt2f7Rv.js";
  document.head.append(script);

  expect(shortVersion(runningVersion())).toBe("8rt2f7Rv");
});
