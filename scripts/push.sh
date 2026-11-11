#!/usr/bin/env bash
# Commit everything and push to origin. Safe to re-run.
set -euo pipefail

cd "$(dirname "$0")/.."
bash "$(dirname "$0")/git-setup.sh"

MSG="${1:-chore: update}"

git add -A
if git diff --cached --quiet; then
  echo "Nothing to commit."
else
  git commit -q -m "$MSG"
  echo "Committed: $MSG"
fi

if [[ -f .ssh-local/id_ed25519 ]]; then
  export GIT_SSH_COMMAND="ssh -i $PWD/.ssh-local/id_ed25519 -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new"
fi

BRANCH="$(git rev-parse --abbrev-ref HEAD)"
git push -u origin "$BRANCH"
