# Data sources and maintenance

**Role:** maintained data-maintenance reference for contributors and coding agents. The command
chain and file roles should be checked against `package.json`, the named builders, and committed
artifacts whenever they change. This page does not claim that every upstream endpoint was freshly
queried.

The browser uses generated directories, catalogues, fares, schedules, and patterns, but fetches
arrival predictions and some route stop lists at runtime. Build-time inputs are not all browser
assets. See the [runtime data updateability audit](runtime-data-updateability.md) for the production
update path, workflow behavior, and the distinction between runtime feeds and shipped snapshots. A
file's `generatedAt` records a build, **not necessarily a new upstream download**:
builders can reuse cached source responses. The consolidated stop-index builder, KMB/CTB GTFS schedule builders, and NLB page/API refreshers
now snapshot freshly fetched raw responses under `.cache/operator-raw/`, with URL, fetch time,
content hash, headers, and byte length in sidecars, before parsing or normalization. The GMB XML
inputs are also captured before parsing and cached under `.cache/td/`. These local snapshots are
not committed normalized data; the holiday calendar and LWB ownership refresh now use the same
raw-response capture helper, while remaining fare builders still have source-specific caches during
the ingestion refactor. The scheduled reference publisher forces a fresh per-stop fare crawl,
restores fare-page cache entries from recent runs, and permits Citybus legacy route pages up to 14
days old only as a fallback after transient network/server failures. Citybus operator-page requests
use six attempts, a longer timeout/exponential backoff, and a 500 ms pause between detail pages to
reduce reset bursts. As a mitigation for CI's read-side ECONNRESETs, they request identity-encoded
HTML rather than gzip-compressed bodies; page parsing is unchanged. If a transient error persists and there is no cached response,
the refresh still fails closed rather than publishing an incomplete snapshot; the workflow saves successful
fare-page downloads from that attempt so a rerun can reuse them. If the legacy route-search page cannot be reached or yields no matching rows, the builder tries
the known route-type combinations; when it does return matching rows, the builder avoids probing
extra guessed combinations. Each fallback is recorded in `data/fare-stops.json` `sourceWarnings` and surfaced in the
Actions summary; permanent refusals are not masked. GTFS runtime attachment accepts
`unique-sequence` and `dominant-candidate` evidence (the basis stays recorded in the artifact).
Legacy `dominant-candidate` records can remain in the schedule
artifact as audit history for keys still present in the catalogue, and those records are attached
to the runtime route index and compared like other mapped profiles (selection still requires a
unique fit). For how this page relates to other docs, see the
[documentation index](README.md).

## Committed files

Every JSON file under `data/` is listed below. `packages/core/test/dataSources.test.ts` checks
that the files and documented npm scripts exist; `npm run data:check` checks provenance,
minibus native identities/catalogue correspondence, fare coverage and Citybus labels. It reports
recognized build/capture timestamps; `--strict` also rejects dated files more than a year old.
Undated files cannot be age-gated: `data/rail-stations.index.json` currently has source URLs but no
build timestamp. The captured KMB getschedule snapshot uses `capturedAt`, which the age check reads.

| File | Contents and source | Rebuild |
|---|---|---|
| `data/stops.index.json` | Native stop records; Citybus stop→route relations and base catalogue; GMB native variants; NLB journey/stop mappings; optional pole evidence. Uses KMB's native stop API, TD's structured GMB ROUTE/RSTOP/STOP XML (HK1980 coordinates converted to WGS84), Citybus route/route-stop/stop APIs and NLB APIs. TD's bus GeoJSON is **not** the Citybus ETA stop-ID namespace. Inspect the committed file for the current record count. | `npm run refresh:data` for all operators; `npm run index:stops -- --gmb-only` for GMB only; `npm run data:nlb` for NLB only. |
| `data/routes.index.json` | Searchable direction/variant rows, franchised fare books, GMB route and stop fares, and pattern metadata, assembled from the directory, operator catalogues and the fare/variant inputs below. Verified GTFS profiles and separately typed KMB getschedule gap profiles are attached only to matching native patterns. Inspect the committed file for the current row count. | `npm run data:routes` (the `--routes-only` build path); full and targeted directory refreshes also rebuild the relevant catalogue data. |
| `data/rail-stations.index.json` | Official coordinate index for 97 MTR ETA station codes and all 68 Light Rail ETA stop IDs. Point coordinates come from Lands Department iGeoCom via DATA.GOV.HK; bilingual names and service IDs/routes come from MTR's official CSVs. The builder joins by English names, checks Chinese names, and fails closed on incomplete coverage. OpenStreetMap is not used. | `npm run index:rail` downloads the iGeoCom GeoJSON and MTR station/Light Rail CSVs, validates the joins, and rebuilds the file. |
| `data/kmb-gtfs-schedules.json` | Official TD English GTFS frequency windows, fixed-time trips and calendars for stop-sequence-verified KMB/LWB patterns. Route IDs map to KMB `service_type` only after ordered native-stop comparison; the separate window/fixed-trip records remain distinguishable. | `npm run gtfs:schedules`; route catalogue refreshes attach the profiles. |
| `data/kmb-getschedule-gap-fills.json` | Reviewed KMB `getschedule` entries not already covered by GTFS using same-kind comparisons, plus assessments for a reviewed subset of 164 patterns, not a census of every KMB catalogue row. The artifact identifies 86 patterns as `empty` (no parseable fixed/window timing) and preserves KMB ETA identity via route/direction/service type. Unassessed rows are left without `kmbStatus`; they are not inferred to be empty. An `empty` assessment may legitimately have no observed `originStopId`, while any positive gap profile still requires a timed-data assessment and native origin identity. Every record is validated even when its route is absent from the current catalogue; malformed records fail closed. Structurally valid stale keys are omitted with a build warning because no current native pattern can use them. It records source timestamp, GTFS revision and held/unassigned decisions. The supplied capture is timestamped 2026-12-01 and is intentionally retained; `packages/core/src/kmbScheduleEvidence.ts` treats these entries as positive-only gap evidence, never as a negative service test. Held 272A regular collisions and the shared H candidate are not assigned. | Refresh the KMB getschedule capture and rerun the reviewed gap-map adjudication before replacing this snapshot; `npm run data:routes` validates and attaches assessments/profiles. |
| `data/ctb-gtfs-schedules.json` | Official TD English GTFS frequency windows, fixed-time trips and calendars for stop-sequence-verified Citybus patterns. CTB, `KMB+CTB` and `LWB+CTB` route records are candidates only; each still has to match the Citybus catalogue stop sequence. Profile counts belong to a source-revision snapshot; inspect this artifact for current coverage. | `npm run gtfs:ctb-schedules`; route catalogue refreshes attach the profiles. |
| `data/ctb-fares.json` | Current Citybus fare-list input from `https://hkbus.github.io/hk-bus-crawling/routeFareList.min.json`, with operator-page checks. Retired desktop prices are not accepted as current fare figures. | `npm run fares:ctb`; pass `-- --refresh` to ignore its cached copy. |
| `data/fares.json` | KMB/LWB and Citybus route-level fares and service-pattern metadata; reads KMB's published route pages and `data/ctb-fares.json`, with Citybus pages used for patterns. | `npm run fares:index`; operator-only and refresh options are documented in the builder. |
| `data/fare-stops.json` | Published per-stop boarding fares, ordered native stop IDs and Citybus pattern stop tables. Uses operator stop/fare pages, joined by native IDs. | `npm run fares:stops`; rebuild after source fare/stop changes. |
| `data/gmb-fares.json` | Compact compatibility data built from TD's `ROUTE_GMB.xml`, `RSTOP_GMB.xml`, and `FARE_GMB.xml`: flat/lowest/full fare summaries and `byStop`, the app's fare-to-final-stop projection. The 98,146-cell lossless OD matrix is deliberately excluded from Git. | The scheduled source refresh and separate OD staging upload run every 28 days, offset from the full stop census; other weekly publishes retain the compact validated fare artifact. The matrix is generated into the ignored, runner-local `data/gmb-fares-od.json` sidecar and published to `staging/gmb-od/current.json`, outside the five-dataset manifest. It is **not read by the app or exposed by a Worker endpoint**; no migration has started. Manual `npm run fares:gmb -- --refresh` forces fresh TD XML and creates both outputs. |
| `data/gmb-fares-od.json` (workflow-local, ignored by Git) | Full native TD GMB OD matrix with ordered stop IDs and `[ON_SEQ, OFF_SEQ, PRICE]` cells; produced only during a fresh fare build for validation and KV staging. | `npm run fares:gmb -- --refresh` writes this sidecar; the publish workflow validates and uploads it, then discards the runner workspace. It is not a committed source or an app input. |
| `data/gmb-catalogue-reconciliation.json` | Additions and previous local route-direction identities absent from the TD XML, compared to the last committed stop-index catalogue. | `npm run index:stops -- --gmb-only` or a full stop-index build. |
| `data/ctb-variants.json` | The operator's Citybus mobile journey census: native stop order, per-stop fares and bilingual journey names from `https://mobile.citybus.com.hk/nwp3/`. A build input, not a separate browser download. | `npm run variants:ctb -- --all`, `npm run variants:names -- --all`, then `npm run variants:build`. |
| `data/nlb-patterns.json` | NLB's service notes, timetable footnotes, explicit special-departure designations and partial-service stop flags from `https://www.nlb.com.hk/en/route` and its 66 linked journey pages. The v2 `stop.php` API supplies native stop IDs; complete ordered bilingual-name/coordinate validation maps website flags into the API namespace (`stopIdNamespace: nlb-api`). | `npm run patterns:nlb`, then `npm run data:nlb` to fold the notes into the indexes. |

## Runtime snapshot defaults outside `data/`

These committed JSON/table files feed the five bounded browser datasets used by the versioned
reference-data release. They are not additional `data/*.json` downloads.

| File | Contents and source | Rebuild |
|---|---|---|
| `packages/domain/src/data/public-holidays.json` | Shipped fallback for the government's 1823 iCalendar holiday feed, with source URL, capture time and ISO dates. | The KV publisher refreshes this source quarterly (every 84 days); on other weekly publications it reuses the last validated calendar. A fetched calendar is rejected unless its last listed holiday is at least 120 days after capture, covering the 84-day refresh interval plus a margin. `npm run data:holidays` can still be run manually. |
| `packages/core/src/data/reference-relationships.json` | Normalized runtime values for joint routes/bounds, paired journeys and LWB ownership. | `npm run data:relationships` assembles the generated source tables after `npm run joint:routes`, `npm run joint:journeys`, and `npm run data:lwb-ownership`. |
| `packages/core/src/data/lwbRoutes.ts` | Generated default operator-ownership codes from TD's franchised-bus route JSON, including LWB+CTB features. | `npm run data:lwb-ownership` fetches/captures TD's source response; no data is guessed from route-number similarity. |

### Source transport integrity

NLB's website and the iGeoCom download omit an intermediate certificate from their TLS handshakes.
The builders append the relevant public intermediate from `scripts/lib/certificates/` only for
those sources. Node's normal trust roots, hostname checks, and certificate-expiry validation remain
enabled; a refresh must never work around a chain failure with
`NODE_TLS_REJECT_UNAUTHORIZED=0` or an equivalent global bypass. Regression tests use a synthetic
chain so verification stays deterministic without contacting either upstream.

The supported snapshot contract and operational publishing/rollback steps are in the
[runtime data updateability audit](runtime-data-updateability.md). `npm run reference:snapshot`
validates and stages the full snapshot locally under ignored `.cache/reference-snapshot/` without
uploading. The main-only GitHub workflow publishes to Workers KV after the namespace binding,
Worker deployment and `CLOUDFLARE_API_TOKEN`/`CLOUDFLARE_ACCOUNT_ID` secrets are configured.

The publisher is two-phase. `prepare-source` may contact upstream sources and writes only an
immutable, fully validated source snapshot plus its own `control/source-*` pointers. The `publish`
job restores that snapshot (or the last complete source snapshot if the current refresh failed),
revalidates it without running source builders, and only then writes the active reference release.
Source restore is keyed by the `source_snapshot_id` from `control/source-*`; a reference-release
revision is not a source archive key and must not be substituted for one. The normal per-push CI
review owns tests, typechecks, committed-data checks and the production build; the publisher does
not repeat that suite. Its publication-only gates are the complete source snapshot, the staged
release manifest and the exact candidate/read-back checks in the KV guard.
A partial cache is a resumability aid, never a publishable release. The shared raw HTTP cache and
operator caches make a retry resume completed work instead of cold-crawling every source. Rollback
reads only the retained KV release archives.

The KV data release has its own integrity gate and fallback, independent of the source snapshots.
Publication, fallback verification/repair, and explicit rollback all call one AIO reference-release
guard. Before any KV write, it validates the candidate manifest revision, every exact dataset
length/hash and schema, and the cross-dataset route/relationship invariants. It independently
verifies the active and previous KV control records against their immutable archives, uploads the
candidate archive, reads it back, and moves `manifest.json` last. The
`control/previous-manifest.json` pointer is updated only from a fully verified existing release;
a malformed active manifest or corrupt active archive cannot overwrite a good previous release.
After publication one workflow guard pass verifies active/previous again and, if needed, restores
the verified previous KV data release. A failed candidate still fails the job so the fallback
cannot hide a data-refresh problem.

Just-written archive and pointer values use a 25-attempt, five-second read-back budget. This is
intentional: Cloudflare KV can cache negative lookups, and a new value can take 60 seconds or more
to become visible. Ordinary checks of existing releases keep the shorter retry budget. The
read-back requirement is part of the shared guard, not a workflow-specific retry patch.

The approved schedule runs regular source refreshes weekly on Saturdays, a full stop-directory
census every 28 days, and a GMB fare refresh every 28 days on the alternating Saturdays, anchored
to Saturday 2026-12-05 UTC (with a one-time full refresh scheduled for Saturday 2027-01-02 UTC).
See the audit for the schedule details and the distinction between this branch's setup and verified
production behavior.

Record counts change when inputs are rebuilt; they are not counts of distinct route numbers,
running vehicles, or current ETA coverage. Query the committed index for a snapshot-specific
count and note its source metadata before quoting it. Stop-record counts precede canonical
physical-stop grouping.

The schedule-evidence scope and non-authoritative use are described in
[gtfs-pattern-evidence.md](gtfs-pattern-evidence.md). Detailed profile counts in
[gtfs-schedule-coverage.md](gtfs-schedule-coverage.md) belong to that report's named feed revision,
not an automatically refreshed inventory.

## Routine refresh: the actual command chain

`npm run data:build` executes the source-building steps below **in this order**, as defined in
`package.json`. `npm run data:refresh` runs that build, then `data:check`, `audit:routes` and
`npm test`. The publisher uses `npm run source:build`, which is the same build followed by the rail
index and a final route-catalogue rebuild:

| Step | Command | Purpose |
|---|---|---|
| 1 | `npm run fares:ctb` | Update the Citybus fare-list artefact. The scheduled open-data publisher sets `CTB_FARES_REFRESH=false` to retain the committed `data/ctb-fares.json` without contacting `data.hkbus.app` or creating `.cache/hkbus`. |
| 2 | `npm run fares:index` | Rebuild route fares and service-pattern metadata. |
| 3 | `npm run fares:stops` | Rebuild operator-native stop fare tables and Citybus pattern sequences. |
| 4 | `npm run fares:gmb` | Rebuild exact minibus OD fares and compatibility projections from TD XML. The scheduled publisher sets `GMB_FARES_REFRESH=false` on non-due weeks to preserve the last validated file; when due it sets `true` to force a fresh XML read. An ordinary manual `npm run data:refresh` with the variable unset still runs the builder. |
| 5 | `npm run data:routes` | Rebuild the catalogue from refreshed operator inputs before attaching schedule profiles. |
| 6 | `npm run gtfs:schedules` | Refresh TD GTFS windows/calendars and the verified KMB/LWB crosswalk. |
| 7 | `npm run gtfs:ctb-schedules` | Validate Citybus stop sequences against CTB/shared-agency GTFS candidates. |
| 8 | `npm run joint:routes` | Regenerate official joint-route and bound facts from the refreshed GTFS inputs. |
| 9 | `npm run joint:journeys` | Regenerate native journey-pair facts from unique official crosswalks. |
| 10 | `npm run data:lwb-ownership` | Refresh TD's published LWB-owned route codes and capture the source response. |
| 11 | `npm run data:routes` | Rebuild the catalogue with the refreshed fare and schedule profiles. |
| 12 | `npm run patterns:nlb` | Refresh NLB's published service notes and timetable footnotes. |
| 13 | `npm run data:nlb` | Refresh NLB journeys, stop relations, fares and pattern metadata. |
| 14 | `npm run data:holidays` | Rebuild the Hong Kong general-holiday calendar. |
| 15 | `npm run data:relationships` | Assemble the five runtime relationship tables from the generated source facts. |
| 16 | `npm run data:check` | Check generated data/provenance/identity integrity. |
| 17 | `npm run audit:routes` | Audit the built route listings and Citybus labels/default journeys. |
| 18 | `npm test` | Run script, core, domain and web regression tests. |

### Before running it

- `data:build` and `source:build` reuse the committed `data/ctb-variants.json` rather than
  running `npm run variants:build`, because `.cache/ctb-mobile/variants.json` is excluded from
  the open-data publish workflow and absent from fresh checkouts. To rebuild
  `data/ctb-variants.json` manually from the mobile census, populate the cache first with
  `npm run variants:ctb -- --all` and `npm run variants:names -- --all`, then run
  `npm run variants:build`.
- This chain is not a fresh complete-directory census and does not itself fetch a new mobile
  journey census. Rebuild the relevant directory when operator stop/route membership changes.
  If GMB membership changes, refresh its directory before rebuilding minibus fares.
- Network crawls can take minutes or longer. Some builders reuse cached responses; inspect
  their cache/refresh options before claiming that an upstream has been checked anew.
- Do not run a large Citybus crawl repeatedly to work around HTTP 403/429. Keep successful
  cached results, wait, and reduce concurrency. Refusal is not evidence of route withdrawal.

## Directory refresh choices

| Need | Command and effect |
|---|---|
| Complete stop census | `npm run refresh:data` runs `build-stop-index.mts --include-ctb`, including all four operator families. Citybus requires thousands of route/stop requests and is resumable. |
| GMB only | `npm run index:stops -- --gmb-only` refreshes minibuses while preserving other operators' stop records and NLB journey/fare data. |
| NLB only | `npm run data:nlb` uses the shared NLB builder and updates only the relevant directory/catalogue/fare data. |
| Catalogue only | `npm run data:routes`, equivalent to `npm run index:stops -- --routes-only`, reuses the existing stop directory, includes its NLB journeys and preserves NLB fare tables. |
| Pole evidence | `npm run data:poles` rebuilds optional per-stop metadata from committed operator stop orders and published journey destinations. |

**A bare `npm run index:stops` does not include Citybus.** It writes a new directory from the
selected sources; it is not the safe default for preserving a full multi-operator directory.
Choose the explicit full or targeted path above. TD bulk downloads are reused for up to
30 days by `cachedDownload`; a directory build timestamp does not prove a cold upstream fetch.

All relevant refresh paths run the common pole-evidence enrichment. It does not invent
physical shared-pole IDs or alter native IDs, fares or published stop orders. Bearings remain
available to scoped joint-partner matching, but do **not** gate canonical group membership.
See [logic-spec.md](logic-spec.md) §5.7–5.8.

## Refresh merge and retention rules

Refreshes are conservative merges, not permission to let a partial upstream response erase
previously published evidence:

- Fresh operator rows, native sequences, and fare alignments always win.
- If a route's boarding order or final call cannot be read in the current run, the same route
  key's last published sequence can be retained. A genuinely new route with unknown order remains
  unknown; a retained sequence is not presented as a fresh upstream read.
- Reviewed KMB special/seasonal patterns may be retained only when they exist in both the
  committed getschedule assessment map and the previous published catalogue. Their schedule
  attachments are stripped and rebuilt from current artifacts, so stale GTFS/review evidence does
  not ride along.
- Per-route KMB fare-stop alignments fall back to the previous successful alignment only when the
  current run cannot read that route. One route's failure must not remove another route's evidence.
- Legacy `dominant-candidate` schedule mappings may be retained as audit evidence when their key
  still exists, and such records are runtime-attached alongside `unique-sequence` mappings
  (selection still requires a unique fit at the call).

These rules preserve evidence across transient upstream gaps while keeping fresh data authoritative.
They do not prove that an absent route is still operating.

## Other generated evidence

These live in source rather than as separate `data/*.json` downloads:

- `packages/domain/src/data/public-holidays.json`: official 1823 iCalendar dates from
  `https://www.1823.gov.hk/common/ical/en.ics`, refreshed with `npm run data:holidays` and used
  as the shipped fallback/runtime snapshot default. NLB selects a single fare for the Hong Kong
  date; refresh the calendar before its coverage expires. Dates outside the recorded calendar
  cannot acquire an invented public-holiday designation.
- `packages/core/src/data/jointRoutes.ts`: official KMB/LWB–Citybus route and bound evidence,
  generated from combined-agency TD GTFS records plus unique ordered-stop crosswalks. Regenerate
  with `npm run joint:routes`. Route numbers and terminus/geometry similarity alone
  are not evidence.
- `packages/core/src/data/jointJourneys.ts`: native KMB-family/Citybus journey pairs derived
  only from a shared official combined-agency GTFS route_id/direction_id with unique ordered-stop
  crosswalks on both sides. Regenerate with `npm run joint:journeys`. Ambiguous/missing pairs stay
  unknown, and this schedule evidence never identifies a live vehicle.
- Per-stop `p` metadata inside `data/stops.index.json`: published route/direction/destination,
  endpoint and conservative bearing evidence. `npm run data:poles` rebuilds it from committed
  sources. Physical-pole confirmations are not inferred from proximity.

## Source-isolation and identity checks

The GMB source-isolation rule is enforced by explicit `gmbRoutes` ownership and regression
checks: a generic `routes` field from another operator must never be collected as a minibus.
The historical counts and examples from the original cleanup are in
[minibus-audit.md](minibus-audit.md); do not treat them as a fresh census.

`scripts/lib/gmb-catalogue.mts` collects only explicit `gmbRoutes`. Every variant must have
positive integer `routeId` and `routeSeq`, region `HKI`/`KLN`/`NT`, and a nonempty route code;
duplicate keys fail validation. Catalogue-only builds apply the same checks. `data:check`
requires the searchable minibus catalogue to match the directory's native keys and codes.
`scripts/test/gmb-catalogue.test.mts` runs as part of `npm test` and covers mixed-operator builds.

TD and the ETA publisher can disagree. Missing ETA coverage is not proof that TD withdrew a
published route. The older full ETA-ID findings are clearly separated in
[minibus-audit.md](minibus-audit.md); re-run the named audit and record its coverage before
making current inventory claims.

## Fare and pattern rules

- The workflow-local `data/gmb-fares-od.json:od` sidecar carries every GMB boarding/alighting
  fare from TD's XML by native route/direction and stop-sequence numbers, plus ordered stop IDs.
  It is validated and staged to `staging/gmb-od/current.json` in KV, not committed to Git.
  `data/gmb-fares.json:byStop` remains the app compatibility projection to the route sequence's
  final stop. Flat and lowest fare projections are derived from the matrix; zero-valued cells
  remain exact and are never replaced by guessed fares. The GMB builders rely on native XML IDs.
- NLB fares stay keyed by native journey ID. Weekday and holiday source prices are retained,
  but the interface selects only the fare applicable to the Hong Kong date. Timetable
  footnotes never fabricate journey IDs, stop sequences, actual-running claims or fares.
- Citybus ordinary journeys use the operator's published stop order where available. When
  no journey is named ordinary, the first published running is the default; a union of
  alternative branch stop lists is not automatically an ordinary journey.
- Pattern descriptions remain the operator's words, with bilingual formatting/shorthand
  normalization in `scripts/lib/journey-labels.mts`. No label is invented for an unnamed journey.
  When Citybus appends an English timetable clause to its Chinese `name`, normalization can remove
  that clause without requiring an exact `nameEn` match. Legitimate bilingual proper names and
  embedded stop/route codes such as `香港 Disneyland`, `香港 The Peak`, `香港 MTR`, and
  `往屯門站-C1` are preserved; the separate English field carries the translation.
- Unknown fare coverage stays unknown. Do not copy retired prices or use distance to estimate one.

## Audits and validation

- `npm run data:check`: source documentation, command existence, generated-data identity,
  Citybus label and fare integrity; `-- --strict` adds the one-year age limit.
- `npm run audit:routes`: built catalogue journeys, bilingual labels and default Citybus runnings.
- `npm run audit:ctb-standard`: ordinary Citybus rows against the committed mobile census;
  `-- --live` additionally queries the government stop feed.
- `npm run audit:ctb-patterns`: legacy desktop pattern-page audit, with upstream-refusal accounting.
- `npm run audit:variants`: service-variant audit; network/cache assumptions are in the script.
- `node_modules/.bin/tsx scripts/audit-minibus.mts --refresh`: full ETA catalogue/ID comparison;
  it writes `docs/minibus-audit.md`. It is a network audit, not part of ordinary unit tests.
- `npm test`, `npm run typecheck`, `npm run build`: regression checks and production compilation.

Review generated diffs before committing. Targeted refreshes should not rewrite unrelated
operator data. Never remove a legitimate direction or special journey just to make an audit
count reach zero. If an upstream is unavailable, report the unverified coverage rather than
calling the audit complete.

## Runtime predictions and caching

Arrivals are requested from KMB/LWB, Citybus, GMB and NLB feeds at runtime. Citybus uses the
same-origin Worker relay; the other adapters can call their CORS-enabled feeds directly.
Predictions can live briefly in client/query or edge caches and in an in-memory following
session; they are not a durable arrival-history dataset. Normal boards poll at 30 seconds;
the selected-departure timeline polls at 25 seconds. Exact native journey/call identities remain
part of the query/cache scope.

The build copies the shipped stop, route and rail indexes into the web assets and assigns
independent content hashes/cache tags. Build and deploy after accepting data changes. Do not overwrite deployed
bytes under an old immutable URL or assume an existing on-device cache has seen a new source file.
