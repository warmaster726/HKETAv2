#!/usr/bin/env node
/** Fail if commits in a proposed range are not authored and committed by arena-agent. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const expected = "arena-agent";

function commitsInRange(base, head) {
  if (!base || !head || /^0+$/.test(base) || /^0+$/.test(head)) {
    throw new Error("Commit identity check needs valid base and head commit SHAs.");
  }
  return execFileSync("git", ["rev-list", "--reverse", `${base}..${head}`], { encoding: "utf8" })
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function eventRange() {
  const eventName = process.env.GITHUB_EVENT_NAME;
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventName || !eventPath) throw new Error("Provide base/head SHAs or a GitHub Actions event context.");
  const event = JSON.parse(readFileSync(eventPath, "utf8"));
  if (eventName === "pull_request") return [event.pull_request?.base?.sha, event.pull_request?.head?.sha];
  if (eventName === "merge_group") return [event.merge_group?.base_sha, event.merge_group?.head_sha];
  if (eventName === "push") {
    const before = event.before;
    const after = event.after;
    // On a newly created ref, validate its tip. Existing repository history is not rewritten.
    return [/^0+$/.test(before ?? "") ? `${after}^` : before, after];
  }
  throw new Error(`Unsupported GitHub event for commit identity validation: ${eventName}`);
}

try {
  const [base, head] = process.argv.length >= 4 ? process.argv.slice(2, 4) : eventRange();
  const commits = commitsInRange(base, head);
  const violations = [];
  for (const sha of commits) {
    const author = execFileSync("git", ["show", "-s", "--format=%an", sha], { encoding: "utf8" }).trim();
    const committer = execFileSync("git", ["show", "-s", "--format=%cn", sha], { encoding: "utf8" }).trim();
    if (author !== expected || committer !== expected) violations.push({ sha, author, committer });
  }
  if (violations.length > 0) {
    for (const item of violations) {
      console.error(`${item.sha}: author='${item.author}', committer='${item.committer}'`);
    }
    throw new Error(`Every new commit must use '${expected}' as both author and committer name.`);
  }
  console.log(`Commit identity check passed (${commits.length} commit${commits.length === 1 ? "" : "s"}).`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
