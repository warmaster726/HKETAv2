#!/usr/bin/env node
import { appendFileSync } from "node:fs";
import { isReferenceStopCensusDue } from "./lib/reference-refresh-cadence.mjs";

const outputPath = process.env.GITHUB_OUTPUT;
if (!outputPath) throw new Error("GITHUB_OUTPUT must be set by the GitHub Actions runner");

const due = isReferenceStopCensusDue(new Date());
appendFileSync(outputPath, `due=${due}\n`);
console.log(due
  ? "Full stop census is due on this bi-weekly Sunday."
  : "Full stop census is not due on this weekly refresh.");
