# Change Management Policy

| | |
|---|---|
| Policy ID | POL-03 |
| Owner | Founder, Vision XIX Labs LLC (security owner) |
| Status | **Draft, 2026-12-01. Not yet adopted.** Becomes effective when the owner signs the adoption record in `README.md`. |
| Review | At least once a year, and after any security incident or major change |
| Applies to | Everyone with access to V19 production systems, source code or customer data, including contractors and AI agents acting for the company |

## Scope
Changes to V19's source code, infrastructure configuration, database schema, dependencies and release files.

## Rules
1. **Every change goes through a pull request** to `main`. A repository ruleset blocks direct pushes, force pushes and deletion of `main`, with no bypass.
2. **Checks must pass before merge.** The ruleset requires the type check and test suite; the production build, dependency audit and platform checks must also be green before the owner merges. A failing check is fixed, not skipped or disabled.
3. **Review.** Changes are reviewed before merge. While the team is one person, review is by automated checks plus a second look by the owner on the final diff; when a second engineer joins, a human reviewer other than the author is required for changes to authentication, billing, database and release code.
4. **Database migrations** are additive by default, tested on a branch database first, and applied to production only after a recent backup snapshot is confirmed.
5. **Production deploys** are made from a merged `main` commit, by the owner or with the owner's approval, and V19's own deployments are recorded in V19. Each deploy records the commit it shipped.
6. **Desktop releases** are built in CI from a tagged commit, signed (Apple Developer ID and notarization; GPG for every file), published with an SBOM, checksums and build provenance, and released only after owner approval in the release environment.
7. **Dependencies** are updated through reviewed pull requests; critical advisories are patched within 7 days, high within 30.
8. **Emergency changes** may be deployed before full review only to stop an active incident. They are reviewed within 2 business days and recorded in the incident record.

## Rollback
Every production deploy must have a known previous good version to roll back to. Database changes that cannot be rolled back are called out in the pull request.
