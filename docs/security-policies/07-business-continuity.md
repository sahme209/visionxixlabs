# Business Continuity and Disaster Recovery Plan

| | |
|---|---|
| Policy ID | POL-07 |
| Owner | Founder, Vision XIX Labs LLC (security owner) |
| Status | **Draft, 2026-12-01. Not yet adopted.** Becomes effective when the owner signs the adoption record in `README.md`. |
| Review | At least once a year, and after any security incident or major change |
| Applies to | Everyone with access to V19 production systems, source code or customer data, including contractors and AI agents acting for the company |

## Targets
| Measure | Target |
|---|---|
| Recovery point objective (data that may be lost) | 24 hours or less |
| Recovery time objective (time to restore service) | 24 hours |

These are internal targets, not a customer commitment; V19 offers no uptime SLA.

## What protects us
- **Database:** Neon point-in-time restore history and scheduled snapshots. Before every production migration a fresh snapshot is confirmed.
- **Application:** stateless deployments on Vercel; any previous deployment can be promoted back.
- **Source and releases:** GitHub, with a full local clone kept by the owner; release files and signatures in a separate public release repository.
- **Secrets:** documented list of every secret and where it is stored, so each can be re-issued if a platform account is lost.

## Scenarios
| Scenario | Response |
|---|---|
| Bad deploy | Roll back to the previous deployment; fix forward through a pull request |
| Database corruption or deletion | Restore from the most recent good point in time to a branch, verify, then switch the application over |
| Hosting provider outage | Post on the status page; wait for provider recovery (no second region today) |
| Loss of the owner's access | Break-glass recovery codes stored offline; trusted second person can act on documented instructions |
| Lost signing key | Revoke, issue a new key, publish the new fingerprint on the trust page, re-sign the next release |

## Testing
- Restore the production database to a branch **twice a year**, check the data, and record the time it took in `reviews/`.
- Review this plan once a year and after any real recovery.
