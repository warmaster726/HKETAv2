#!/usr/bin/env node
/** Fail if any post-policy commit has a bot author or committer identity. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isDisallowedCommitIdentity } from "./lib/commit-identity.mts";

// The tree of the original identity-policy commit stays stable if older history is rewritten.
// Commits before this checkpoint are legacy history; commits after it must use non-bot identities.
const policyTree = "4a7dcf848ec05b4bc700bfe1b1eea1988ffe3879";

interface GitHubEventPayload {
  pull_request?: { base?: { sha?: string }; head?: { sha?: string } };
  merge_group?: { base_sha?: string; head_sha?: string };
  before?: string;
  after?: string;
}

function git(args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

function isZeroSha(value: string | undefined): boolean {
  return !value || /^0+$/.test(value);
}

function findPolicyCheckpoint(head: string): string {
  const rows = git(["log", "--reverse", "--format=%H%x09%T%x09%s", head]);
  for (const row of rows.split("\n")) {
    const [sha, tree, ...subjectParts] = row.split("\t");
    if (
      sha &&
      tree === policyTree &&
      subjectParts.join("\t") === "chore: enforce arena-agent commit identity"
    ) {
      return sha;
    }
  }
  throw new Error(
    "This history does not contain the arena-agent identity-policy checkpoint; rebase onto the protected main branch.",
  );
}

function isAncestor(ancestor: string, descendant: string): boolean {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", ancestor, descendant], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function commitsInRange(base: string | undefined, head: string | undefined): string[] {
  if (!head || isZeroSha(head))
    throw new Error("Commit identity check needs a valid head commit SHA.");
  const checkpoint = findPolicyCheckpoint(head);
  // If the proposed base includes the checkpoint, inspect only commits added after that base.
  // If history was rewritten or the base predates policy, start at the checkpoint instead.
  const effectiveBase =
    base && !isZeroSha(base) && isAncestor(checkpoint, base) ? base : checkpoint;
  return git(["rev-list", "--reverse", `${effectiveBase}..${head}`])
    .split(/\s+/)
    .filter(Boolean);
}

function eventRange(): [string | undefined, string | undefined] {
  const eventName = process.env.GITHUB_EVENT_NAME;
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventName || !eventPath)
    throw new Error("Provide base/head SHAs or a GitHub Actions event context.");
  const event = JSON.parse(readFileSync(eventPath, "utf8")) as GitHubEventPayload;
  if (eventName === "pull_request")
    return [event.pull_request?.base?.sha, event.pull_request?.head?.sha];
  if (eventName === "merge_group")
    return [event.merge_group?.base_sha, event.merge_group?.head_sha];
  if (eventName === "push") return [event.before, event.after];
  throw new Error(`Unsupported GitHub event for commit identity validation: ${eventName}`);
}

try {
  const [base, head] =
    process.argv.length >= 4
      ? ([process.argv[2], process.argv[3]] as [string | undefined, string | undefined])
      : eventRange();
  const commits = commitsInRange(base, head);
  const violations: Array<{ sha: string; author: string; committer: string }> = [];
  for (const sha of commits) {
    const author = git(["show", "-s", "--format=%an <%ae>", sha]);
    const committer = git(["show", "-s", "--format=%cn <%ce>", sha]);
    if (isDisallowedCommitIdentity(author) || isDisallowedCommitIdentity(committer)) {
      violations.push({ sha, author, committer });
    }
  }
  if (violations.length > 0) {
    for (const item of violations) {
      console.error(`${item.sha}: author='${item.author}', committer='${item.committer}'`);
    }
    throw new Error(
      "Every post-policy commit must have non-bot author and committer identities; the token 'bot' is disallowed.",
    );
  }
  console.log(
    `Commit identity check passed (${commits.length} post-policy commit${commits.length === 1 ? "" : "s"}).`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
