# Runtime data updateability audit

**Role and freshness:** maintained architecture audit for deciding which app data changes need a
code release, a data refresh, or neither. Implementation reviewed against this repository on
**2026-12-04**; production KV verification notes updated **2026-12-10**. Recheck when the browser
loaders, Worker asset bindings, cache policy, data builders, or workflows change. This is not a
live-source health check: the upstream operator and government endpoints were not refetched as
part of the original implementation review.

## In plain English

**Reference data** is the app's lookup book: facts needed to interpret live arrivals and show a
useful stop/route board. Examples are *which stop ID is at which coordinate*, *which routes and
journey variants call there*, *what the published fare is*, and *which rail stations serve which
lines*. It changes much less often than an ETA, but an ETA can be mislabelled or unusable without
it. In this repo that lookup book is assembled from government/operator feeds and reviewed
crosswalks; it is not one source's single API response.

A **build-generated asset** is a file the build creates or copies into the deployable website
folder. Here Vite reads the committed generated JSON and writes it to `apps/web/dist/data/`; the
Cloudflare `ASSETS` binding deploys those files with the Worker. The browser does fetch those JSON
files at runtime, but that only describes *when they are downloaded*. Their bytes still come from
the last app deployment. A URL such as `/data/routes.index.json` is therefore not a live upstream
API just because it is fetched with `fetch()`.

For this review, **live-updatable** means that a new compatible data snapshot can be published and
picked up by an already-deployed app (and, ideally, an open tab) without building/deploying the SPA
or Worker and without a Git push. The snapshot still has to be produced and validated; “live” does
not mean the operator's upstream changes instantly or that an unsafe new schema/business rule can
be hot-swapped.

## Verdict

- **Live arrivals and rail schedules are runtime data.** The browser requests the operator feeds
  while the app is running; they update on the next poll/query, subject to feed and cache delays.
- **The no-push reference-data path is implemented and a production KV release has been
  published.** It covers `stops`, `routes`, `rail`, `relationships`, and `holidays`: a private
  Workers KV namespace, a region-gated Worker reader, browser-side schema/hash checks,
  complete-release caching, and a scheduled publisher. The app retains the static bundle as its
  startup/failure fallback.
- **Production KV state is verified; browser rollout is a separate check.** A read-only inspection
  on **2026-12-10** confirmed active manifest revision
  `2e5d3d44d4c5dd5a4927cad3bf2e7976f2082777631d198dfe9fbb10415b1e06`
  (published `2026-12-10T08:26:58.665Z`) and previous rollback revision
  `46584460e1f9e74f8e356e8678d705453ef4fd67752ff533576e5fee6fdb10d5`.
  `control/source-latest.json` points to source snapshot
  `0acf30392b7d5d6d528a296d1500f6335b521d509a956ef27055faf911d6016e`,
  whose archive exists. The temporary diagnostic workflow and script were removed after the
  inspection. This proves namespace, pointer, archive, and source-restore state; it does **not**
  prove that a browser installed the release, that the deployed Worker served every endpoint, or
  that an open tab completed synchronization. Those remain separate production checks.
- **Source refreshes are scheduled in the Worker.** The grouped cron `5,45 1,2 * * SAT,MON`
  routes Saturday 01:45 UTC to the publisher and Monday 02:05 UTC to the dependency audit; the
  other day/time combinations are no-ops. On Saturdays, the publisher runs weekly; a full
  stop-directory census runs every 28 days from the approved anchor; GMB fares refresh and their
  OD matrix is staged to a separate KV key every 28 days on alternating Saturdays; and the
  government's holiday calendar refreshes every 84 days (12 weeks). The upcoming Saturday
  (`2027-01-02` UTC) runs a one-time full refresh across all open/public components before resuming
  the normal variable cycles. The GMB XML and holiday feed
  are not re-read on non-due weekly publishes; the last validated artifacts are reused. A refreshed
  holiday calendar must contain a listed holiday at least 120 days after capture (84-day interval plus safety margin),
  or the workflow fails before publishing. No workflow carries a `schedule:` of its own. The
  scheduled dispatch explicitly requests the active five-dataset release. Manual dispatches
  default both publish targets to off and must select the OD staging key, active snapshot, or both;
  this permits an OD-only staging run without changing `manifest.json`. The workflow publishes the
  active five-dataset manifest only when that target is selected, without committing or pushing
  generated data. A second workflow validates a retained release before
  restoring the manifest pointer.
- **OD staging is not an application migration.** The validated `od` matrix is written to
  `staging/gmb-od/current.json`, outside `manifest.json` and the five supported datasets. No
  production app or Worker endpoint reads or exposes that key; existing clients continue using
  the compact GMB fare projections in `routes`. The key is seeded/refreshed separately so a later
  migration can be reviewed without changing the current reader contract. That later migration
  has not started.
- **Only compatible facts can change without another code release.** New source fields, operators,
  parsers, schemas, fare/resolution rules, or presentation behavior still need reviewed code and a
  deployment. The current reader contract is version 1 and rejects unsupported dataset schemas.


## Source-to-runtime inventory

### Data fetched while the app is running

| Data | Runtime source and implementation | Update behavior without a rebuild | Boundaries |
|---|---|---|---|
| KMB/LWB arrivals | KMB `stop-eta` and `route-eta` feeds; [`kmb.ts`](../packages/core/src/adapters/kmb.ts), [`lines.ts`](../apps/web/src/data/lines.ts), and [`routes.ts`](../apps/web/src/data/routes.ts) | Stop boards and saved lines poll about every 30 seconds; a followed route polls about every 25 seconds. | LWB uses the KMB feed/ID namespace. Liveness and coverage remain subject to the upstream feed. |
| Citybus arrivals | Citybus ETA endpoints; [`relay.ts`](../packages/core/src/relay.ts), [`workers/api/src/index.ts`](../workers/api/src/index.ts), and the web data loaders | Stop boards poll about every 30 seconds and following views about every 25 seconds. The Worker relay has a 20-second edge cache. | Citybus goes through the same-origin Worker because its successful API responses do not provide browser CORS headers. Partial relay answers are not cached. |
| Green minibus arrivals | `https://data.etagmb.gov.hk`; [`gmb.ts`](../packages/core/src/adapters/gmb.ts) and [`lines.ts`](../apps/web/src/data/lines.ts) | The stop board polls on its normal roughly 30-second cycle. | Route code, destination, and numeric identity are resolved from the separately shipped catalogue; a new/unknown identity is not invented from the ETA row. |
| NLB arrivals | The data.gov.hk NLB stop-ETA batch service; [`nlb.ts`](../packages/core/src/adapters/nlb.ts) and [`lines.ts`](../apps/web/src/data/lines.ts) | The stop board polls on its normal roughly 30-second cycle. | The feed does not provide enough identity to resolve every journey on its own; the shipped NLB journey map is still required. |
| MTR and Light Rail arrivals | MTR next-train endpoints; [`rail.ts`](../apps/web/src/data/rail.ts) | Nearby schedules poll every 15 seconds while the panel is active. | Station/stop coordinates, names, and service membership come from the bundled fallback or the active compatible rail snapshot. |
| Selected route stop sequences | KMB, Citybus, NLB, and GMB route-stop endpoints; [`fetchRouteStops`](../apps/web/src/data/routes.ts) | Some sequences are fetched on demand. A route-detail query is considered fresh for 10 minutes, then can be fetched again when it is used/refocused. | Citybus patterns with an operator-published sequence, numeric route identities, and stop-index lookups are supplied by the bundled fallback or active route/stop snapshot. Runtime feeds do not replace those dependencies. |
| Rider preferences and saved lines | Browser storage; [`i18n.tsx`](../apps/web/src/i18n.tsx), [`pins.ts`](../apps/web/src/data/pins.ts), and [`theme.ts`](../apps/web/src/theme.ts) | A rider's local changes take effect immediately. | These are per-device preferences, not centrally published source data. |

The polling interval is not a freshness guarantee. Requests can fail, feeds may lag, and Citybus's
Worker cache adds up to its configured edge TTL. Queries also stop polling when their view is not
active.

### Reference data shipped as static assets

The Vite plugin in [`apps/web/vite.config.ts`](../apps/web/vite.config.ts) emits the five
bundled fallback datasets into `apps/web/dist/data/`; the three larger indexes below keep their
existing named request paths, while relationships and holidays use their own JSON assets:

| Browser asset | Contents | Client/version behavior | Production path after first deployment |
|---|---|---|---|
| `/data/stops.index.json` | Consolidated stops, coordinates, operator stop mappings, Citybus stop membership, GMB identities, and NLB journeys. Built by [`build-stop-index.mts`](../scripts/build-stop-index.mts) and related NLB builders. | `__INDEX_TAG__` is the static fallback. The runtime sync checks the KV manifest and installs a fully validated `stops` dataset with its matching routes and relationships. | Before the first KV publish, a normal rebuild/deploy updates the fallback. After the one-time reader deployment, a validated compatible release can update an open app without a new bundle. |
| `/data/routes.index.json` | Searchable route catalogue plus route variants, fares, pattern metadata, and attached schedule profiles. Built by the route/index builders. | `__ROUTES_TAG__` is the static fallback. Runtime route rows and fare books switch with the same complete snapshot as stops. | Same two-phase path as the stop index; never publish a route catalogue separately from its matching stop and relationship data. |
| `/data/rail-stations.index.json` | MTR station and Light Rail stop names, coordinates, and service membership. Built by [`build-rail-index.py`](../scripts/build-rail-index.py). | `__RAIL_TAG__` is the static fallback. The runtime snapshot can replace the rail index after shape, coordinate, and ID validation. | A compatible rail refresh can publish as part of the complete manifest without a new bundle once the reader is deployed. |
| `/data/reference-relationships.json` | Default joint-route/bound, paired-journey, and LWB-ownership facts; generated by `data:relationships` and also imported as the core fallback. | Its full byte hash is compiled into the client. If unchanged in a new release, the client reuses these exact bytes. | New relationship facts can update without a bundle; pairing and identity rules remain code. |
| `/data/public-holidays.json` | Default government holiday dates; generated by `data:holidays` and imported as the domain fallback. | Its full byte hash is compiled into the client and used for per-dataset reuse. | A compatible calendar can update without a bundle; timezone and fare logic remain code. |

The other committed `data/*.json` files are builder inputs, source snapshots, or review evidence;
they are not individually requested by the browser. The publisher emits the five normalized
datasets named in the manifest; this table maps their contributing inputs to rider-facing data:

| Source/reference family | Current files | Current rider-facing result | Runtime snapshot treatment and caveat |
|---|---|---|---|
| Bus stop directory and native identities | `data/stops.index.json`, built from KMB/Citybus/NLB feeds and TD GMB XML; `data/ctb-variants.json` and `data/nlb-patterns.json` enrich special journeys. | Primarily `/data/stops.index.json`, with catalogue rows in `/data/routes.index.json`. | `stops` publishes only as part of a complete compatible release. Partial/blocked crawls must not replace the last good snapshot; the optional Citybus stop census is large and rate-limited. |
| Route catalogue and journey variants | `data/routes.index.json`; inputs include Citybus variants, NLB patterns, stop indexes, fare and schedule feeds. | Search, published destinations/variants, stop membership, sequences and fare/pattern metadata. | `routes` is staged with `stops` and `relationships`; new fields or semantics still require a code release. |
| Fares | `data/ctb-fares.json`, `data/fares.json`, `data/fare-stops.json`, `data/gmb-fares.json`. | Fare books/projections embedded in `/data/routes.index.json`, keyed against native route and stop identities. | Included inside the versioned route dataset. Exact native keys and unknown/unpublished states remain subject to the existing builders and audits. |
| Timetable and pattern evidence | `data/kmb-gtfs-schedules.json`, `data/ctb-gtfs-schedules.json`, `data/kmb-getschedule-gap-fills.json`. | Verified profiles attached to `/data/routes.index.json`; selected source tables generate joint-route relationships. | Compatible values can publish after the existing sequence/crosswalk checks. The reviewed KMB getschedule gap map is not blindly regenerated by the workflow. |
| Joint-service and journey relationships | `packages/core/src/data/reference-relationships.json`, generated from joint-route and journey-pair tables plus LWB ownership. | Joint grouping, per-journey pairing, bounds and display ownership lookups. | Published as `relationships` with the catalogue. Identity resolution and ambiguity handling remain code. |
| Public holidays | `packages/domain/src/data/public-holidays.json`, fetched by `npm run data:holidays` from 1823's iCalendar feed. | NLB holiday-fare selection. | The `holidays` dataset can change on a compatible release; Hong Kong date/time and fare logic remain code. |
| GMB source reconciliation | `data/gmb-catalogue-reconciliation.json`. | Diagnostic/reconciliation evidence used by the builders, not a browser asset. | Retained as provenance; not downloaded by the app. |
| Rail locations and service membership | `data/rail-stations.index.json`, built from Lands Department and MTR datasets. | `/data/rail-stations.index.json`. | The `rail` dataset is schema-, coordinate- and unique-ID-checked. The currently committed rail artifact remains undated, so `data:check -- --strict` cannot age-gate it. |

The per-file source URLs, refresh commands, cache caveats, and builder prerequisites remain in
[`data-sources.md`](data-sources.md). [`dataSources.test.ts`](../packages/core/test/dataSources.test.ts)
checks that every committed JSON file under `data/` and documented refresh command is accounted for.

Several facts that used to be imported from generated TypeScript tables now have a JSON default
and are replaceable by the runtime snapshot:

- `packages/domain/src/data/public-holidays.json` supplies the default public-holiday dates;
  `holidays.ts` keeps the Hong Kong timezone conversion, Sunday rule and fare behavior in code.
- `packages/core/src/data/reference-relationships.json` contains generated joint-route bounds,
  journey pairs, and LWB ownership values. `scripts/build-reference-relationships.mts` assembles
  the checked-in source tables into this runtime dataset.
- The route and joint lookup code reads `runtimeReferenceTables()` rather than capturing those
  facts at module load. `installReferenceRelationships()` validates and swaps those facts, and
  the browser installs it together with the holiday calendar and route/stop/rail query data only
  after the complete manifest revision passes validation.

The remote values are facts, not instructions. For example, the relationship dataset can name
which patterns pair; it cannot redefine how ambiguous pairs are resolved. Translation strings,
MTR line colors, and other presentation configuration are not currently part of the snapshot.

Keep application behavior in the shipped code: feed URLs and adapters, parsers, schema/type
validators, route/stop identity resolution, geographic clustering and joint-matching algorithms,
fare calculation rules, and the Worker relay/region/security allowlists. Those determine how facts
are interpreted or what the service is permitted to do; changing them should be tested and deployed
as code. A new operator, a new data shape, or a changed matching/fare rule therefore still needs a
code release. The boundary is intentional: **facts can publish independently when they fit a
supported schema; new behavior cannot.**

## Runtime reader and deployment boundary

The code on this branch provides two data paths. The static Vite assets remain the bundled
fallback and let a first load work without a published KV release. In production, the Worker reads
`/api/reference/manifest` and `/api/reference/<revision>/<dataset>` from the **private
`REFERENCE_DATA` KV namespace**; the browser never accesses the namespace directly. The Worker
streams revisioned values and checks their stored byte-length metadata against the 24 MiB per-value
limit. Both routes stay behind the Hong Kong region gate and accept only `GET`/`HEAD`; the mutable
manifest is `no-store` with a 60-second KV cache, while immutable dataset values use a 24-hour KV
cache and one-year browser cache.

The manifest uses client contract 1 and exact SHA-256 byte hashes for five supported datasets:
`stops` (schema 6), `routes` (2), `rail` (1), `relationships` (1), and `holidays` (1). The release
revision is derived from those hashes in fixed shared dataset order. The client validates the
manifest, exact body length, hash, UTF-8 JSON shape and cross-dataset route/relationship invariants.
It commits the revision to IndexedDB only after all five datasets pass. An incomplete download,
manifest failure, or offline startup retains the last complete cached release; without one, the
bundled assets remain usable. The app checks at startup, on foreground/focus, and every 15 minutes.
A matching default bundle revision skips the duplicate multi-megabyte download. When only some
facts change, per-dataset hash comparisons reuse the byte-identical bundled datasets instead of
re-downloading unchanged catalogues from KV.

The browser installs the new stop index, route rows and fare books, rail index, relationship tables,
and holiday dates together. This supports an already-open tab without reloading JavaScript. A
newer schema, unknown field semantics, or changed behavior is rejected and still requires a code
deployment. The published route catalogue includes the fare and schedule projections; raw source
inputs and ETA predictions are not separately copied to KV.

`apps/web/vite.config.ts` implements the same manifest/revision read API for local development. It
reads the current generated repository files, validates the whole set, and serves only the active
revision. The build-tagged `/data/*` endpoints remain the dev fallback.

**Deployment and verification status:** `wrangler.jsonc` declares the `REFERENCE_DATA` binding.
The production namespace is no longer merely configured: read-only Cloudflare inspection on
2026-12-10 confirmed the active/previous manifests, their immutable archives, and the source
snapshot pointer. Publishing still requires `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID`; the token needs Workers KV Storage edit access. The browser and Worker
checks remain necessary before claiming an end-to-end data-only rollout: request
`/api/reference/manifest` and all five revisioned dataset endpoints through the deployed Worker
from an allowed network, verify the browser installs the complete release, and exercise an
open-tab sync. Keep those checks distinct from the KV-level publication evidence above.

## What the existing automation does — and does not do

| Automation | What it reads/writes | Does it update production app data? |
|---|---|---|
| [`ci.yml`](../.github/workflows/ci.yml) | Reviews the committed snapshot, builds and dry-runs Wrangler; after a successful review on a `main` push, a separate job deploys the reviewed assets and Worker. It does not run `data:refresh`. | **On a successful main deployment:** deploys the committed app and bundled data, but does not refresh upstream sources or publish a KV data release. |
| [`publish-reference-data.yml`](../.github/workflows/publish-reference-data.yml) | Main-only workflow, dispatch only. The grouped Worker cron `5,45 1,2 * * SAT,MON` routes Saturday 01:45 UTC to the publisher: weekly source preparation; full stop census every 28 days; GMB fares refresh plus detached OD staging every 28 days on alternating Saturdays; government holiday source refresh every 84 days (plus a one-time full refresh on `2027-01-02` UTC). `prepare-source` is the only job that contacts upstream sources. It writes an immutable, fully validated source snapshot under `source-snapshots/` and moves only `control/source-*` pointers. `publish` restores a complete source snapshot, revalidates it without source builders, validates the candidate KV data release before any write, reads the uploaded archive back, and replaces the active `manifest.json` last. One AIO guard verifies active and previous KV data releases; a failed candidate leaves the old active release available and restores the verified previous release if the active one is unusable. If current preparation fails, publication falls back to the last complete source snapshot; partial caches never publish. Scheduled runs request the active snapshot; manual runs can select an existing source snapshot with `source_snapshot_id` and can use `validate_only`. The OD sidecar is written separately to `staging/gmb-od/current.json` and has no reader. | **Yes, after merge, namespace verification, code deployment, and Actions-secret setup.** It does not commit or push generated files. |
| [`rollback-reference-data.yml`](../.github/workflows/rollback-reference-data.yml) | Main-only manual dispatch. Reads the archived manifest and all five versioned values, validates hashes/schemas/cross-dataset invariants, then restores the mutable manifest pointer. `validate_only` performs the same reads/checks without any KV write. | **Yes, after the same provisioning/deployment prerequisites.** It does not contact upstream sources, rebuild source data, or deploy the app; only retained revisions are available for rollback. |
| Citybus pattern monitor | A Worker cron dispatches on odd UTC hours. Every run scans a rotating shard of live Citybus stop/route ETA observations and records final resolver-unresolved duplicate groups in per-run and rolling artifacts. Independently, it probes the TD feed revision and refreshes the GTFS crosswalk/runs focused audits/tests only when required; runtime-only dispatches do not advance that GTFS baseline. | **No.** It remains diagnostic/validation-only; it does not rewrite the catalogue or invoke the reference-data publisher. |
| KMB final unresolved-pattern monitor | Worker dispatches `kmb-gtfs-overlap-monitor.yml` on even UTC hours. GitHub Actions runs the production resolver against exact duplicate KMB ETA observations, aggregates final `ambiguous`/`unknown` patterns, and uploads JSON including GTFS and KMB-gap evidence. GTFS overlap is not an inclusion filter. | **No.** It is a diagnostic, not a data publisher. |
| KMB runtime duplicate monitor implementation | Shared resolver-backed scanner used by the Actions workflow; it reads the committed route index and queries live KMB endpoints. | **No.** It deliberately does not rewrite the catalogue. |
| Security audit | Audits npm dependencies. | **No.** |
| CI-gated GitHub Actions deploy | Deploys the app/Worker after the full CI review succeeds on a push to `main`. | **On main pushes**, including commits changing bundled data. A KV-only manifest change does not invoke the deployment job. |
A scheduled refresh is not a guarantee of a cold, complete upstream census. Builders can reuse
source caches; some directory crawls are expensive/resumable; the Citybus mobile census cache is
absent from a fresh checkout; and reviewed KMB gap-fill mappings need human adjudication. The
four-weekly crawl can take substantial time and may be limited by upstream rate controls. A failed
refresh leaves the previous complete source snapshot publishable but never promotes the failed
run's partial files. See the prerequisites and safe command choices in
[`data-sources.md`](data-sources.md). Do not interpret a passing `data:check` as proof that every
upstream was fetched recently.

## Publisher and data-only release operation

The data-only path is implemented and the production KV release described above is published.
Once a compatible reader is deployed, compatible snapshots can update the app without a Git push
or a Vite/Worker rebuild. The static bundle remains the startup/failure fallback, and a KV publish
does not deploy code. KV-level publication and browser-level installation are related but distinct
verification steps.

### Manifest and key layout

The active mutable KV manifest pointer is `manifest.json`; `control/previous-manifest.json` is the
separately verified rollback pointer. The active manifest's current contract is:

```json
{
  "manifestSchema": 1,
  "revision": "sha256-of-the-five-ordered-dataset-hashes",
  "publishedAt": "ISO-8601",
  "clientContract": 1,
  "sources": {},
  "datasets": {
    "stops": {"schemaVersion": 6, "sha256": "...", "byteLength": 0},
    "routes": {"schemaVersion": 2, "sha256": "...", "byteLength": 0},
    "rail": {"schemaVersion": 1, "sha256": "...", "byteLength": 0},
    "relationships": {"schemaVersion": 1, "sha256": "...", "byteLength": 0},
    "holidays": {"schemaVersion": 1, "sha256": "...", "byteLength": 0}
  }
}
```

The revision hashes the raw bytes of each dataset, with dataset names and order defined once in
`packages/core/src/referenceSnapshot.ts`. Immutable values are stored as
`snapshots/<revision>/<dataset>.json`; the matching historical manifest is archived at
`snapshots/<revision>/manifest.json`. The publisher writes all five datasets (including their exact
byte length as KV metadata), archives the manifest, then replaces `manifest.json` **last**. A failure
before the pointer update leaves the currently published release in place. The Worker validates the
pointer and streams the bounded KV values; it does not buffer large stop/route indexes through the
ETA relay. KV's eventual consistency can briefly expose the new pointer before every region sees
all revisioned values, so the browser keeps its prior complete snapshot on any missing or invalid
value and retries on its next sync.

The supported per-dataset byte ceilings are 24 MiB for stops and routes, 2 MiB for rail, 4 MiB for
relationships, and 256 KiB for holidays; the full release is capped at 64 MiB and the manifest at
64 KiB. The client verifies the byte length, SHA-256, schema and cross-dataset identities before
committing the release. Stops, routes, and relationships must agree; the publisher also verifies
the route and operator evidence used by the current client.

`control/previous-manifest.json` is the rollback pointer. Publication, fallback verification/repair,
and explicit rollback all use the same AIO reference-release guard
(`scripts/lib/reference-release-guard.mts`). Before any KV write, the guard validates the candidate
manifest revision, every exact dataset length/hash and schema, and the cross-dataset
route/relationship invariants. It independently verifies the active and previous control records
against their immutable archives, uploads the candidate archive, reads it back, and moves
`manifest.json` last. Just-written archive and pointer values use a separate 25-attempt,
five-second read-back budget because KV caches negative lookups and a new value can take 60 seconds
or more to become visible. Ordinary checks of existing releases keep their shorter retry budget.
The previous pointer can only be replaced by a fully verified existing release, so a malformed
active manifest or corrupt active archive cannot overwrite a good rollback target. A failed publish or rollback invokes the same ensure path before rethrowing the original
error; the workflow also runs one independent guard pass so a crashed publisher cannot skip
recovery. A healthy active release is always retained, and fallback cannot make a failed candidate
pipeline succeed.

KV retains the active and previous complete releases only, keeping normal storage around 38 MiB;
older revisions are pruned after a successful pointer switch once the existing control records
verify. Pruning is skipped when an existing release could not be checked, so a transient read
failure cannot delete a potentially useful archive. New schemas and behavior still need a code
change and deployment.

### KV limits and cost exposure

Cloudflare currently documents the Workers KV Free plan at 100,000 read operations per day and
1,000 each of write, delete, and list operations per day. Exceeding a daily operation allowance
causes further operations of that type to fail until the allowance resets. Confirm the account's
plan and the current [KV pricing](https://developers.cloudflare.com/kv/platform/pricing/) and
[platform limits](https://developers.cloudflare.com/kv/platform/limits/) before enabling the
publisher; plan terms and quotas can change. A value is limited to 25 MiB, metadata to 1 KiB, and
writes to an individual key are limited to once per second. The publisher rejects values over
25 MiB, while the app contract is stricter (24 MiB for stops/routes and 64 MiB for a whole release).

Retention bounds active-reference storage to two full releases plus small manifests: about
38 MiB at the current snapshot size, with a contract maximum of roughly 128 MiB of dataset values
across two 64 MiB releases. A normal publish makes seven base KV writes (five datasets, archived
manifest, active manifest) and at most one additional previous-manifest write; cleanup lists and
bulk-deletes old keys. Source preparation separately retains the latest and previous complete
source snapshots under `source-snapshots/` (with `control/source-*` pointers), so those compressed
archives add to the KV storage budget without touching the active release. The GitHub publish and
rollback workflows share a concurrency group, but direct local publisher invocations are not
serialized with them and should not be run concurrently.

The reader's principal volume exposure is public application traffic in the allowed region. Active
tabs check the manifest every 15 minutes; the Worker sets KV edge-cache TTLs of 60 seconds for the
manifest and 24 hours for immutable datasets, and dataset responses are browser-cacheable for a
year. These settings reduce repeated reads/downloads but are **not** a per-user or monthly spending
cap. The Worker also applies the existing `API_RATE_LIMITER` to all `/api/*` requests (including
reference reads): 600 requests per IP per minute, per colo. That is a generous scraper backstop,
not a global or per-user KV budget; it is eventually consistent and fails open if the binding errors,
and shared carrier NAT can make per-IP throttles affect multiple riders. Cloudflare documents that
Workers spending limits do not cover KV; budget alerts are notifications rather than enforcement.
Review actual plan usage and billing alerts after rollout. There is no hard global KV read throttle or
spend ceiling, so the account's current traffic and pricing must be checked before claiming a fixed
monthly cost. See [Cloudflare spend management](https://developers.cloudflare.com/billing/manage/spend-management/)
and [budget alerts](https://developers.cloudflare.com/billing/manage/budget-alerts/).

### How to publish

- `npm run data:relationships` regenerates the combined relationship facts from the checked-in
  joint-route, journey-pair and LWB ownership sources. The publisher validates all five production
  datasets, builds the manifest and stages files under ignored `.cache/reference-snapshot/`.
- `npm run reference:snapshot` is a local **no-upload** validation/staging command. It prints the
  release revision and each dataset's size/hash.
- `npm run reference:ensure -- --validate-only` reads and fully verifies the active and previous
  KV data releases without writing either pointer. Without `--validate-only`, it restores the
  verified previous release if the active one is unusable; `--require-active` additionally fails
  when such repair was needed. This is the same AIO guard used by publication and rollback, not a
  separate fallback implementation. The command needs the same KV credentials as the publisher.
- The main-only GitHub workflow [`publish-reference-data.yml`](../.github/workflows/publish-reference-data.yml)
  is dispatched Saturday at 01:45 UTC by the grouped Cloudflare Worker cron `5,45 1,2 * * SAT,MON`: weekly source preparation;
  a full stop-directory census every 28 days; GMB fare refresh plus detached OD staging every 28 days
  on alternating Saturdays; and government holiday refresh every 84 days (with a one-time full refresh
  on Saturday `2027-01-02` UTC). The first job validates and
  stores a complete source snapshot without changing the active release. The second restores that
  snapshot, or the last complete source snapshot when current preparation fails, and revalidates
  it without running source builders. Manual dispatch can select an existing source snapshot by
  `source_snapshot_id`; `validate_only` runs the same preparation/validation path without KV writes.
  The per-push CI review owns tests, typechecks, committed-data checks and the production build;
  the publisher does not repeat them. Source-snapshot creation validates all five datasets and
  their hashes, `reference:snapshot` stages the complete release, and the AIO guard validates the
  exact candidate before any active-dataset upload. The OD sidecar is uploaded separately and is
  not an active manifest dataset or an app migration. The workflow does not commit or push
  generated files; `manifest.json` remains the only active snapshot pointer.
- The detached OD value can also be uploaded with `npm run publish:gmb-od-staging` when the
  Cloudflare credentials are configured securely. The scheduled/manual workflow is preferred so
  the strict data checks run first. This key is private in KV and is not exposed by a Worker route.
- Local upload is available with `npm run publish:reference-snapshot` when
  `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are configured in the process environment.
  Never put those credentials in the repository or chat.
- To roll back, run the main-only [`rollback-reference-data.yml`](../.github/workflows/rollback-reference-data.yml)
  workflow with a retained 64-character revision. It reads and validates the archived manifest and
  all five values before switching the mutable pointer. Set `validate_only` to perform the same
  validation without changing any KV key. It never contacts upstream sources, runs source
  builders, deploys app code, or changes Git.

The Worker cron runs on Saturdays at 01:45 UTC and is the only clock: it dispatches the regular
operator/government source refresh weekly, the full stop-directory census every 28 days, GMB fare
refresh plus detached OD staging every 28 days on alternating Saturdays (14 days offset from the
census), and government holiday refresh every 84 days (12 weeks). The stop crawl can issue thousands
of rate-limited Citybus requests; GMB fare work is placed on the other Saturday to spread load. A
refreshed holiday feed must include a listed date at least 120 days after capture to cover the next
quarterly interval plus margin; otherwise the old validated calendar remains and the publish fails.
The holiday dataset is still included in each weekly complete manifest. See the source-cache and
refresh prerequisites in [`data-sources.md`](data-sources.md).

### Current production status — 2026-12-10

Read-only KV inspection confirmed the active and previous complete release records described in
the verdict, including the active archive, previous rollback pointer, and the
`control/source-latest.json` source archive. The 10 December catch-up was activated through the
validated rollback path, exercising restoration from a retained release. The temporary
read-only diagnostic workflow/script used for the inspection were then deleted.

The remaining proof is at the application boundary: a Hong Kong-network request through the
deployed Worker, browser installation of the complete release, and an open-tab sync. Do not treat
the KV inspection alone as evidence for those checks.

### First production enablement in a new environment

For a new namespace, complete the following checklist. For the current production namespace, the
KV publication/rollback portions have the evidence above; do not re-seed it merely to repeat them.

1. The cadence is weekly snapshots/source refreshes, a full stop census every 28 days, GMB fares
   and detached OD staging every 28 days on alternating Saturdays, and government holidays every
   84 days. Each fresh holiday calendar must reach at least 120 days beyond capture. The Worker's
   grouped cron runs at 01:45 UTC on Saturdays and dispatches the Saturday publisher; this requires the
   `GITHUB_DISPATCH_TOKEN` secret described in [deployment.md](deployment.md).
2. Confirm the Workers KV namespace exists in the Cloudflare account and that its ID matches the
   `REFERENCE_DATA` binding in `wrangler.jsonc`. It is private to the Worker; do not create a public
   data URL.
3. Deploy the reviewed SPA/Worker from `main`. The browser retains bundled defaults if the active
   manifest has not yet been published or the KV endpoint is unavailable.
4. Confirm the GitHub Actions secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are set.
   The token needs Workers KV Storage edit access. Do not expose the token in logs or chat.
5. Dispatch the publisher once to seed the namespace. Set `publish_gmb_od=true` to also write the
   validated OD-only payload to the private `staging/gmb-od/current.json` key from the committed
   artifact; this does not add a sixth manifest dataset or change any app/Worker reader. Confirm the
   manifest route returns a valid revision, all five versioned endpoints return their declared
   bytes, and the app installs the release. Verify the staging key separately with an authorized
   read-only KV check. Publish a second compatible revision and verify open-tab sync and rollback
   before treating data-only updates as operational. Then run `npm run reference:ensure --
   --validate-only` to confirm both retained KV data releases are complete and internally valid.

Until those steps are completed against the deployed Worker, a new environment has configuration
and a verified KV release process—not a verified browser rollout. For the current production
environment, use the dated status above rather than the original 2026-12-04 statement that no KV
data had been uploaded.

### Data families and publication policy

| Family | Refresh policy | Can publish without app deployment? |
|---|---|---|
| Stop/route catalogues, variants and fares | Regular source/catalogue refresh weekly; full stop census every 28 days. GMB fare XML is refreshed every 28 days on alternating Saturdays; current fare projections remain in the weekly `routes` release. | **Yes**, once the reader deployment and KV namespace are ready; stop/route data are one compatible release. |
| Staged GMB OD matrix | Upload the validated OD-only payload every 28 days to `staging/gmb-od/current.json`, outside the active manifest. | **Stored in KV but not usable by the app yet**; no route, Worker endpoint, or app reader is being migrated in this work. |
| Official GTFS schedules and crosswalks | Refresh feed revisions, then validate native stop-sequence mappings and regressions. | **Yes** for supported profiles; new evidence semantics require a code deployment. |
| KMB getschedule gap decisions | Human-reviewed refresh and explicit approval before a change is included. | **Yes** as a value after review; never as an unreviewed automatic overwrite. |
| Rail locations | Rebuild the bounded index with source metadata, then run schema checks. The index is refreshed in the weekly source workflow. | **Yes** within the supported schema. |
| Government public holidays | Refresh from 1823's iCalendar feed every 84 days (12 weeks); require a listed date at least 120 days beyond capture before replacing the last validated calendar. The calendar is still republished in each weekly manifest. | **Yes** within the supported schema; no fare/calendar logic changes. |
| Joint journey relationships and LWB ownership | Regenerate the JSON facts from reviewed/generated source tables and check them against the matching catalogue. | **Yes** within the supported schema; matching and display rules stay code. |
| ETAs and next-train predictions | Continue direct runtime requests and existing polling/caching. | Already **yes**; no KV copy or scheduled snapshot needed. |
| Parsers, schema definitions, source adapters, identity/resolution rules and UI presentation strings | Change and test application code. | **No**; these require an app/Worker deployment. |

A remote reference snapshot is not an instruction bundle. It can replace supported facts, not
parser behavior, fare rules, arbitrary translations/markup, source adapters, or security policy.

## Validation and limits

The implementation review traced the browser loaders, query-cache installation, Vite asset/dev
plugins, Worker routing and region gate, KV binding, builder/publisher scripts, and GitHub workflows.
Local checks cover the manifest contract, hash/size/schema rejection, complete-release cache and
offline fallback, Worker region/KV routes, and the versioned Vite development endpoints. The
`reference:snapshot` command validates the currently committed release without uploading it.

This review also found that `data/kmb-getschedule-gap-fills.json` records `capturedAt`, but the age
report did not recognize that field. `scripts/check-data.mts` now includes top-level and nested
`capturedAt` timestamps, and a regression test pins that behavior. The current rail-station index
has source links but no build timestamp, so the report still marks it **undated** and the `--strict`
one-year check cannot age-gate it; the builder should add source-fetch/build metadata on a future
refresh rather than assigning a guessed date to this snapshot.

`npm run data:check -- --strict`, unit tests, typecheck, and local snapshot validation establish
internal consistency and packageability only. They do **not** prove fresh upstream availability,
Cloudflare production state, the account's namespace/token configuration, data correctness today,
or a successful live publish. Those require the separate dated checks described above. The
production KV verification is evidence about the recorded manifests/archives at that time, not a
guarantee that the next upstream refresh will succeed or that the currently deployed browser
client has installed the same revision.
