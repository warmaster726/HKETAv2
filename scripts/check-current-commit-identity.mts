#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { isDisallowedCommitIdentity } from "./lib/commit-identity.mts";

for (const variable of ["GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"] as const) {
  const identity = execFileSync("git", ["var", variable], { encoding: "utf8" }).trim();
  if (isDisallowedCommitIdentity(identity)) {
    console.error(
      `Commit blocked: ${variable} identity '${identity}' contains the disallowed token 'bot'.`,
    );
    process.exitCode = 1;
  }
}
