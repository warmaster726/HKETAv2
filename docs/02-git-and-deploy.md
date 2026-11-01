# Git access + deployment — what I need from you

Two setup tasks only you can do (they involve your GitHub/Cloudflare accounts).
Everything on my side is already prepared and committed locally.

---

## Part 1 — Let me push to your private GitHub repo

I have generated an **SSH deploy key** inside the sandbox. Only the *public* half is
shared below; **the private half never leaves this workspace** and is gitignored.
This avoids pasting a personal access token into the chat.

### Your public key (safe to share — this is exactly what GitHub expects)

```
ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIJy3uhkZLBUfUbkOCWQG8yTU+BxgY4w5mqPlkNCXo10T hkbus-eta-widget-sandbox
```

### Step 1 — create the private repo

GitHub → **New repository** → name it (e.g. `hkbus-eta-widget`) → **Private** →
**do not** add a README, .gitignore or licence (we already have them; adding them
creates an artificial merge conflict on first push).

### Step 2 — add the key to *that repo* (scoped, least privilege)

Repo → **Settings** → **Deploy keys** → **Add deploy key**

| Field | Value |
|---|---|
| Title | `hkbus-eta-widget sandbox` |
| Key | paste the `ssh-ed25519 …` line above |
| **Allow write access** | **✅ must be checked** (otherwise I can only read) |

> Deploy keys are scoped to a single repo, which is safer than an account-wide key.
> If you'd rather have one key for several repos, add it under
> **Account Settings → SSH and GPG keys** instead, and revoke it when we're done.

### Step 3 — tell me the SSH URL

Reply with the clone URL, which looks like:

```
git@github.com:YOURNAME/hkbus-eta-widget.git
```

I'll write it to `.push-remote` (gitignored), configure the remote and push the
initial commit. Then every later step just runs `scripts/push.sh "message"`.

### If you'd rather not use a deploy key

Any of these also work — tell me which and I'll adapt:

- **Fine-grained PAT** (GitHub → Settings → Developer settings → Personal access
  tokens → Fine-grained → *only this repo* → Contents: Read and write). You'd paste
  it as `https://<token>@github.com/YOU/REPO.git`. Slight downside: the token
  passes through the chat.
- **You push** — I'll give you a patch/bundle (`git bundle create`) and you push it
  from your own machine.

**Security notes:** the key is Ed25519, scoped to one repo, and revocable at any
time from the same Deploy keys page. `.ssh-local/` and `.push-remote` are both in
`.gitignore`, so neither can ever be committed by accident.

---

> **Private repo?** Cloudflare's Git integration clones via its own GitHub App and
> frequently fails on private repos. Use **[04-deploy-private-repo.md](04-deploy-private-repo.md)**
> instead — GitHub Actions builds and uploads, so Cloudflare never clones. The Git
> integration below still works if you grant the app access to the repo.

## Part 2 — Deploy the web app to Cloudflare

Cloudflare Pages is the right target: it's a static build, so it's free, global, and
already in the same dashboard as the Worker you're using for your other project.

### Option A — Git integration (recommended: push = deploy)

After the push lands, in the Cloudflare dashboard:

**Workers & Pages → Create → Pages → Connect to Git** → pick the repo.

| Setting | Value |
|---|---|
| Production branch | `main` |
| Framework preset | `Vite` (or None) |
| **Root directory** | *(leave empty / repo root)* |
| Build command | `npm run build` |
| Build output directory | `apps/web/dist` |
| Environment variable | `NODE_VERSION` = `20` |

Leave the root directory empty on purpose: this is an npm **workspaces** monorepo, so
the build must install from the repo root for `@hkbus/core` to resolve. The build
output still comes from `apps/web/dist`.

The stop index (`data/stops.index.json`) is **committed**, so the build needs no
network access and finishes in seconds. If you'd rather regenerate it in CI, change
the build command to `npm run refresh:data && npm run build` — but note Citybus
enumeration means ~3,500 requests, so committing the artifact is the better default.

### Option B — direct upload from the sandbox

```bash
npm run build
npx wrangler pages deploy apps/web/dist --project-name hkbus-eta
```
Needs a one-time `npx wrangler login` (opens a browser) or a
`CLOUDFLARE_API_TOKEN` in the environment. Tell me if you want this path and I'll
prepare the command; **I can't complete the browser login from the sandbox**.

### Required — the relay Worker (for Citybus)

**Deploy this before the Pages site, or Citybus will show nothing.** Its API sends no
CORS header on successful responses, so the browser cannot read it directly
(KMB/GMB/NLB are fine). Verified in a real browser — see
[01-verified-api-notes.md](01-verified-api-notes.md).

```bash
npm run worker:deploy          # workers/api -> hkbus-eta-api.<you>.workers.dev
```

Then, in the Pages project, add a **build-time environment variable**:

```
VITE_RELAY_URL = https://hkbus-eta-api.<you>.workers.dev
```

and redeploy. Citybus ETA requests now go through the allowlisted, edge-cached relay.
Locally this is already handled by a Vite middleware with identical logic (`/__relay`),
so `npm run dev` needs no configuration.

| Env var | Where | Purpose |
|---|---|---|
| `VITE_RELAY_URL` | Pages build env | Route Citybus through the Worker |
| `NODE_VERSION` | Pages build env | `20` |

If you see the banner **"CTB 到站資料暫時無法取得 — feed unavailable"**, it means the
relay is unreachable or `VITE_RELAY_URL` is unset — not that no Citybus buses are
running. That distinction is deliberate.

### Custom domain

Pages → your project → **Custom domains** → add e.g. `eta.example.com`. HTTPS is
automatic, and it matters here: **`navigator.geolocation` only works on HTTPS**
(or localhost), so it won't function on plain `http://` origins.
