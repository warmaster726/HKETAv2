import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { MESSAGES } from "@hkbus/core";

const read = (path: string) =>
  readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

it("does not mount or retain the former shutdown popup", () => {
  const app = read("App.tsx");
  const components = read("components.tsx");
  const styles = read("styles.css");

  expect(app).not.toContain("ShutdownNotice");
  expect(components).not.toContain("ShutdownNotice");
  expect(styles).not.toContain("shutdown-dialog");
  expect(Object.keys(MESSAGES).filter((key) => key.startsWith("app.shutdown"))).toEqual([]);
});
