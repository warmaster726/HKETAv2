# Deploying from a private repo (Cloudflare)

## What went wrong the first time

Cloudflare did clone the repo successfully in the end — the failure was later:

```
Executing user deploy command: npx wrangler deploy
✘ [ERROR] Missing entry-point to Worker script or to assets directory
```

The project is a **Worker** project (Workers Builds), so Cloudflare ran the deploy
command **from the repo root**. At that moment there was no `wrangler` config at the
root — ours lived in `workers/api/` — so wrangler had no idea what to deploy.

**Fixed properly, not by patching paths:** the repo now has a root `wrangler.jsonc`
that deploys **one Worker serving both** the site and the Citybus relay. Which also
means the relay is **same-origin**, so:

- there is no cross-origin request for Citybus data at all, and
- **`VITE_RELAY_URL` is no longer needed** — you can delete that variable.

If you previously hit the "Cloudflare can't clone my private repo" problem: that was
the Cloudflare Pages **GitHub App** not having access. It is clearly resolved now since
the clone succeeded; if it recurs, GitHub → Settings → Applications → Cloudflare Pages
→ Configure → Repository access → add `HKETA`.

---

## Current deployment shape

```
https://<worker>.<subdomain>.workers.dev
├── /__relay?url=…     Worker → allowlisted, edge-cached proxy (Citybus)
└── everything else    static assets from apps/web/dist (SPA fallback)
```

`wrangler.jsonc`:

| Key | Value | Why |
|---|---|---|
| `name` | `hketa` | **Change this if your existing Worker has a different name** |
| `main` | `workers/api/src/index.ts` | the combined Worker |
| `assets.directory` | `./apps/web/dist` | the built SPA |
| `assets.not_found_handling` | `single-page-application` | client-side routing |
| `assets.run_worker_first` | `["/__relay"]` | only the relay hits the Worker; pages stay pure static |

---

## Settings in the Cloudflare dashboard

Workers & Pages → your project → **Settings → Build**:

| Field | Value |
|---|---|
| Root directory | `/` (leave empty) |
| **Build command** | `npm run build` |
| **Deploy command** | `npx wrangler deploy` |
| Node version | 20 (`.nvmrc` is committed) |
| Build output directory | *(not used in Workers Builds)* |

Then **Retry deployment**. Wrangler 4 is now pinned in `package-lock.json`, which the
old warning about "wrangler 3.x is out of date" also disappears with.

### Using Pages instead of Workers

If you would rather use a Pages project (not Workers Builds):

1. **Remove** the deploy command and set the build output directory to `apps/web/dist`.
2. Deploy the relay separately — the Worker in `workers/api` still works standalone:
   `npx wrangler deploy --assets ./apps/web/dist` from the root, or keep it as a plain
   Worker and set `VITE_RELAY_URL` on the Pages project to its URL.

Because the app asks for `/__relay` on its own origin, the Pages-only shape needs that
`VITE_RELAY_URL`, otherwise Citybus shows "feed unavailable".

---

## Verify locally before deploying

```bash
npm run build         # emit apps/web/dist
npm run worker:dev    # wrangler dev -> http://localhost:8787
```

Checks that must pass (all verified in this repo before pushing):

| Request | Expected |
|---|---|
| `GET /` | 200 `text/html`, title `HK Bus ETA` |
| `GET /data/stops.index.json` | 200, ~2.98 MB |
| `GET /route/anything` | 200 `index.html` (SPA fallback) |
| `GET /__relay?url=<citybus eta>` | 200 JSON with `"co":"CTB"` |
| `GET /__relay?url=https://evil.example.com/x` | 403 `host_not_allowed` |
| `GET /__relay` | 400 `missing_url` |

## After it deploys

| Check | Expected |
|---|---|
| Site loads | "附近巴士到站", theme follows the OS |
| KMB + minibus rows | countdowns like `4 min` |
| **Citybus rows** | blue `城巴` badges — proves same-origin relay works |
| Console | no CORS errors |
| Toggle | `實時 · 隱藏 N 班原定` |

If Citybus is missing while KMB works, the relay path is the cause: open
`https://<your-site>/__relay?url=https%3A%2F%2Frt.data.gov.hk%2Fv2%2Ftransport%2Fcitybus%2Feta%2FCTB%2F001145%2F11`
— it should return JSON, not a 404.

## Manual fallback (no CI at all)

```bash
npm run build && npx wrangler deploy
```

with `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the environment. This is
exactly what the manual **Deploy (manual)** GitHub Actions workflow does.
