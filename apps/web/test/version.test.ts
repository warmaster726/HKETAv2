// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { runningBuildNumber } from "../src/version.js";

afterEach(() => {
  document.head.innerHTML = "";
});

it("shows the hash of the JavaScript bundle currently running", () => {
  const script = document.createElement("script");
  script.type = "module";
  script.src = "/assets/index-DkL8p0PK.js";
  document.head.append(script);

  expect(runningBuildNumber()).toBe("DkL8p0PK");
});
