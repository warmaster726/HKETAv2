#!/usr/bin/env bash
# Idempotent git configuration for this repo.
#
# Why this exists: the sandbox does not persist .git/config between turns, so the
# remote URL and committer identity must be re-applied from files that DO persist.
# Run this at the start of any session before committing.
set -euo pipefail

cd "$(dirname "$0")/.."

git init -q 2>/dev/null || true
git config user.name "hkbus-eta bot"
git config user.email "bot@users.noreply.github.com"

# The remote lives in .push-remote (gitignored) so the repo can be pointed at a
# different destination without touching tracked files.
if [[ -f .push-remote ]]; then
  REMOTE_URL="$(tr -d '[:space:]' < .push-remote)"
  if git remote get-url origin >/dev/null 2>&1; then
    git remote set-url origin "$REMOTE_URL"
  else
    git remote add origin "$REMOTE_URL"
  fi
  echo "origin -> $REMOTE_URL"
else
  echo "No .push-remote yet. Set the destination repository, then re-run:" >&2
  echo "  echo 'git@github.com:YOU/REPO.git' > .push-remote" >&2
fi

# Deploy key for this sandbox (private half is gitignored).
if [[ -f .ssh-local/id_ed25519 ]]; then
  export GIT_SSH_COMMAND="ssh -i $PWD/.ssh-local/id_ed25519 -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new"
  echo "using sandbox deploy key"
fi

git status --short --branch | head -20
