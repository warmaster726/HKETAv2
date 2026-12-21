## Summary

<!-- What changed and why, in a few sentences. Link the issue if there is one. -->

## Type of change

- [ ] Bug fix
- [ ] New feature / behavior change
- [ ] Data refresh or data-format change
- [ ] Documentation or contributor tooling
- [ ] CI / deployment / configuration
- [ ] Refactor / tests only

## Rule and data impact

- [ ] If this changes a product rule, I updated the owning documentation (`docs/logic-spec.md`, a
      maintained guide, or the GTFS rule set) **and** its regression test in the same change.
- [ ] If this changes data or a builder, I followed `docs/data-sources.md`, recorded the source
      date/scope, and did not present cached data as a fresh upstream fetch.
- [ ] Missing, blocked, or partial upstream data is still reported as unknown, not as zero or
      proof of withdrawal.

## Validation

<!-- CI runs the authoritative gate (format:check, review:app, Wrangler dry run) on Node 22.
     List any focused local checks you ran. Do not report skipped checks as passed. -->

- [ ] Focused local checks (describe):
- [ ] Full `npm run review:app` (if explicitly requested or CI was unavailable)

## Commit identity and security

- [ ] All commits have non-bot author and committer identities (`docs/testing.md`).
- [ ] No secrets, credentials, `.env`/`.dev.vars`, deploy keys, or personal data are included.
- [ ] Any new upstream data source or third-party asset is attributed in `NOTICE` or
      `docs/data-sources.md`.
