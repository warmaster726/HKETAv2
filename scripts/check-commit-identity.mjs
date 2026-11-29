#!/usr/bin/env node
/** Fail if post-policy commits are not authored and committed by arena-agent. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const expectedName = "arena-agent";
const expectedEmail = "297053741+arena-agent@users.noreply.github.com";
// The tree of the original identity-policy commit stays stable if older history is rewritten.
// Commits before this checkpoint are legacy history; commits after it must use the exact name.
const policyTree = "4a7dcf848ec05b4bc700bfe1b1eea1988ffe3879";

function git(args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

function isZeroSha(value) {
  return !value || /^0+$/.test(value);
}

function findPolicyCheckpoint(head) {
  const rows = git(["log", "--reverse", `--format=%H%x09%T%x09%s`, head]);
  for (const row of rows.split("\n")) {
    const [sha, tree, ...subjectParts] = row.split("\t");
    if (tree === policyTree && subjectParts.join("\t") === "chore: enforce arena-agent commit identity") return sha;
  }
  throw new Error("This history does not contain the arena-agent identity-policy checkpoint; rebase onto the protected main branch.");
}

function isAncestor(ancestor, descendant) {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", ancestor, descendant], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function commitsInRange(base, head) {
  if (!head || isZeroSha(head)) throw new Error("Commit identity check needs a valid head commit SHA.");
  const checkpoint = findPolicyCheckpoint(head);
  // If the proposed base includes the checkpoint, inspect only commits added after that base.
  // If history was rewritten or the base predates policy, start at the checkpoint instead.
  const effectiveBase = !isZeroSha(base) && isAncestor(checkpoint, base) ? base : checkpoint;
  return git(["rev-list", "--reverse", `${effectiveBase}..${head}`]).split(/\s+/).filter(Boolean);
}

function eventRange() {
  const eventName = process.env.GITHUB_EVENT_NAME;
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventName || !eventPath) throw new Error("Provide base/head SHAs or a GitHub Actions event context.");
  const event = JSON.parse(readFileSync(eventPath, "utf8"));
  if (eventName === "pull_request") return [event.pull_request?.base?.sha, event.pull_request?.head?.sha];
  if (eventName === "merge_group") return [event.merge_group?.base_sha, event.merge_group?.head_sha];
  if (eventName === "push") return [event.before, event.after];
  throw new Error(`Unsupported GitHub event for commit identity validation: ${eventName}`);
}

try {
  const [base, head] = process.argv.length >= 4 ? process.argv.slice(2, 4) : eventRange();
  const commits = commitsInRange(base, head);
  const violations = [];
  for (const sha of commits) {
    const author = git(["show", "-s", "--format=%an <%ae>", sha]);
    const committer = git(["show", "-s", "--format=%cn <%ce>", sha]);
    const expectedIdentity = `${expectedName} <${expectedEmail}>`;
    if (author !== expectedIdentity || committer !== expectedIdentity) violations.push({ sha, author, committer });
  }
  if (violations.length > 0) {
    for (const item of violations) {
      console.error(`${item.sha}: author='${item.author}', committer='${item.committer}'`);
    }
    throw new Error(`Every post-policy commit must use '${expectedName} <${expectedEmail}>' as both author and committer identity.`);
  }
  console.log(`Commit identity check passed (${commits.length} post-policy commit${commits.length === 1 ? "" : "s"}).`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
