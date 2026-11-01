# Deploying a private repo to Cloudflare Pages

## Why the clone fails

Cloudflare Pages' Git integration does **not** use your git credentials or our deploy
key. It installs its own **Cloudflare Pages GitHub App** and clones through that. The
app defaults to **"Only select repositories"**, so a repo created after the app was
installed — or simply not ticked — is invisible to it, and the connection fails with a
generic "could not clone" style error.

Three fixes are possible. **Fix B is recommended and already implemented in this repo.**

| | Approach | Private repo works | Notes |
|---|---|---|---|
| **A** | Grant the Cloudflare Pages GitHub App access to the repo | ✅ | Fast if it works; still requires Cloudflare to clone on every build |
| **B** | **GitHub Actions builds, then uploads the artifact with wrangler** | ✅ | **No clone at all.** Build runs in your own repo's CI |
| **C** | Manual drag-and-drop of `apps/web/dist` | ✅ | Emergency/one-off only, no CI |

### Fix A (if you prefer the built-in Git integration)

GitHub → **Settings → Applications → Cloudflare Pages → Configure** → under
*Repository access* choose **Only select repositories** and add `HKETA` → **Save**.
If the repo lives in an organisation with SAML/SSO, an org owner must also authorise
the app for that org. Then re-try the Pages connection.

### Fix B — what this repo now does

`.github/workflows/deploy.yml` runs on every push to `main`:

```
verify  → npm ci, npm test, npm run typecheck
worker  → wrangler deploy            (workers/api  → your relay)
pages   → npm run build + wrangler pages deploy (apps/web/dist)
```

GitHub Actions has native access to a private repo, so **Cloudflare never needs to
clone anything** — it only receives an upload.

---

## One-time setup

### 1. Cloudflare API token

Dashboard → **My Profile → API Tokens → Create Token → Custom token**:

| Permission | Scope |
|---|---|
| Account → **Cloudflare Pages** → **Edit** | your account |
| Account → **Workers Scripts** → **Edit** | your account |
| Account → **Account Settings** → **Read** | your account |

Copy the token (shown once).

### 2. Cloudflare account ID

Dashboard → **Workers & Pages** → the account ID is in the right-hand sidebar
(or in the URL: `dash.cloudflare.com/<ACCOUNT_ID>/...`).

### 3. Add them to the repo

GitHub → repo → **Settings → Secrets and variables → Actions**:

*Secrets:*

| Name | Value |
|---|---|
| `CLOUDFLARE_API_TOKEN` | the token from step 1 |
| `CLOUDFLARE_ACCOUNT_ID` | from step 2 |

*Variables (tab next to Secrets):*

| Name | Value | Required |
|---|---|---|
| `VITE_RELAY_URL` | `https://hkbus-eta-api.<your-subdomain>.workers.dev` | **Yes for Citybus** |
| `PAGES_PROJECT_NAME` | `hketa` (default if omitted) | optional |

To find your worker URL, deploy once and read the output, or look at
**Workers & Pages → hkbus-eta-api**. It is deterministic:
`https://hkbus-eta-api.<account-subdomain>.workers.dev`.

> Without `VITE_RELAY_URL` the site still deploys and KMB/minibus work — Citybus shows
> "feed unavailable", because its API has no CORS and must be relayed.

### 4. Create the Pages project once

Either run locally (after `npx wrangler login`):

```bash
npx wrangler pages project create hketa --production-branch main
```

or Dashboard → **Workers & Pages → Create → Pages → Upload assets** → name it `hketa`.
(`wrangler pages deploy` will also offer to create it on first use.)

### 5. Push

```bash
git push origin main
```

Then watch **Actions** in GitHub. The run prints the deployed URL
(`https://hketa.pages.dev`).

---

## Fix C — manual upload, no CI

```bash
npm run build                       # emits apps/web/dist
```
Dashboard → **Workers & Pages → hketa → Create deployment → Upload assets** → drag the
**contents** of `apps/web/dist`. Works with a private repo and no token, but nothing
deploys automatically afterwards.

Note: a manual upload built this way will not have `VITE_RELAY_URL` baked in unless you
set it in your shell first:

```bash
VITE_RELAY_URL=https://hkbus-eta-api.<sub>.workers.dev npm run build
```

---

## Verification checklist

| Check | Expected |
|---|---|
| Actions run is green | 3 jobs: verify → worker → pages |
| `https://<project>.pages.dev` loads | Title "附近巴士到站", dark/light follows the OS |
| KMB + minibus rows appear | countdowns in minutes (`4 min`), not `原定` |
| **Citybus** rows appear | blue `城巴` badges — proves the relay works |
| Toggle top right of the list | shows `實時 · 隱藏 N 班原定` |
| Browser console | no CORS errors for `rt.data.gov.hk` |
| Geolocation | works only on `https://` or `localhost` |

If Citybus is missing but KMB works, it is **always** `VITE_RELAY_URL` — rebuild after
setting it (the value is baked in at build time, so changing the variable alone does
nothing until a new deployment runs).
