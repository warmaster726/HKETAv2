import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const workflow = readFileSync(
  new URL("../../.github/workflows/publish-reference-data.yml", import.meta.url),
  "utf8",
);
const rollback = readFileSync(
  new URL("../../.github/workflows/rollback-reference-data.yml", import.meta.url),
  "utf8",
);
const rollbackScript = readFileSync(
  new URL("../rollback-reference-snapshot.mts", import.meta.url),
  "utf8",
);
const publisherScript = readFileSync(
  new URL("../publish-reference-snapshot.mts", import.meta.url),
  "utf8",
);
const guardScript = readFileSync(
  new URL("../lib/reference-release-guard.mts", import.meta.url),
  "utf8",
);

const prepareJob = workflow.split(/\n  publish:\n/)[0]!;
const publishJob = workflow.split(/\n  publish:\n/)[1]!;

test("source preparation is the only phase that refreshes upstream sources", () => {
  assert.match(prepareJob, /prepare-source:/);
  assert.match(prepareJob, /RAW_SOURCE_CACHE_DIR: \.cache\/http/);
  assert.match(prepareJob, /npm run variants:ctb -- --all --refresh --require-complete/);
  assert.match(prepareJob, /npm run fares:stops/);
  assert.match(prepareJob, /npm run source:snapshot -- create/);
  assert.match(prepareJob, /npm run source:snapshot -- store/);
  assert.doesNotMatch(prepareJob, /npm run publish:reference-snapshot/);
  assert.doesNotMatch(prepareJob, /kv\.put\(["']manifest\.json/);
});

test("publication restores a complete source snapshot and never calls an upstream source builder", () => {
  assert.match(publishJob, /Restore a complete source snapshot \(no upstream source requests\)/);
  assert.match(publishJob, /npm run source:snapshot -- restore/);
  assert.match(publishJob, /npm run data:check -- --strict/);
  assert.match(publishJob, /npm run audit:routes/);
  assert.match(publishJob, /npm run typecheck/);
  assert.match(publishJob, /npm run build/);
  assert.match(publishJob, /npm run publish:reference-snapshot/);
  for (const builder of [
    "variants:ctb",
    "variants:names",
    "fares:ctb",
    "fares:stops",
    "fares:gmb",
    "gtfs:schedules",
    "gtfs:ctb-schedules",
    "patterns:nlb",
    "data:nlb",
    "data:relationships",
    "data:lwb-ownership",
    "refresh:data",
  ]) {
    assert.doesNotMatch(
      publishJob,
      new RegExp(`npm run ${builder.replace(":", "\\:")}(?:\\s|$)`),
      `${builder} must not run in the publish job`,
    );
  }
});

test("a failed or skipped source preparation falls back to the last complete KV source snapshot", () => {
  assert.match(publishJob, /needs\.prepare-source\.result == 'success'/);
  assert.match(publishJob, /PREPARE_RESULT: \$\{\{ needs\.prepare-source\.result \}\}/);
  assert.match(
    publishJob,
    /elif \[ "\$VALIDATE_ONLY" = "true" \].*?; then[\s\S]*?npm run source:snapshot -- restore --target-root \./,
  );
  assert.match(publishJob, /last complete KV snapshot/);
  assert.match(publishJob, /source_origin=fallback/);
});

test("source snapshots are only prepared when refresh_sources is requested", () => {
  assert.match(
    prepareJob,
    /name: Create complete source snapshot\n\s+id: source\n\s+if: inputs\.refresh_sources == true/,
  );
  assert.match(
    prepareJob,
    /name: Store immutable source snapshot in KV\n\s+if: inputs\.refresh_sources == true/,
  );
  assert.match(
    prepareJob,
    /name: Upload source snapshot for this publish job\n\s+if: inputs\.refresh_sources == true/,
  );
});

test("validation-only dispatch can complete without credentials or any KV write", () => {
  assert.match(workflow, /validate_only:/);
  assert.match(
    prepareJob,
    /Check source-snapshot storage credentials are configured\n\s+if: inputs\.validate_only != true && inputs\.refresh_sources == true/,
  );
  assert.match(
    prepareJob,
    /Store immutable source snapshot in KV\n\s+if: inputs\.refresh_sources == true && inputs\.validate_only != true/,
  );
  assert.match(
    publishJob,
    /Check publishing credentials are configured\n\s+if: inputs\.validate_only != true/,
  );
  assert.match(
    publishJob,
    /Publish freshly prepared GMB OD matrix to isolated KV staging key\n\s+if: inputs\.validate_only != true && inputs\.publish_gmb_od == true/,
  );
  assert.match(
    publishJob,
    /Publish immutable datasets, then switch the manifest\n\s+id: publish\n\s+if: inputs\.validate_only != true && inputs\.publish_reference_snapshot == true/,
  );
});

test("GMB OD staging requires the freshly prepared source snapshot, never a fallback", () => {
  assert.match(publishJob, /Require a fresh GMB OD sidecar before any KV write/);
  assert.match(publishJob, /SOURCE_ORIGIN: \$\{\{ steps\.restore\.outputs\.source_origin \}\}/);
  assert.match(publishJob, /\[ "\$SOURCE_ORIGIN" != "current" \]/);
});

test("Citybus caches use a 14-day due window and save resumable checkpoints on failure", () => {
  assert.match(prepareJob, /name: Restore combined source caches[\s\S]*?\.cache\/ctb-mobile/);
  assert.match(prepareJob, /ctbMobileCensusRefreshMode/);
  assert.match(prepareJob, /ctbMobileNamesRefreshMode/);
  assert.match(prepareJob, /npm run variants:names -- --all --refresh --require-complete/);
  for (const step of [
    "Save Citybus mobile progress checkpoint",
    "Save Citybus mobile names checkpoint",
    "Save fare/source checkpoint",
    "Save GTFS/source checkpoint",
    "Save remaining-source checkpoint",
    "Save stop-directory checkpoint",
  ]) {
    const block = prepareJob.split(`- name: ${step}`)[1]?.split("- name:")[0] ?? "";
    assert.match(block, /actions\/cache\/save@v6/, `${step} must save a checkpoint`);
    for (const directory of ["fares", "ctb-mobile", "ctb-http", "td", "hkbus", "http"]) {
      assert.match(
        block,
        new RegExp(`\\.cache\\/${directory}(?:\\n|$)`),
        `${step} must save the complete shared cache so the latest checkpoint is reusable`,
      );
    }
  }
  assert.match(
    prepareJob,
    /name: Save Citybus mobile progress checkpoint[\s\S]*?steps\.ctb_mobile\.outcome == 'failure'/,
  );
  assert.match(
    prepareJob,
    /name: Save Citybus mobile names checkpoint[\s\S]*?steps\.ctb_names\.outcome == 'failure'/,
  );
  assert.match(
    prepareJob,
    /name: Save fare\/source checkpoint[\s\S]*?steps\.refresh_fares\.outcome == 'failure'/,
  );
});

test("a cancelled preparation cannot trigger fallback publication", () => {
  assert.match(
    workflow,
    /publish:\n\s+name: Validate and publish KV release\n\s+needs: prepare-source\n\s+if: \$\{\{ !cancelled\(\)/,
  );
});

test("rollback is KV/archive based, has a validation-only mode, and never builds sources", () => {
  assert.match(rollback, /validate_only:/);
  assert.match(rollback, /REFERENCE_ROLLBACK_VALIDATE_ONLY: \$\{\{ inputs\.validate_only \}\}/);
  assert.match(rollback, /--validate-only/);
  assert.match(rollback, /rollback:reference-snapshot/);
  assert.doesNotMatch(
    rollbackScript,
    /child_process|build-[a-z-]+\.mts|fetchRawSource|source:snapshot/,
  );
  assert.match(rollbackScript, /handleReferenceRelease\(kv/);
  assert.match(rollbackScript, /action: "rollback"/);
  assert.match(rollbackScript, /validateOnly,/);
  assert.match(guardScript, /async function verifyKnownReleases\(/);
  assert.match(guardScript, /function selectRollbackRelease\(/);
  for (const builder of [
    "variants:ctb",
    "fares:ctb",
    "data:refresh",
    "refresh:data",
    "source:snapshot",
    "reference:snapshot",
    "publish:reference-snapshot",
  ]) {
    assert.doesNotMatch(rollback, new RegExp(`npm run ${builder.replace(":", "\\:")}(?:\\s|$)`));
  }
});

test("candidate data is fully validated and read back before the active KV pointer moves", () => {
  assert.match(publisherScript, /handleReferenceRelease\(kv, \{/);
  assert.match(publisherScript, /action: "publish"/);
  assert.match(publisherScript, /candidate: \{ manifestBytes, datasets: bytes \}/);
  const candidateGate = guardScript.indexOf("const candidateManifest = await parseManifestBytes(");
  const candidateValidation = guardScript.indexOf("const candidate = await verifyReleaseBytes(");
  const firstKvWrite = guardScript.indexOf("await Promise.all(", candidateValidation);
  assert.ok(candidateGate >= 0 && candidateGate < candidateValidation);
  assert.ok(firstKvWrite > candidateValidation);
  const archiveReadback = guardScript.indexOf(
    '() => verifyRelease(ctx.kv, candidateManifest, "candidate")',
  );
  const activeSwitch = guardScript.indexOf(
    "await put(ctx, ACTIVE_REFERENCE_MANIFEST_KEY, candidateManifest.bytes)",
  );
  assert.ok(archiveReadback > firstKvWrite && activeSwitch > archiveReadback);
  assert.match(guardScript, /await verifyActiveRevision\(ctx, revision\)/);
});

test("only the AIO guard supplies verified rollback targets and recovery", () => {
  assert.match(guardScript, /async function verifyKnownReleases\(/);
  assert.match(guardScript, /selectRollbackRelease\(known\.active, known\.previous, revision\)/);
  assert.match(guardScript, /shouldUpdatePreviousPointer\(known\.previous, rollback\)/);
  assert.match(guardScript, /recovery = await ensureRelease\(ctx, false\)/);
  assert.match(guardScript, /throw new ReferenceReleaseGuardError\(/);
  assert.doesNotMatch(publisherScript, /selectRollbackRelease|verifyKnownReferenceReleases/);
});

test("one AIO workflow gate verifies the active snapshot or restores a verified fallback", () => {
  const guardSteps = publishJob.match(/name: Verify or restore the KV data snapshot/g) ?? [];
  assert.equal(guardSteps.length, 1);
  assert.match(
    publishJob,
    /name: Verify or restore the KV data snapshot[\s\S]*?PUBLISH_OUTCOME: \$\{\{ steps\.publish\.outcome \}\}[\s\S]*?npm run reference:ensure -- --github-output --require-active[\s\S]*?npm run reference:ensure -- --github-output/,
  );
  assert.doesNotMatch(publishJob, /id: kv_verify/);
  assert.doesNotMatch(publishJob, /id: kv_fallback/);
});

test("a failed candidate leaves a verified active or previous KV data snapshot", () => {
  // The guard recovers before rethrowing; the independent workflow gate also handles a runner
  // failure. Neither turns the failed publication step into a successful one.
  const publishStep = publishJob
    .split("- name: Publish immutable datasets, then switch the manifest")[1]!
    .split("- name:")[0]!;
  assert.doesNotMatch(publishStep, /continue-on-error: true/);
  assert.match(guardScript, /request\.action === "ensure" \|\| request\.validateOnly/);
});

test("KV data-snapshot fallback does not substitute a source snapshot", () => {
  assert.doesNotMatch(workflow, /bootstrap_from_repository/);
  assert.doesNotMatch(workflow, /Create repository-bootstrap source snapshot/);
});
