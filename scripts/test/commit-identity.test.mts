import test from "node:test";
import assert from "node:assert/strict";
import { isDisallowedCommitIdentity } from "../lib/commit-identity.mts";

test("human contributor and arena-agent identities are accepted", () => {
  assert.equal(
    isDisallowedCommitIdentity("Warmaster726 <334801551+warmaster726@users.noreply.github.com>"),
    false,
  );
  assert.equal(
    isDisallowedCommitIdentity("arena-agent <297053741+arena-agent@users.noreply.github.com>"),
    false,
  );
});

test("bot token in either name or email is rejected", () => {
  assert.equal(isDisallowedCommitIdentity("hkbus-eta bot <bot@users.noreply.github.com>"), true);
  assert.equal(isDisallowedCommitIdentity("Automation <ci-bot@example.com>"), true);
  assert.equal(isDisallowedCommitIdentity("BOT <contributor@example.com>"), true);
});

test("bot is matched as a token, not as part of an unrelated word", () => {
  assert.equal(isDisallowedCommitIdentity("Robert <robert@example.com>"), false);
  assert.equal(isDisallowedCommitIdentity("Bottany <bottany@example.com>"), false);
});
