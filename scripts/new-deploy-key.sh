#!/usr/bin/env bash
# Generate a fresh sandbox deploy key for this repo.
#
# Why: the private half lives in .ssh-local/ (gitignored), so it survives a workspace
# cleanup that removes tooling directories. GitHub, however, only knows the *public* half
# once someone adds it as a deploy key. A newly generated pair is therefore inert until
# that step, and pushes fail with "Permission denied (publickey)" until it is done.
#
#   scripts/new-deploy-key.sh            # replace .ssh-local/id_ed25519, keep the old one
#   scripts/new-deploy-key.sh --dry-run  # only print what would happen
#
# The old key is moved to .ssh-local/retired/, never deleted: an admin may still need its
# fingerprint to find the deploy key in GitHub's settings.
set -euo pipefail

cd "$(dirname "$0")/.."

DRY=0
[[ "${1:-}" == "--dry-run" ]] && DRY=1

COMPANY="${DEPLOY_KEY_COMMENT:-hkbus-eta-sandbox}"
STAMP="$(date -u +%Y-%m-%dT%H%MZ)"
KEY=".ssh-local/id_ed25519"
RETIRED=".ssh-local/retired/id_ed25519.${COMPANY}-${STAMP}"

mkdir -p .ssh-local/retired

if [[ -f "$KEY" ]]; then
  OLD_FP="$(ssh-keygen -lf "${KEY}.pub" 2>/dev/null | awk '{print $2}' || echo unknown)"
  echo "Replacing existing key ($OLD_FP)"
  if [[ $DRY -eq 0 ]]; then
    mv -f "$KEY" "$RETIRED"
    [[ -f "${KEY}.pub" ]] && mv -f "${KEY}.pub" "${RETIRED}.pub"
    echo "  old key kept at $RETIRED"
  fi
fi

echo "Generating ed25519 key: $KEY"
[[ $DRY -eq 0 ]] || { echo "  (dry run: nothing written)"; exit 0; }

# -N '' : no passphrase, so a non-interactive push can use it.
# The comment names the sandbox, not a person: this key is not a personal credential.
ssh-keygen -t ed25519 -N '' -C "${COMPANY}-${STAMP}" -f "$KEY" >/dev/null
chmod 600 "$KEY"
chmod 644 "${KEY}.pub"

echo
echo "Fingerprint: $(ssh-keygen -lf "${KEY}.pub" | awk '{print $2}')"
echo
echo "This key is NOT authorised yet. Add the public half as a deploy key:"
echo "  Repository -> Settings -> Deploy keys -> Add deploy key"
echo "  Title: sandbox $(hostname 2>/dev/null || echo sandbox) ${STAMP}"
echo "  Key:"
echo
sed 's/^/    /' "${KEY}.pub"
echo
echo "Allow write access if this sandbox pushes. Then check:"
echo "  scripts/git-setup.sh && git ls-remote origin"
echo
echo "Do not paste the private half into chat, an issue or a commit."
