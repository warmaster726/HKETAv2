import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const workflow = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");

test("production deploy waits for successful full CI on a main push", () => {
  const reviewJob = workflow.match(/  review:[\s\S]*?(?=\n  deploy:)/)?.[0];
  const deployJob = workflow.match(/  deploy:[\s\S]*$/)?.[0];
  assert.ok(reviewJob, "full review job is present");
  assert.ok(deployJob, "production deploy job is present");

  assert.match(deployJob, /^    needs: review$/m);
  assert.match(
    deployJob,
    /^    if: github\.event_name == 'push' && github\.ref == 'refs\/heads\/main' && github\.repository == 'warmaster726\/HKETAv2'$/m,
  );
  assert.match(deployJob, /cloudflare\/wrangler-action@v4/);
  assert.match(deployJob, /apiToken: \$\{\{ secrets\.CLOUDFLARE_API_TOKEN \}\}/);
  assert.match(deployJob, /accountId: \$\{\{ secrets\.CLOUDFLARE_ACCOUNT_ID \}\}/);
  assert.doesNotMatch(reviewJob, /wrangler-action|secrets\.CLOUDFLARE_/);
  assert.match(reviewJob, /wrangler deploy --dry-run/);
});

test("the deploy consumes the exact web assets produced by successful main CI", () => {
  assert.match(workflow, /uses: actions\/upload-artifact@v7/);
  assert.match(workflow, /name: worker-web-assets-\$\{\{ github\.sha \}\}/);
  assert.match(workflow, /path: apps\/web\/dist\//);
  assert.match(workflow, /uses: actions\/download-artifact@v8/);
  assert.match(workflow, /group: production-worker-deploy/);
  assert.match(workflow, /cancel-in-progress: false/);
});
