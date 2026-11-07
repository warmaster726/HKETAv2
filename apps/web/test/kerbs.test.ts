import { describe, expect, it } from "vitest";
import type { Arrival, LocalizedNames } from "@hkbus/core";

import { groupLinesByKerb } from "../src/data/kerbs.js";
import type { LineGroup } from "../src/data/lines.js";

/**
 * One place, several kerbs.
 *
 * Holford Garden, Mei Tin Road: KMB's stop — four poles along six metres — and Citybus's
 * nineteen metres further on. Both companies stand at one place, which is why the stop screen is
 * one screen; but they do not stand at one kerb, which is why the list says so. These are the
 * sentences that keeps true.
 */

const names = (en: string): LocalizedNames => ({ en, tc: en, sc: null });

const pole = (operator: "KMB" | "CTB" | "LWB" | "GMB", stopId: string, lat: number, lng: number) => ({
  operator,
  stopId,
  name: names(stopId),
  lat,
  lng,
});

const line = (
  operator: "KMB" | "CTB" | "LWB" | "GMB",
  stopId: string,
  number: string,
  operators: Array<"KMB" | "CTB" | "LWB" | "GMB"> = [operator],
): LineGroup =>
  ({
    key: `${operator}:${number}:${stopId}`,
    service: { kind: "kmb", operator, route: number, direction: "O" },
    operator,
    stop: { operator, stopId },
    destination: names("Somewhere"),
    description: null,
    arrivals: [] as Arrival[],
    state: "no-signal",
    operators,
  }) as unknown as LineGroup;

describe("groupLinesByKerb", () => {
  const kmbNear = pole("KMB", "TA142", 22.373566, 114.176855);
  const kmbFar = pole("KMB", "TA144", 22.373643, 114.176795);
  const ctb = pole("CTB", "003556", 22.373435542091, 114.17697175053);

  it("gives each company's kerb its own group, nearest first", () => {
    const groups = groupLinesByKerb(
      [kmbNear, kmbFar, ctb],
      [line("CTB", "003556", "798P"), line("KMB", "TA142", "46X"), line("KMB", "TA144", "A41")],
    );
    expect(groups.map((group) => group.operator)).toEqual(["KMB", "CTB"]);
    // Both KMB poles are one kerb, however many poles it is made of.
    expect(groups[0]!.lines.map((groupLine) => groupLine.service.route)).toEqual(["46X", "A41"]);
    expect(groups[1]!.lines.map((groupLine) => groupLine.service.route)).toEqual(["798P"]);
  });

  it("measures the other kerb from the pole that was opened", () => {
    const groups = groupLinesByKerb([kmbNear, ctb], [line("KMB", "TA142", "46X"), line("CTB", "003556", "798P")]);
    expect(groups[0]!.aside).toBe(0);
    // Nineteen metres or so between the KMB pole and Citybus's, and no more.
    expect(groups[1]!.aside).toBeGreaterThan(15);
    expect(groups[1]!.aside).toBeLessThan(25);
  });

  it("files a joint line under the kerb its next bus leaves from, once", () => {
    // 985 is KMB + Citybus; this arrival stands at Citybus's kerb, so that is where the row goes.
    const joint = line("CTB", "003556", "985", ["KMB", "CTB"]);
    const groups = groupLinesByKerb(
      [kmbNear, ctb],
      [line("KMB", "TA142", "46X"), joint],
    );
    expect(groups[0]!.lines.map((groupLine) => groupLine.service.route)).toEqual(["46X"]);
    expect(groups[1]!.lines.map((groupLine) => groupLine.service.route)).toEqual(["985"]);
    // And only once, in one group.
    const appearances = groups.flatMap((group) => group.lines).filter((l) => l.service.route === "985");
    expect(appearances).toHaveLength(1);
  });

  it("counts LWB as KMB, because it is one fleet", () => {
    const lwb = pole("LWB", "TA999", 22.3736, 114.1768);
    const groups = groupLinesByKerb([kmbNear, lwb], [line("KMB", "TA142", "46X"), line("LWB", "TA999", "E42")]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.operator).toBe("KMB");
    expect(groups[0]!.lines).toHaveLength(2);
  });

  it("leaves a one-company place as it found it", () => {
    const groups = groupLinesByKerb([kmbNear, kmbFar], [line("KMB", "TA142", "46X"), line("KMB", "TA144", "A41")]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.aside).toBe(0);
  });
});
