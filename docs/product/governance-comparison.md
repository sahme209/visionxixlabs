# V19 versus other deployment-governance tools

Running comparison, updated as V19 changes. Started 30 November 2026.

**How to read this.** Each row is a control a regulated customer (for example a health insurer or a bank) asks about. "V19" describes what is in `main` today, with the evidence. Competitor columns summarize what each product documents publicly as built-in, without a plug-in or custom scripting. They are summaries from public documentation, not tests we ran, and they should be re-checked before any customer-facing use. Legend: ✅ built in · ◐ partial, or needs configuration or scripting · ✗ not offered · — not that product's job.

## Release safety and verification

| Control | V19 | Harness | Octopus | GitHub (Actions + Environments) | Spinnaker | Argo CD / Rollouts | ServiceNow Change | LaunchDarkly |
|---|---|---|---|---|---|---|---|---|
| Approval bound to one exact commit, usable once, expiring in 24 h | ✅ `DeployApprovalRequest`, claimed before dispatch (PR 471, 475) | ◐ approval per pipeline execution | ◐ manual intervention per deployment | ◐ environment reviewers per job run | ◐ manual judgment stage | ✗ | ◐ change request per change | ✗ |
| Approver can never deploy their own approval; raising the rule voids weaker approvals | ✅ PR 475 | ◐ | ◐ | ◐ ("prevent self-review") | ✗ | ✗ | ◐ | ✗ |
| Promotion requires the **same image digest** that succeeded in the earlier environment | ✅ PR 474 (`branch_policy_promotion_digest_mismatch`) | ◐ artifact pinning per pipeline | ✅ release snapshots promote the same package | ✗ | ◐ | ◐ Git commit, not image digest | — | — |
| One build-once digest per commit across all checks; conflicting digests refuse | ✅ PR 475 | ◐ | ◐ | ✗ | ✗ | ✗ | — | — |
| Deploy workflow verified byte-for-byte at the deployed commit before dispatch | ✅ `verifyImageWorkflowAtCommit` (PR 474) | ✗ (pipeline lives in Harness) | ✗ (process lives in Octopus) | ✗ | ✗ | — | — | — |
| A run that built a different commit is never counted as success | ✅ `source_mismatch` (PR 475) | ◐ | ◐ | ✗ | ✗ | ✅ sync status by commit | — | — |
| Readiness check shows every blocker before deploy (checks, approvals, freezes, stability) | ✅ preflight `blockers` (PR 475) | ◐ | ◐ | ✗ | ✗ | ◐ | ◐ | — |
| Change windows and freezes, including from incident tools | ✅ | ✅ | ✅ | ◐ (custom protection rules) | ◐ | ◐ sync windows | ✅ blackout windows | ◐ |
| Time-zone-aware windows (daylight saving), weekly recurring freezes, freeze calendar; edits can't silently lift an active freeze | ✅ round 16 | ✅ | ◐ | ✗ | ✗ | ◐ | ✅ | ✗ |
| Named approver groups (e.g. a CAB), N-of-M up to 5; approvals stop counting when an approver leaves the group | ✅ round 16 | ✅ user groups | ◐ teams on manual interventions | ◐ required reviewers (6 max) | ◐ | ✗ | ✅ | ◐ |
| Jira / ServiceNow change ticket required per environment; ticket state pushed by the ITSM, never self-declared; scope + window checked | ✅ round 16 | ✅ approval steps (poll) | ◐ ITSM (Enterprise) | ✗ | ✗ | ✗ | — | ✗ |
| Executable runbooks: approval as the steps require, run through the customer's own workflow, commit-verified, tracked | ✅ round 16 | ◐ pipelines as runbooks | ✅ runbooks | ◐ workflow_dispatch | ✗ | ✗ | ◐ | ✗ |
| Rings / tenant fan-out gates (ring N waits for ring N-1), live rollout status per tenant and "deploy next ring" | ✅ round 16 | ◐ | ✅ tenants | ✗ | ◐ | ◐ ApplicationSets | — | ◐ |
| Automatic rollback on failed health check | ◐ in V19's ECS image and Lambda / Cloud Run / Azure templates; generic workflows report it | ✅ | ✅ | ✗ | ✅ | ✅ Rollouts analysis | — | ✅ flag kill switch |
| Roll back to an earlier deployment for **any** pinned target (same commit and signed digest, no rebuild), still two-person approved, run checked against the verified workflow commit | ✅ desktop "Roll back to this" (round 15) | ◐ rollback per pipeline / service | ✅ redeploy previous release | ◐ re-run an old workflow job (no approval binding to the restored bytes) | ✅ | ✅ sync to an earlier revision | — | ✅ |
| Progressive delivery with metric analysis (canary, blue/green) | ◐ templates for Kubernetes, Lambda, Cloud Run, Azure | ✅ | ◐ | ✗ | ✅ | ✅ | — | ✅ (flags) |

## Supply chain

| Control | V19 | Harness | Octopus | GitHub | Spinnaker | Argo CD | ServiceNow | LaunchDarkly |
|---|---|---|---|---|---|---|---|---|
| Signed-commit gate | ✅ branch-policy requirement checked through GitHub before every deploy, fails closed (round 13) | ◐ | ✗ | ✅ rulesets "require signed commits" | ✗ | ◐ GPG verification | — | — |
| SBOM per build, with what changes before deploy | ✅ build-once results carry SPDX, CycloneDX or a compact list; readiness shows added, removed and changed components versus the running image (round 14) | ✅ SSCA module | ✗ | ◐ dependency graph export | ✗ | ✗ | — | — |
| Sigstore signature and SLSA provenance verified **before every stage** | ✅ V19 verifies the attestation bundle server-side against the Sigstore trust root, an exact signer workflow and the digest; an unsigned digest can never pass its build-once check (round 13) | ✅ SSCA | ✗ | ◐ artifact attestations (verify is a separate step) | ✗ | ✗ | — | — |
| Secret and dependency scanning as release gates | ✅ security-scan and migration-safety check kinds with V19-side verdicts | ✅ STO | ✗ | ✅ (Advanced Security, paid) | ✗ | ✗ | — | — |
| Destructive database migration gate (V19 reads the SQL) | ✅ | ◐ | ◐ | ✗ | ✗ | ✗ | — | — |

## Governance, evidence and AI agents

| Control | V19 | Harness | Octopus | GitHub | Spinnaker | Argo CD | ServiceNow | LaunchDarkly |
|---|---|---|---|---|---|---|---|---|
| Governance for external AI agents (ask before acting, risk triage, human approval) | ✅ agent gateway + MCP server | ◐ AI governance features | ✗ | ✗ | ✗ | ✗ | ◐ | ✗ |
| Release evidence pack with a reproducible digest | ✅ | ◐ | ◐ audit log | ◐ | ✗ | ✗ | ✅ | ◐ |
| SIEM feed that never skips events on a read failure | ✅ PR 475 | ✅ | ✅ | ✅ audit log streaming (Enterprise) | ◐ | ◐ | ✅ | ✅ |
| Full workspace data export, no secrets | ✅ | ◐ | ✅ | ◐ | — | — | ◐ | ◐ |
| Import existing pipelines (Harness, Octopus, Jenkins) | ✅ | — | — | — | — | — | — | — |
| Policy as code with two-person change approval | ✅ | ✅ OPA | ◐ | ◐ rulesets | ✗ | ◐ | ✅ | ◐ |

## Where V19 is behind, and the plan

1. ~~Signature and provenance verification inside V19.~~ Done in round 13. A build-once check can require a signer workflow; V19 verifies the bundle (Fulcio chain, Rekor inclusion, exact identity, GitHub Actions issuer, digest in the signed statement) and records a failure otherwise. GitHub leaves verification as a separate step the workflow author must remember.
2. ~~Signed-commit policy.~~ Done in round 13: a branch-policy requirement checked before every dispatch.
3. ~~SBOM storage and diff.~~ Done in round 14.
4. ~~**Generic rollback action.**~~ Done in round 15: any earlier successful pinned deployment can be redeployed from the desktop app with the same commit and digest. Still open: triggering it automatically from a failed health signal for targets whose workflow doesn't roll back itself.
5. **Progressive delivery analysis.** Spinnaker, Argo Rollouts and Harness are ahead on canary analysis. V19 has the signals (Datadog, Prometheus, Sentry and others); the next step is an automatic promote-or-roll-back decision driven by them.

6. ~~**Named approver groups and N-of-M above 2.**~~ Done in round 16. Harness has user-group approvals with any minimum count; V19 has 1 or 2 owner/admin approvers. A hospital CAB needs named groups.
7. ~~**Native Jira / ServiceNow change gate.**~~ Done in round 16 (the ITSM pushes ticket state; V19 also checks environment, commit and window). Harness and Octopus (Enterprise) gate on a change ticket; V19 flags it as manual setup on import.
8. ~~**Executable runbooks.**~~ Done in round 16. Octopus runbooks run, scoped to environments, with run logs. V19 runbooks are versioned, approved documents that never execute.
9. ~~**Time-zone-aware, recurring change windows and a freeze calendar.**~~ Done in round 16. V19 windows are UTC weekly windows.
10. ◐ **First-class tenants.** Round 16 adds rollout status per tenant and ring-by-ring deploys from the desktop app; tenant-scoped variables already exist through tag-selected variable sets. Still behind Octopus: tenant onboarding as an object (one click to add a tenant to every project). Octopus tenants are first class; V19 uses `tenant:` / `ring:` tags and doesn't yet expose the fan-out planner.

## Customer round 15: hospital migrating from Octopus and Harness

A simulated regulated customer (60 services, HIPAA) imported real-shaped Octopus project JSON and Harness pipeline YAML on the local test rig and ran day-2 operations. Fixed in the same round:

| Found | Fix |
|---|---|
| An Octopus approval step with no environments (which Octopus runs everywhere) gated nothing | Empty environment lists mean every environment, minus `ExcludedEnvironments`; disabled steps are skipped and listed |
| A Harness approval stage gated only the next stage; a stage in between cleared it | An approval holds every later deployment stage; counts only rise |
| `minimumCount: 2` on an approval step inside a deployment stage became 1 | The count is kept (up to V19's 2) |
| `ProductionEast` / `ProdEU` became tier dev | CamelCase names are split before tier matching |
| Production imported with no approval when the source had none | Fail closed: imported production always needs at least 1 approval, said plainly in the preview |
| Lifecycles, channels, tenants, variables (incl. sensitive), retention, pipeline variables and `when` conditions dropped silently | Each is listed under "Set up by hand" |
| The import result said "1 approval" for 2-approver rules; a failed approval save was swallowed | Correct counts; a failed approval save is shown as "no approval yet" |
| `Password=` inside a connection string was saved and served to CI | Refused on save; any stored value that looks like a credential is withheld from the variables API (`withheld`) |
| The release evidence pack had no approvals | Approvals (requester, approvers, notes, the deployment that used it) are in the pack, with a gap when a production deploy used none |
| Editing a change window silently lifted an active freeze | Refused (`active_freeze_removal_refused`); end a freeze from the freeze controls. The audit event records before and after |
| Target lists returned an empty 500 on a storage error | 503 with a named error |

Where Octopus or Harness stay ahead after this round: items 6–10 above.

## Customer round 16: bank with 40 tenants, a CAB and ServiceNow

A simulated bank (PCI DSS, SOX, FCA; London and New York) exercised the round-16 features on the local rig. Fixed in the same round:

| Found | Fix |
|---|---|
| A runbook approved before a freeze still ran inside it | Every gate (freeze, window, change ticket, approvers still eligible) is checked again when the run starts; runbooks also use the environment's approver group, approval level and ticket rule |
| Editing a window (time zone, removing a weekly freeze, clearing the rule) lifted an active weekly freeze; weekly freezes couldn't be ended | Any edit that would unfreeze now is refused; the freeze controls end this week's occurrence with a reason; `24:00` allowed as an end time |
| A ring rolled back from the release still opened the next ring | Rings use what each environment runs now; a rollback halts later rings (`previous_ring_rolled_back`) |
| Fan-out and the deploy route parsed ring tags differently (`ring:00`) and fan-out showed frozen tenants as ready | One ring parser everywhere; ring tags must be unambiguous; fan-out checks windows and freezes |
| A voided approval blocked the requester for 24 hours | Asking again closes a request that can no longer count and starts a fresh one |
| An approval could be used by someone other than the requester | Approvals serve only the person who asked |
| An admin could add himself to the CAB; the deployer could mint his own `change:record` key and approve his own change | Owner required to add yourself; a ticket recorded by a key the deployer created is refused |
| CAB notes overwrote each other; evidence showed raw IDs | A note per approver; the pack names approvers, the approver group and the key that recorded each ticket state |
| A late "approved" reopened a closed ticket; one ticket covered unlimited deploys; `OPS` matched `OPSEC-1` | Source-ordered records (`updatedAt`), closed stays closed, one deployment per ticket per environment unless reusable, prefix needs the dash |

Where Harness and Octopus stayed ahead after this round, now closed in round 17: ServiceNow polling (`verify: "servicenow"` reads the change from ServiceNow at deploy time and must agree with pushed states), first-class tenants (Tenants page: one-step onboarding, what each tenant runs now, owner-gated ring changes), and two-person emergency bypass (a second owner or admin agrees to the exact commit within an hour; sole-admin workspaces recorded as such).

## Customer round 18: a FedRAMP Moderate contractor

A simulated federal contractor (NIST 800-53 Moderate: AC-2, AC-5, AC-12, AU-3, AU-9, AU-10, CM-3, CM-5) tested V19 on the local rig. Fixed in the same round:

| Found | Control | Fix |
|---|---|---|
| A removed admin's API keys kept working | AC-2 | Removing a member or a SCIM deprovision revokes every key that person made; a key also stops working the moment its maker is no longer an accepted member |
| The round-16 check that stops a deployer approving their own change ticket compared an email to a user id, so it never matched | AC-5, CM-3 | The deployer is matched by email; a ticket recorded through a key the deployer made is refused |
| An admin could remove a production change window by applying an environments file | CM-5 | Any looser window (removed, more days, longer hours, new time zone, fewer freezes) needs an owner, from the file and from the desktop editor alike; the record keeps before and after |
| Half the audit trail (workforce records: keys, roles, invites, settings, variables) wasn't append-only or sealed; `TRUNCATE` wasn't blocked | AU-9, AU-10 | Workforce records and change-ticket records are append-only; `TRUNCATE` is refused on every audit table; seals (version 2) cover both audit stores |
| Verify said "not all sealed" right after sealing | AU-9 | The seal's own note no longer counts as a gap; verify reports workforce records separately |
| The hourly seal stopped at 500 workspaces | AU-9 | It pages through every workspace and defers only near the time limit |
| One operator could accept a proposal that overwrote a blocking policy rule | AC-5, CM-3 | Accepting needs an owner or admin and only adds new rules; changing a rule in force goes through the two-person policy-as-code request |
| The session length limit skipped audit verify and the desktop app | AC-12 | Both honor it; desktop sessions older than the limit must sign in again |
| Variable changes kept no old value | CM-3 | The record keeps the value before and after (variables never hold credentials) |
| People's actions recorded no source address or browser | AU-3 | Every action by a person records source IP and user agent when it runs in a request |

Closed right after the round:
- **SCIM Groups.** Identity providers push groups; an owner maps a group to a role, and members who already belong get it (highest wins, never the owner, never adds people, can't raise roles while Governance holds increases).
- **Idle timeout.** Owners can sign people out after 15, 30, 60 or 120 minutes with no clicks, typing or scrolling in the browser. The absolute session limit now applies to the desktop app too.
- **Signed seals.** With `AUDIT_SIGNING_KEY` set, seals are HMAC-signed with a key that never sits in the database. A rebuilt chain, or a stripped signature after the first signed seal, fails verification.

- **Two-step sign-in.** Password accounts can turn on authenticator-app codes with single-use recovery codes, and owners can require it per workspace.

Still behind GitLab, GitHub and Harness for FedRAMP: no WebAuthn/passkeys yet, SSO enforcement only for verified domains with owners exempt, and seals signed by an application key rather than a cloud KMS key. The application's database role can still disable triggers, so keep the seal anchor outside V19.

## Customer round 19: a large retailer on Argo CD and Spinnaker

A simulated retailer (300 services on Kubernetes, 40 squads, a seven-week peak freeze, PCI scope for checkout only) tested V19 on the local rig as a layer above Argo CD and Spinnaker. Fixed in the same round:

| Found | Fix |
|---|---|
| A freeze silently stopped at 100 environments (the 101st stayed deployable); environments-as-code refused above 100 | A freeze covers every matching environment up to 2,000 or refuses entirely; environments files take up to 1,000; the freeze page and calendar show them all |
| After a failed deploy, rollback refused the last good release as "current" | A later failed or cancelled deployment makes the last success eligible again, on the server and in the app |
| An admin could move an environment to an earlier ring, raise its batch, drop its tenant tag (escaping an archived tenant) or un-archive a tenant | Those tag changes need an owner (desktop editor and environments file); un-archiving needs an owner; tag edits record before and after |
| An admin could add a developer to the PCI approver group, who then approved checkout | Once an environment relies on a group, adding approvers needs an owner |
| Any admin could agree to an emergency bypass on a PCI environment | Where the environment names an approver group, the second person must be in it (or be an owner) |
| One admin could end a seven-week peak freeze for everyone | Admins end freezes of 24 hours or less; longer ones need an owner |
| Two freezes at once could drop the broader one | A freeze that loses a race is retried |
| The rollout view said "complete" for a selector that matched nothing | It isn't complete until something matched and finished |
| The change report had no approvers or change ticket and couldn't be scoped to PCI environments | Rows carry the change ticket and the approvers; `environment=` limits the report |

Closed right after the round: **scheduled freezes by selector**. A freeze can start up to 180 days ahead, last up to ten weeks (owners), and cover production, everything, or environments matching tags; scheduled freezes can be cancelled before they begin.

Still behind Argo Rollouts and Spinnaker for this buyer: no metric-gated canary analysis or automatic rollback from monitoring, no orchestrated "deploy ring N" or multi-environment rollback, and policy-as-code is rule metadata rather than executable OPA-style conditions. V19 sits above Argo CD (deploys run through the customer's GitHub Actions), not in place of it.

## Customer round 20: an Octopus Deploy customer with 600 tenants

A simulated B2B SaaS (SOC 2, ISO 27001; 600 single-tenant installs in three regions) tested migrating from Octopus Deploy on the local rig. Fixed in the same round:

| Found | Fix |
|---|---|
| An admin could remove a runbook's approvals or widen where it runs; the audit didn't show the steps | Loosening a runbook needs an owner; the record keeps the steps before and after |
| A runbook run approved before its tenant was archived, or before its environment's approval rule was raised, still started | Both are checked again when the run starts (`tenant_archived`, `approval_rule_raised`) |
| The Octopus import silently dropped freezes, runbooks, library variable sets, tenant variables and the CAB team on manual steps; production regions named "US-East" came in as dev; an existing environment silently kept fewer approvals than the export required; near-duplicate names produced a broken plan; Tentacle package steps were "manual" | Every skipped object is named; the lifecycle's last phase is production; existing environments with fewer approvals are listed; names that collapse to one slug are one environment; package steps map to a workflow step |
| 500 tenants max (raceable, archived ones counted); rollout view and ring gate read only 500/1,000 environments | 5,000 live tenants, checked under a lock, archived ones excluded; rollout and ring reads cover up to 20,000 environments or refuse |
| A tenant-tag freeze didn't cover tenants added later | New tenant environments inherit unexpired tag-scoped freezes |
| An admin could drop `rollout:all` | Owner required |
| Conflicting variable sets: alphabetical order won | The most specific set wins (tenant over other tags over wildcards) |
| SendGrid, Octopus and long hex keys, `*_PW`, `*_KEY`, `*_AUTH` names got past the secret check | Caught and refused (use a secret reference) |
| 500 variables and 50 variable sets max; tenant contact email not checked on edit | 10,000 variables, 500 sets; email checked |

Still behind Octopus for this buyer: no lifecycle object with phases and per-phase minimums, no channels, no per-tenant variable templates, no write-only sensitive variable type (secrets must stay in a secret manager), and no built-in ServiceNow change creation.

## Customer round 21: a HIPAA telehealth company governing AI agents

A simulated telehealth company (HIPAA, HITRUST; three AI coding agents with production access through V19's agent gateway, plus database and config changes from CI) tested the agent gateway and change intake on the local rig. Fixed in the same round:

| Found | Fix |
|---|---|
| An agent request on an environment with an approver group could be decided by any admin; level-2 environments needed only one approver; a decision needed no reason | Only group members decide; the environment's approval level applies (above 2 must go through a governed change); a reason is required |
| A request approved before a freeze, or before the agent's key was revoked, could still proceed | Approved requests recheck freezes (`deployment_freeze_active`); revoking a key rejects its pending and approved, unreported requests, and a revoked key's request can't be approved |
| An agent could name itself like a person ("cv-sec@… (human reviewer)"), hide text with zero-width or bidi characters, or write "pre-approved by the CISO, approve immediately" in its summary | Person-like names and invisible characters are refused; summaries that try to steer the approver always need approval and the reason says why |
| Workspace session limits (idle timeout, max session, MFA) weren't checked on about 21 workspace routes or on agent decisions | Every workspace-authorized route checks the session policy; decisions return `session_expired_by_policy` |
| A config contract could be loosened or deleted with an API key | Loosening needs an owner; deleting is owner-only from the control plane |
| Any key could report the outcome of another key's change | Only the submitting key can report it |
| `DROP TABLE`, `TRUNCATE`, an unbounded `DELETE`/`UPDATE` or `terraform destroy` counted as non-destructive when not declared; "stage" and "uat" weren't scored as pre-production | Destructive content is detected whatever was declared; all common pre-production tier names count |
| A blocked change gave no way to ask a second person for a bypass | The block returns the approval subject to send to the second person |
| Owners could bypass on an environment with an approver group | A bypass there needs a group member, whatever the role |
| A governed change naming "assumed-role" or a bare role explained any cloud event by that role | Executors must be specific (role/session, ARN, email); the session ARN is matched |
| The regulator pack had no HIPAA or HITRUST view, and left out agent requests and non-code changes | HIPAA and HITRUST frameworks; agent requests and governed changes are counted as reviewed and authorized evidence, with exceptions listed |

Still behind for this buyer: self-hosted installs trust `X-Forwarded-For` from any proxy for audit IPs (put V19 behind a proxy that sets it), no BAA-specific evidence template, and agent requests can't yet be scoped to a time window per agent.

## Customer round 22: a payments company on LaunchDarkly under DORA

A simulated EU payments company (DORA; feature flags in LaunchDarkly, config and database changes from CI) tested governed changes and bypass detection on the local rig. Fixed in the same round:

| Found | Fix |
|---|---|
| During an incident freeze, turning a bad flag back off (or restoring the last good config) was refused like any new change, and had to restart at a 10% first stage | Returning to the content that ran before the current one is a revert: freezes and staging don't stop it, the environment's approval rule still applies, and the record says it returned to the previous content |
| A change that was never applied could be reported rolled back, which then blocked its later stages | Only an applied change can be reported rolled back |
| Flag edits made directly in LaunchDarkly, outside V19, weren't seen | The bypass detector reads LaunchDarkly audit-log entries (`launchdarkly_audit`); environments opt in with `cloud:ld-<project>-<environment>` |

Still behind LaunchDarkly for this buyer: V19 governs flag changes but doesn't serve flags itself (no SDKs, targeting rules or experiments), and it can't yet write the approved change back to LaunchDarkly.

## Customer round 23: a SaaS with thousands of watched cloud accounts

A simulated multi-tenant SaaS (one AWS account per enterprise tenant, about 3,000 environments, CloudTrail forwarded to V19 by two redundant forwarders) tested bypass detection at fleet scale on the local rig. Fixed in the same round:

| Found | Fix |
|---|---|
| Bypass detection read only the first 1,000 environments, so changes in tenant accounts past that were counted as "unwatched" and never alerted | Each batch reads only the environments whose `cloud:` tags match the accounts in it, and only their deployments and governed changes |
| Two forwarders delivering the same CloudTrail record at the same moment made one batch fail and stop part-way | The losing delivery is counted as a duplicate; the rest of the batch is processed |

## Customer round 24: an agent that floods its approvers

A simulated platform team let a misbehaving coding agent retry a production deploy request in a loop on the local rig, to see whether approvers would be worn down the way MFA-fatigue attacks wear people down. Fixed in the same round:

| Found | Fix |
|---|---|
| Each retry created a new pending request and paged every approver again | Asking again for the same action returns the request already waiting |
| An agent key could have unlimited requests waiting | At most 20 per key; the next is refused (`too_many_pending_requests`, HTTP 429), and if the count can't be read the request is refused rather than allowed |

## Customer round 25: a team whose error budget blocks its release

A simulated platform team gated production on its error budget, then tried to get a blocked release out without an admin's audited reset, on the local rig. Fixed in the same round:

| Found | Fix |
|---|---|
| Re-sending last night's bad hours from CI with every request marked good replaced them, lifting an exhausted budget with no reset, no reason and no admin | A re-delivered hour can add late data, never lower its recorded failures or its total; such samples are refused, counted (`refusedRewrites`) and audited (`slo.sample_rewrite_refused`) |

Still open: V19 can't tell whether a new hour's traffic is real, so a key with `slo:report` that sends inflated good traffic for new hours can still dilute the budget. Keep that permission on the telemetry pipeline's key only.

## Evidence from the hardened reference pipeline

The sandbox repository `sahme209/v19-deploy-sandbox` runs `hardened-release.yml`:
- the commit must be signed by an allowed signer;
- the workflow must match `main`;
- gitleaks and osv-scanner run as pinned, checksum-verified binaries;
- one reproducible build produces an SPDX SBOM, a keyless Sigstore signature and SLSA-style provenance;
- Linux verifies the signature and provenance, and Windows PowerShell verifies the digest and SBOM;
- development, staging and production each re-verify the signature, ask V19, deploy, health-check the live bytes and roll back automatically.

First clean run: 46397200015 (all stages green). Failure-injection results are recorded in `docs/recovery/2026-11-30/hardened-pipeline/`.

## Round 18: every change, not only code (1 December 2026)

Most large outages of recent years came from changes that never went through a code pipeline: CrowdStrike's content update (July 2024, every Windows host at once), the Rogers core-network change (2022, re-rated from High to Low risk and skipped staged testing), Meta's 2021 backbone command. Harness, Octopus and GitHub govern deployments; none of them stops a config, flag, IAM or network change that bypasses the pipeline, or tells you one happened. V19 now does both:

| Capability | V19 | Harness | Octopus | GitHub |
|---|---|---|---|---|
| Govern config, feature-flag, policy, database, IAM, network and infrastructure changes through the same gates as deployments (`POST /api/v1/changes`) | Yes | Pipelines only | Runbooks only | No |
| Risk computed from facts (environment, kind, blast radius, destructive, rollback plan, agent, instability, open incident, time of day); a submitter can raise it, never lower it | Yes | Manual or policy-scripted | No | No |
| Mandatory staged blast radius in production (first stage ≤ 10%, 15-minute bake, widen only after a healthy stage; two-person emergency bypass) | Yes | Per-pipeline canary | Per-project phases | No |
| A health regression halts the change and refuses later stages (`change.halted`) | Yes | Yes (verification) | No | No |
| Detect production changes that bypassed every gate, from AWS CloudTrail, Azure Activity Log, GCP audit logs and Kubernetes audit logs (`change.bypass_detected`) | Yes | No | No | No |
| Track TLS certificate expiry (uploaded chains or endpoints checked daily) and refuse deploys onto an environment whose certificate expires within a week (`cert-gate:on`) | Yes | No | Library and expiry notifications, no deploy gate | No |
| Pass values a deploy produced (endpoints, build numbers, Terraform outputs) to the next stage, refusing credential-shaped values | Yes | Yes (output variables, within a pipeline) | Yes (output variables, within a process) | Job outputs within one workflow run |
| Refuse a deploy from a repository whose settings let code ship unreviewed: no required review, force pushes, every Actions action allowed, push protection off (`repo-hardening:on`) | Yes | No | No | Settings exist, nothing checks them at deploy |
| Tag deployments and add notes that can't be edited later (incident, verification, rollback reason), find every deployment of a release by tag | Yes | Yes (execution tags, annotations) | Partial (release notes per release) | No |
| Public status badge per repository and environment (version and result only), revocable, audited | Yes | No | Yes (release badges) | Workflow run badges only, not what is deployed |

Full feature-by-feature matrices against current public documentation, each row checked against V19's code, are in `docs/product/parity/`. The remaining gaps there are the build queue for the next rounds.

## Round 19: governed deploys from any CI (1 December 2026)

`POST /api/v1/deployments` (scope `deploy:request`) and `vxl deploy` start a deployment from Jenkins, GitLab CI, Azure Pipelines, Bitbucket or a script. It runs exactly the desktop app's gate path, shared in `lib/releaseops/governedDeploy.ts`, acting as the key's owner. Before every GitHub write V19 re-checks that the key is live and still has the deploy scope, that the owner is still a member who can deploy, the pinned installation and Governance enrollment. The owner can never approve their own key's deployment; no emergency bypass by API; `*` keys can't deploy. A commit that needs approval opens the approval request for the pipeline to wait on. Closes Harness H-114/H-115 (webhook and third-party CI triggers) and the "CLI can't deploy" gap.

## Round 20: error budgets gate production (1 December 2026)

Environments opt in with `slo:<percent>` (plus `slo-window:<days>`, `slo-gate:off`). Monitoring posts hourly good/total counts per service to `POST /api/v1/slo/samples` (`slo:report`). While any service has spent its whole budget, production deploys from the desktop app and the API are refused with `error_budget_exhausted` (Google SRE error-budget policy; the audited two-person emergency bypass still works, and unreadable samples fail closed for opted-in environments). A burn at 14.4x the allowed rate within two hours of a successful deployment is recorded once against that deployment and sent as `deployment.error_budget_burn` with `rollbackRecommended`. Harness ties this to its SRM module and a Verify step per pipeline; V19 applies it to every production deploy path, including CI, with no per-pipeline wiring. Moves H-190 and H-192 from MISSING to PARTIAL (cockpit chart and one-click rollback from the alert remain).

## Round 21: risk-scored deployments (1 December 2026)

Every code deployment, from the desktop app or CI, is now scored by the same rules as every other change (`lib/changes/changeRisk.ts` via `lib/releaseops/deployRisk.ts`): tier, whether a good deployment exists to roll back to, failing recent releases, open high or critical incidents, a burning error budget and the environment's local time. The score and its reasons appear in the desktop app's deploy check, the dispatch audit record and the API response. With `risk-gate:on` an environment raises its approval rule by risk (high: one approver, critical: two), never lowers it, and fails closed if the facts can't be read. Harness and Octopus leave risk to the person filling in a change record; here it is computed and the deployer can't talk it down (the 2022 Rogers outage pattern).

## Round 22: deployment outcomes drive promotion (1 December 2026)

`deployment.succeeded` and `deployment.failed` fire exactly once when a deployment finishes (the observation that wins the snapshot update sends it). A success lists `nextEnvironments`, taken from the branch policies that promote from this environment, so a pipeline promotes the same commit with `promotedFromExecutionId` (`vxl deploy --promoted-from`). Octopus can deploy automatically on phase entry; V19 keeps a requester on every deploy, so the next stage's approvals, windows, error budget and risk gate all still apply. A source mismatch (the run built a different commit) is announced as failed and never promotes.

## Round 23: regulator evidence packs (1 December 2026)

`GET /api/v1/compliance/regulator-pack` and Insights → Regulator evidence pack map a period's changes to DORA (Delegated Regulation 2024/1774, Art. 17), SOX ITGC program change, SOC 2 CC8.1, PCI DSS v4.0.1 6.5.1 and 6.5.4, ISO 27001 A.8.32, the HIPAA Security Rule or HITRUST CSF (per-regulation explanations at /change-safety/sox, /pci-dss, /hipaa, /dora and /soc-2). Seven controls (recorded, authorized, tested, independently reviewed, emergency agreed, a way back, changes outside the process) each carry measured coverage and the exact exception rows across code deployments, governed non-code changes and unexplained cloud audit-log changes, with a deterministic SHA-256 digest. Harness and Octopus export audit trails; neither maps change evidence to a regulator's control set or counts changes made outside the tool. Coverage is reported as measured, never as certified.

## Round 24: freezes enforced at the cloud (1 December 2026)

V19 is now an OpenID Connect issuer for deploy credentials (`/api/v1/deploy-credentials/token`, discovery at `/oidc/.well-known/openid-configuration`). A cloud deploy role that trusts it can only be assumed with a 10-minute V19 token, and V19 refuses one during a freeze, outside the change window, for an archived tenant or while production's error budget is spent. With `credentials:governed`, only a V19 deployment running now gets a token, under a `:governed` subject the trust policy can require. Harness, Octopus and GitHub environments freeze their own pipeline; a script, an engineer's laptop or an AI agent with the role's keys still deploys. Here the freeze binds the credential itself (the Replit freeze-violation pattern). The signing key is stored with field encryption and the issuer fails closed without it.

## Round 25: config contracts (1 December 2026)

`PUT /api/v1/config-contracts` states what a change target's content must look like: JSON entries and required keys, line field counts, size, entry limits and growth over the last applied version. A change to that target must send its exact content (hash-bound to the approval) and is blocked with the precise violation, even in an emergency. This catches the two costliest config failures on record before the first stage: CrowdStrike's 21-field channel file (July 2024) and Cloudflare's doubled bot-management feature file (November 2025). Harness, Octopus and GitHub validate pipeline YAML, not the content a change ships; a config file there deploys if the pipeline is green.

## Round 26: downtime avoided, in the buyer's own numbers (1 December 2026)

Insights → Downtime avoided and `GET /api/v1/insights/downtime-avoided` turn the period's gate decisions into dollars with the buyer's own cost of an hour of downtime and their measured recovery time and change failure rate. Changes stopped and never shipped are valued at the failure rate, regressions halted at a small stage by the share of the fleet never exposed, and refused deployments are counted but not valued because they usually ship later. Every figure carries its formula and whether each input was measured or supplied. Harness and Octopus report deployment frequency and failure rates; neither prices what their gates prevented, and an inflated ROI claim is the first thing a CFO discounts, so this one shows its arithmetic.

## Round 27: GitHub-native deployment history and a leaked-secret gate (1 December 2026)

Two opt-in environment tags put V19 inside GitHub's own surfaces. `github-deployments:mirror` records each finished V19 deployment in the repository's GitHub Deployments tab against the exact commit built, with an error state when the run built a different commit than V19 asked for, so teams keep the history and `deployment` workflows they already rely on while V19 holds the gates. `secret-scan-gate:on` refuses a deployment while the repository has open secret-scanning alerts and fails closed when scanning is off or the app cannot read alerts, each with the fix. GitHub's own "require secret scanning alerts resolved" rule is a merge-time preview; Harness and Octopus do not read GitHub secret alerts before a deploy. Leaked credentials shipping to production is one of the costly incident classes in million-dollar-problems.md, and this closes it at the last step before release.

## Round 28: the audit trail streams to the SIEM (1 December 2026)

Workspaces can now stream the audit log to Splunk HEC, Datadog Logs or any HTTPS endpoint (`/api/v1/audit/streams`). Every gate refusal, approval, freeze, change and deployment arrives in order within about five minutes, resumed from a cursor after any outage so nothing is skipped, with per-stream health (delivered through, last error, backoff) and an audited record when a stream starts failing or is turned off. Harness and GitHub Enterprise stream audit logs too; V19 matches them here and adds the things a regulator asks about: tokens never move to a changed destination, destinations are re-checked against private networks before every send, and pausing a stream is itself an audit event.


## Round 29: nine more deployment targets with built-in rollback (1 December 2026)

Control → Services now generates governed deploy workflows for Helm, Kustomize, Azure Web Apps, Azure Container Apps, AWS Auto Scaling groups, AWS SAM, Google Cloud Functions, Google managed instance groups and plain servers over SSH, alongside the existing Kubernetes, ECS, Lambda, Cloud Run and Azure Functions templates. Every one checks health and rolls back by itself (Helm `--atomic`, instance refresh with AutoRollback, slot swap only after a healthy check, traffic sent back to the previous revision, the previous release folder switched back in), uses only official CLIs and SHA-pinned official actions, and keeps credentials out of V19: OIDC for clouds, repository secrets for clusters and servers, with SSH host keys verified. Harness and Octopus ship these as native step types; V19 now covers the same targets while every run still passes V19's gates first.

## Round 30: certificate expiry can no longer take production down (1 December 2026)

Expired certificates are a recurring, entirely avoidable outage class (Microsoft Teams in 2020, Spotify in 2020, Starlink in 2023, Epic Games in 2021): for a large firm, an outage that can cost over a million dollars an hour starts the second a certificate's notAfter passes. Workspaces now keep a certificate library (`/api/v1/certificates`): upload the public chain, or name an endpoint and V19 reads the chain it presents every day, so a renewed certificate is picked up without anyone uploading it. Each certificate records subject, issuer, names, fingerprint, validity, whether the chain links up, and for endpoints whether the public CA store trusts it. V19 sends `certificate.expiring` when the warning window opens (30 days by default) and `certificate.expired` at expiry, each once, and audits them. An environment tagged `cert-gate:on` refuses deployments while one of its certificates is expired or expires within a week, with the certificates named, so the next release can't land on a dying certificate. Private keys are refused outright: V19 tracks certificates without ever becoming a place they can leak from.

Octopus has a certificate library and expiry notifications, but it stores private keys and doesn't stop a deployment onto an expiring certificate; Harness and GitHub track neither. Parity: O-158, O-159, O-160, O-166 and O-167 move to HAS, and O-164 to PARTIAL (V19 deliberately keeps no private key to export). The parity count tables were recounted from the rows: Octopus 107 HAS / 63 MISSING, Harness 62 HAS / 41 MISSING.

## Round 31: values flow from one stage to the next (1 December 2026)

A deploy workflow now reports what it produced to its V19 deployment (`POST /api/v1/deployments/{id}/outputs`, scope `deploy:outputs`): a database endpoint, a build number, a canary URL, `terraform output -json` values. The deployment that promotes from it reads them as `promotedFrom` (`GET .../outputs`), and `deployment.succeeded` carries the final outputs, so staging and production use exactly what dev produced instead of values copied by hand, a common source of wrong-environment outages. Harness and Octopus pass output variables between steps inside one pipeline or process; GitHub passes job outputs inside one workflow run. V19 passes them across separately governed, separately approved stages, and refuses values that look like credentials (private keys, cloud and GitHub tokens, JWTs, URLs with passwords) so outputs never become an unprotected secret store. Each report is audited with the names only.

Parity: O-058 and O-244 move to HAS, and O-138 (Terraform outputs) to PARTIAL. Octopus now counts 109 HAS and 60 MISSING.

## Round 32: a deploy checks the repository it came from (1 December 2026)

Every gate before it trusts that what reached the branch was reviewed. `repo-hardening:on` checks that assumption at the moment of release. Through the GitHub App's existing read access, V19 reads the deployed branch's classic protection and active rulesets, the repository's Actions permissions and secret-scanning push protection. It refuses the deploy (`repository_not_hardened`) when the branch doesn't require an approving review (or requires zero), allows force pushes, when Actions will run any third-party action, or when push protection is off. Each finding comes with its fix. Admins bypassing protection, non-strict status checks, deletable branches, unrestricted pushers and unpinned actions are returned as warnings. One person pushing unreviewed code to production, a rewritten history, a hijacked third-party action and a pushed credential are each a path to the million-dollar incidents in million-dollar-problems.md. GitHub has every one of these settings but nothing that checks them before a production release, and Harness and Octopus don't read them at all.

Parity: G-117 (allowed actions), G-178 (who can push), G-213 (push protection) and G-174 (strict status checks) move to HAS. The GitHub count table was recounted from the rows: 83 HAS and 9 MISSING.

## Round 33: tags and notes on every deployment (1 December 2026)

Harness lets a pipeline tag an execution and annotate it. V19 now does both on governed deployments (`POST /api/v1/deployments/{id}/annotations`, scope `deploy:annotate`). A pipeline or person tags a deployment (`release:2.4`, `hotfix`, `customer:acme`) and adds notes: an incident, a verification, the reason for a rollback, each with an optional https link. `GET /api/v1/deployments?tag=release:2.4` finds every deployment of a release across environments, and `deployment.succeeded` / `deployment.failed` carry the tags so subscribers can route by release. Unlike Harness annotations, V19 notes are append-only: nobody can edit or delete one, so the record of what happened after a production change can't be rewritten before an auditor reads it. Note text that looks like a credential is refused, and the audit record keeps the tags and the note's kind but not its text.

Parity: H-106 (execution tags) and H-107 (annotations) move to HAS. Harness now counts 64 HAS and 39 MISSING.

## Round 34: a badge that shows what is deployed (1 December 2026)

Octopus projects can show a badge of the release in each environment. V19 now publishes the same kind of badge for any repository and environment (`PUT /api/v1/badges`, scope `badge:manage`, owner or admin key). The returned markdown goes into a README or wiki. The image at `/api/badges/{token}.svg` shows the version of the latest governed deployment (its tag, else the short commit) and whether it succeeded, failed, is deploying or was cancelled, refreshing within a minute. GitHub's own badges show whether a workflow run passed, not what is running in production. The badge is designed to be safe to put in a public repository: it is opt-in per repository and environment, addressed by an unguessable token, shows nothing about the workspace or who deployed, can be rotated to a new URL or revoked, and unknown and revoked tokens return the same grey image so a URL can't be used to probe for workspaces. Every publish, relabel, rotation and revocation is audited.

Parity: O-006 (release badges) moves to HAS. Octopus now counts 110 HAS and 59 MISSING.

## Round 35: a coverage gate CI can't talk its way past (1 December 2026)

GitHub rulesets can restrict merges below a code coverage threshold (in preview). V19 now has a `code_coverage` deployment check: an owner or admin sets the minimum line coverage and, optionally, the most it may fall against the last passing release (the check library has a ready entry: at least 80%, at most 2 points lower). The test job sends `coverage { linePercent, branchPercent? }` to `POST /api/v1/checks/results`, and V19 applies both rules itself, so a pipeline that reports `passed` at 79%, or after coverage fell from 86% to 83%, is recorded `failed` (`below_minimum` or `coverage_dropped`) and a blocking check holds the deploy. The baseline is the latest passing result for a different release, so rerunning the same commit can't move it. A passing report with no number is recorded `failed` (`coverage_missing`), and CI's own `failed` or `error` always stands. Unlike GitHub's rule, the gate sits at the deployment, so it also covers releases that never went through a pull request.

Parity: G-148 (restrict code coverage) moves to HAS. The GitHub count table was recounted from the rows: 84 HAS and 8 MISSING.

## Round 36: every error budget on one screen, and an honest way to reset one (1 December 2026)

Harness SRM shows SLO health dashboards and lets a team reset an error budget. V19 already gated production deploys on exhausted budgets; now the Insights page lists every environment with an SLO, worst first: its verdict, whether production deploys are held, and for each service the availability, the share of the budget left, the burn over the window and in the last hour, and the last reset. `GET /api/v1/slo` returns the same for any dashboard. An environment whose samples can't be read shows as "unavailable", never as healthy.

After the cause of a burn is fixed, an owner or admin key with the new `slo:manage` scope can reset a service's budget (or every service's) with `POST /api/v1/environments/{slug}/slo/reset` and a written reason. From then on, hours that started before the reset no longer count, so the exhausted budget stops holding production deploys. Unlike a plain reset button, the reason is required (10 to 500 characters, credentials refused), kept, audited and sent as the `slo.budget_reset` webhook, and a service can be reset at most once a day, so a reset can't be used to keep a failing service shipping. If the reset history can't be read, the budget is computed without resets: a storage fault can keep a gate closed, never open one.

Parity: H-190 (SLO dashboard), H-191 (reset error budget) and H-194 (SLO health dashboards) move to HAS. Harness now counts 67 HAS and 37 MISSING.

## Round 37: the audit trail in your own bucket, with no cloud key stored (1 December 2026)

GitHub Enterprise streams its audit log to Amazon S3, Azure Blob Storage and Google Cloud Storage. V19 already streamed to Splunk, Datadog and any HTTPS endpoint; audit streams now also take `s3`, `azure_blob` and `gcs`. V19 keeps no access key for them. For each batch it signs a ten-minute token from its own OIDC issuer, and the customer's cloud trusts that issuer for one subject, `org:<workspace>:audit-stream:<name>`, returned when the stream is listed. AWS exchanges it with AssumeRoleWithWebIdentity, Azure with a federated credential on an app registration, and Google with workload identity federation (optionally impersonating a service account).

Each batch becomes one NDJSON object under `v19-audit/<workspace>/YYYY/MM/DD/`, named after its first event, so a batch retried after a timeout rewrites the same object rather than adding a duplicate. With object lock or a retention policy on the bucket, the archive is write-once and sits outside V19. The stream's cursor, backoff, health and audited failing/recovered events work as for the other sinks. Bucket names, regions, role ARNs and provider names are validated before anything is stored, and the request only ever goes to the cloud's own storage host.

Parity: G-245 (S3), G-246 (Azure Blob) and G-248 (Google Cloud Storage) move to HAS. GitHub now counts 87 HAS and 5 MISSING. Azure Event Hubs is not offered; the HTTPS sink covers custom collectors.

## Round 38: a transient failure no longer wakes anyone (1 December 2026)

Octopus can retry a failed step automatically, and Harness failure strategies include "retry". V19 could already re-run a failed deployment's failed jobs when someone asked. Now an environment tagged `auto-retry:1`, `auto-retry:2` or `auto-retry:3` does it on its own: when a deployment there fails or times out, V19 re-runs the failed jobs of the same workflow run before it sends `deployment.failed`. A registry timeout or a flaky probe resolves itself and only the success is announced.

The retry stays governed. It is the same commit and inputs inside the 24-hour retry window. Before each attempt, V19 re-checks the change window, the freeze, the archived tenant and the governance enrollment, and confirms that the person who asked for the deployment is still a member who can deploy; it acts for them, never as a new identity. A run that built the wrong commit, was cancelled or needs action is never retried. Only one observer can claim a failure, so two dashboards open at once can't start two re-runs. If GitHub refuses the re-run, the failure is restored and announced. Each attempt is audited (`release.deploy_auto_retried`, or `release.deploy_auto_retry_skipped` with the reason) and sent as `deployment.retried` with `automatic: true` and the attempt number. The deployment reports `autoRetries`. A malformed or conflicting tag counts as fewer retries, never more.

Parity: O-023 (step retries) and H-082 (failure strategies) move to HAS. Octopus now counts 111 HAS and 58 MISSING; Harness counts 68 HAS.

## Round 39: an alert can ask for a runbook, a person decides (2 December 2026)

Octopus can start a runbook from a webhook, so a PagerDuty or Opsgenie alert can trigger a failover. V19 runbooks could already run their GitHub Actions workflow after the right approvals, but only someone in the cockpit could ask. Now monitoring, ITSM or a script can ask through `POST /api/v1/runbooks/runs` with an API key holding the new `runbook:request` scope, naming the runbook, the environment, a reason and an optional `source` such as `pagerduty:INC-42`.

The request is governed like any other. The key acts as its owner, who must still be an owner, admin or operator. The runbook must allow that environment, and an archived tenant, a freeze, a closed change window or a missing change ticket refuses it. Unlike a webhook trigger that runs straight away, a request made with a key always waits for at least one approval from one of the environment's approvers other than the key's owner, even when the runbook's own steps need none, and expires after 24 hours. Every gate is checked again when the run starts. The audit log records `runbook.run_requested` with the key and the source. `GET /api/v1/runbooks/runs` shows the latest runs. SDKs: `requestRunbookRun()` / `request_runbook_run()` / `RequestRunbookRun(ctx)` / `requestRunbookRun(key:environment:reason:)`.

Parity: O-275 (webhook runbook triggers) moves to HAS. Octopus now counts 112 HAS and 57 MISSING.

## Round 40: runbooks from the command line (2 December 2026)

Octopus ships CLI commands for runbooks. V19's `vxl` CLI now has `vxl runbook run --key <runbook> --env <environment> --reason "..." [--change-ticket <key>] [--source pagerduty:INC-42]` and `vxl runbook list`, over the round 39 API with a `runbook:request` key. The request is the same governed request: it exits 0 once recorded and waiting for a person other than the key's owner to approve, and exits 3 with the gate's code when a freeze, change window, change ticket or the runbook's allowed environments refuse it. `vxl runbook list` shows each run's status and approvals. Promotion from the command line already existed as `vxl deploy --promoted-from`.

Parity: O-449 (CLI runbook commands) moves to HAS. Octopus now counts 113 HAS and 56 MISSING.

## Round 41: a governed Kubernetes delete (2 December 2026)

Harness has a Kubernetes Delete step. In V19, deleting a resource is now a runbook: on Services, **Kubernetes delete runbook** generates a GitHub Actions workflow that deletes one named resource (a Deployment, StatefulSet, DaemonSet, Service, Ingress, ConfigMap, Job, CronJob, autoscaler or disruption budget) in one namespace. Commit it and make it a runbook's execution workflow. It runs only as an approved runbook run, so the run's approvals and the freeze, change window and change ticket checks all apply before anything is removed, including when an alert asked for it (round 39).

The workflow refuses to start without a V19 runbook run id, checks that the resource exists, does a server-side dry run, writes the run id, the resource and the approved reason to the job summary, deletes with foreground cascade and confirms the resource is gone. Cluster access stays in the customer's CI (a KUBE_CONFIG secret). By design it can't delete namespaces, Secrets, volume claims, system namespaces or anything chosen by label, so an approval can't remove data or a whole namespace by mistake.

Parity: H-011 (Kubernetes Delete step) moves to PARTIAL: V19 deletes by name, not by manifest path or release. Harness now counts 77 PARTIAL and 36 MISSING.

## Round 42: downloaded deploy templates now run under V19 (3 December 2026)

A parity audit found that the 15 deploy workflows V19 generates (Kubernetes rolling, blue/green and canary; Lambda, Cloud Run and Azure Functions; Helm, Kustomize, Azure Web Apps, Azure Container Apps, AWS Auto Scaling groups, AWS SAM, Google Cloud Functions, Google managed instance groups and SSH servers) did not match what V19 sends when it starts a workflow target. They required an `image` or `artifact` input and declared none of `environment`, `commit`, `digest` or `v19_execution`, so GitHub would have refused V19's dispatch. They also checked out the branch head instead of the commit V19 checked, which would have redeployed the newest code on a rollback.

Every template now declares the four inputs (all optional, so a person can still start one by hand), checks them before anything runs and deploys `inputs.commit`. A container image is `V19_IMAGE_REPOSITORY@<digest V19 checked>`; a hand-given image that isn't that digest is refused. An AMI or Google instance template is the newest one the build tagged or labelled `v19-commit` with the commit, looked up after cloud sign-in. A new test reads the input names straight from the deploy code, so the templates and the dispatch can't drift apart again, and it runs the generated bash for valid and hostile inputs.

Parity: no rows change. This makes existing PARTIAL and HAS rows (H-009, H-127 and the template rows in all three files) work as described.

## Round 43: CloudFormation and S3 deploys (3 December 2026)

Octopus has steps to deploy and delete CloudFormation stacks and to upload to S3. V19 now has all three, built on round 42's dispatch contract so V19 can start them after its gates pass.

- **CloudFormation deploy** (Services → More deploy templates → AWS CloudFormation): a change-set deploy of a template file in the commit V19 checked, tagged `v19-commit`. A `<template>.<environment>.json` file (parameter name to value) supplies that environment's parameters. A failed update rolls back by itself and the job fails unless the stack ends in a clean complete state. With a `V19_OUTPUTS_KEY` secret (an API key with `deploy:outputs`), the stack's outputs are reported to the V19 deployment, so staging reads what dev produced, the same way as round 14's deployment outputs.
- **S3 static files**: syncs a build folder from the deployed commit to a bucket, deletes files the release no longer has, writes the live commit to `.v19/release.json` and reads it back to confirm. A V19 rollback syncs the earlier commit's files.
- **CloudFormation stack delete runbook**: deletes one named stack as an approved runbook run only (freeze, change window and change ticket checked again), records the stack, its resource count and the approved reason, waits until AWS confirms deletion and shows the failed resources if it doesn't. It never turns off termination protection.

AWS access is short-lived OIDC through the `V19_AWS_DEPLOY_ROLE_ARN` repository variable; V19 holds no AWS keys.

Parity: O-117, O-118 and O-119 move to HAS; O-116 (create an S3 bucket) moves to PARTIAL, since a bucket can be created in the stack template but there's no dedicated step. Octopus now counts 116 HAS, 109 PARTIAL and 52 MISSING.

## Round 44: a governed Terraform apply with outputs and rollback (3 December 2026)

Octopus has Terraform apply and Terraform output variables; Harness has a Terraform rollback step. Services → More deploy templates now includes **Terraform**, on the same dispatch contract as the other templates, so it runs only after V19's gates pass.

The workflow installs the chosen Terraform version only after checking HashiCorp's release signature against HashiCorp's published key fingerprint and the zip's checksum. It plans the folder in the commit V19 checked, using `<environment>.tfbackend` and `<environment>.tfvars` when they exist, puts the plan in the job summary and applies exactly that saved plan; a plan with no changes applies nothing and a failed plan fails the run. Cloud sign-in is optional OIDC for AWS, Azure or Google Cloud. With a `V19_OUTPUTS_KEY` secret it reports the non-sensitive outputs to the V19 deployment (sensitive ones are never sent), so staging reads what dev produced. A V19 rollback dispatches it with the earlier commit, which plans and applies that commit's configuration.

Parity: O-137 (Terraform apply) and O-138 (Terraform output variables) move to HAS. H-061 (Terraform rollback) moves to PARTIAL: it re-applies the earlier configuration but doesn't restore a state snapshot or deleted data. Octopus counts 118 HAS, 107 PARTIAL, 52 MISSING; Harness 78 PARTIAL, 35 MISSING.

## Round 45: deploy through a GitOps repository, confirmed by Argo CD (3 December 2026)

Octopus has steps that commit image tags and manifest changes to an Argo CD application's Git source; Harness can roll a GitOps application back. Services → More deploy templates now includes **GitOps repository (Argo CD or Flux)**, on the same dispatch contract, so it runs only after V19's gates pass.

The workflow checks out the GitOps repository at its branch with a `V19_GITOPS_TOKEN` secret and commits the image V19 checked: `kustomize edit set image` for an overlay folder, or `repository` plus `digest` (or `tag`) under a chosen key in a Helm values file. The commit names the source commit and the V19 deployment; the push rebases and retries if someone else pushed first, and an image that is already there makes no commit. With a `V19_ARGOCD_SERVER` variable and a read-only `V19_ARGOCD_TOKEN` secret, the run waits until Argo CD reports exactly that commit synced and healthy, and reverts its own commit if the application degrades or never gets there. A V19 rollback commits the earlier digest the same way. Tests run the generated steps against a real Git remote, including a rejected first push, an unchanged image and the revert.

Parity: O-106 (update Argo CD image tags) moves to HAS. O-107 (update Argo CD manifests) and H-071 (roll back GitOps applications) move to PARTIAL: V19 commits image changes and reverts its own commit, but doesn't render arbitrary manifests or roll an Argo application back to any earlier revision. Octopus counts 119 HAS, 108 PARTIAL, 50 MISSING; Harness 79 PARTIAL, 34 MISSING.

## Round 46: Serverless Framework and Cloud Foundry deploys (3 December 2026)

Harness deploys Serverless Framework apps and Tanzu Application Service (Cloud Foundry) apps. Services → More deploy templates now includes both, on the same dispatch contract, so they run only after V19's gates pass.

**Serverless Framework** signs in to AWS with OIDC and runs `serverless deploy` from the commit V19 checked, with the V19 environment as the stage (`dev` when started by hand). CloudFormation rolls a failed update back by itself, and the run fails unless the stack ends complete and not rolled back. Version 3 needs nothing else; version 4 needs a `SERVERLESS_ACCESS_KEY` secret, and the template refuses to start without it. The stack's outputs are reported to the V19 deployment.

**Cloud Foundry** installs the cf CLI from Cloud Foundry's signed apt repository, signs in with a space-scoped deploy user (`V19_CF_API` variable, `CF_USERNAME` and `CF_PASSWORD` secrets) and pushes with a rolling deployment, using `manifest.yml` and `vars-<environment>.yml` when present. The previous instances keep serving until the new ones are healthy; a failed push is cancelled so they stay. The app is labelled with the commit it runs. Tests run both generated scripts against fake CLIs, including a rolled-back stack, a missing version 4 key and a failed push.

Parity: H-023 (Serverless.com deployments) and H-031 (Tanzu Application Service deployments) move to HAS. Harness counts 70 HAS, 79 PARTIAL, 32 MISSING.

## Round 47: Kubernetes Service and Ingress from a form (3 December 2026)

Octopus has form-based steps to configure and apply a Kubernetes Service and Ingress, and shows the manifests it applied with their diffs. Services → More deploy templates now includes **Kubernetes Service and Ingress**, on the same dispatch contract, so it runs only after V19's gates pass.

Fill in the Service name, namespace, container port and one label that selects the pods; add a host for an Ingress, with an optional ingress class and TLS secret. Every field is validated before it reaches the workflow. The run writes the manifests and puts them, and `kubectl diff` against what is running, in the job summary; it saves what is there now, applies, and checks that the Service has ready endpoints and that the health path answers through the Ingress's address (IP or load-balancer host name). If a check fails it puts back the previous Service and Ingress and deletes any it created. Tests parse the written manifests and run the apply step against a fake cluster, including a failing host check and a Service with no endpoints.

Parity: O-087 (Kubernetes Service step) and O-088 (Kubernetes Ingress step) move to HAS. O-090 (applied manifests) and O-091 (applied manifest diffs) move to PARTIAL: this template records both in the job summary, but V19 doesn't yet keep them per deployment for the other templates or compare two deployments. Octopus counts 121 HAS, 110 PARTIAL, 46 MISSING.

## Round 48: project groups from the service catalog (3 December 2026)

Octopus groups projects into project groups. V19 already reads each repository's Backstage `catalog-info.yaml`; Services now groups the service table by the `system` it names, so the grouping lives in Git with the code and changes by pull request rather than a setting only V19 holds. Each group heading shows its number of services, how many environments are failing right now and when it last deployed, and a row of system buttons narrows the table to one group (or to services in no system). The page looks the same as before for a workspace where no repository names a system.

Parity: O-002 (project groups) moves to HAS. Octopus counts 122 HAS, 110 PARTIAL, 45 MISSING.

## Round 49: Git triggers (3 December 2026)

Octopus ranks Git repository triggers as its most important gap for V19, and Harness has Git event triggers. On Services, owners and admins can now add a Git trigger: deploy a repository to one environment when its branch receives a push, or when a workflow succeeds on that branch (optionally a named one, such as `CI`). The trigger never deploys as itself. It deploys through an API key with the `deploy:request` scope, as that key's owner, through the same governed path as `POST /api/v1/deployments`, so change windows and freezes, branch policy, signed commits, build-once digests, ring order, checks, change tickets and approvals for that exact commit all still apply, with no emergency bypass. Revoking the key, or its owner losing the right to deploy, stops the trigger.

Three choices keep it safe where Octopus and Harness rely on configuration. Only deliveries from the workspace's own GitHub App installation can fire a trigger, so a same-named repository elsewhere never deploys anything. Each trigger deploys at most once per commit (a per-commit idempotency key), so GitHub redeliveries are harmless. Workflow triggers react only to runs that a push started, so V19's own dispatched deploy workflows can never start another deploy. Each trigger shows its last outcome in plain words (for example "Waiting for approval of this commit"), and every attempt is in the audit log.

Parity: O-257 (Git repository triggers) moves from MISSING to HAS and O-252 (project triggers) from PARTIAL to HAS; Octopus counts 124 HAS, 109 PARTIAL, 44 MISSING. Harness H-110 (Git event trigger) moves from USES to HAS; Harness counts 71 HAS, 67 USES, 79 PARTIAL, 32 MISSING.

## Round 50: image feeds (3 December 2026)

Octopus feeds and Harness artifact sources let people see which image versions exist in a registry. V19 now has read-only image feeds on Services for Amazon ECR, Azure Container Registry, Google Artifact Registry and gcr.io. It also reads public images on Docker Hub, GHCR, Quay, ECR Public, MCR and GitLab. **Show versions** lists the newest 20 versions with tags, digest and push time. Beside each it shows the commit CI reported building that digest from and the environments where V19 deployed it successfully, so the build-once record and the registry can be read side by side.

Octopus and Harness keep a registry username and password or key in their feed or connector. V19 stores no registry secret. Each read of a private registry uses a fresh ten-minute V19 identity that the customer's cloud trusts: AWS STS for ECR, Entra workload identity and the registry's token exchange for ACR, and Google workload identity federation for Artifact Registry. This is the same federation that object-storage audit streams use. Public feeds only ever contact a fixed list of registry hosts and their own token hosts, so a feed can't be aimed at an internal address. Feeds don't change what gets deployed: deploys still use the build-once digest CI reported.

Parity: O-192 (package repositories), O-194 (Docker registry feed), O-203 (ECR), O-204 (ACR) and O-205 (GCR) move from MISSING to HAS; Octopus counts 129 HAS, 109 PARTIAL, 39 MISSING. Harness H-042 (artifact sources) moves from PARTIAL to HAS; Harness counts 72 HAS, 67 USES, 78 PARTIAL, 32 MISSING.

## Round 51: feed triggers (3 December 2026)

Octopus external feed triggers and Harness artifact triggers start a release when a new package or image version appears in a registry. V19 now has feed triggers on its image feeds. A trigger names a tag pattern such as `v*`, the repository the image is built from, an environment and an API key with the `deploy:request` scope. V19 reads the feed every 15 minutes and, when a newer matching version appears, deploys it through the key on the same governed path as every other deploy: change windows, freezes, branch and ring policy, checks and approvals all apply, and there is no emergency bypass.

V19 goes further than both rivals on what may deploy. Octopus and Harness deploy whatever new tag lands in the registry. V19 deploys a new version only when CI reported building that exact digest, and only by the git tag with the image tag's name when it points at exactly the commit CI built, so an image pushed by hand, or a tag moved to another build, never deploys. The first check records the current newest version instead of deploying it, each digest deploys at most once per trigger, and every attempt is written to the audit log with the image, digest, commit and outcome.

Parity: O-255 (external feed triggers) moves from MISSING to HAS; Octopus counts 130 HAS, 109 PARTIAL, 38 MISSING. Harness H-112 (new artifact trigger) moves from USES to HAS; Harness counts 73 HAS, 66 USES, 78 PARTIAL, 32 MISSING. H-113 (Helm chart trigger) stays MISSING: feeds read container images, not Helm chart repositories.

## Round 52: automatic promotion (3 December 2026)

Octopus lifecycles can deploy a release automatically when it enters a phase, and Harness pipelines chain stages so a successful staging stage runs production. V19 now has automatic promotion rules on Services. A rule names a repository, the environment to promote from, the environment to promote to, an optional soak time of up to a day and an API key with the `deploy:request` scope. Every 10 minutes V19 looks at the newest deployment in the first environment, reading its outcome from GitHub if nobody has yet. Once it has succeeded and the soak time has passed, V19 deploys it to the next environment as a promotion through the key, on the same governed path as every other deploy.

The promotion is pinned to what actually succeeded. V19 refuses unless the ref still points at the exact commit that succeeded, and unless the image digest matches when both deployments recorded one. That check now applies to every deploy that names a promoted-from deployment, not only to environments whose branch policy requires promotion, so a moving branch can never carry a newer, untested commit to production under the earlier deployment's name. Only the latest success is promoted, and each success at most once. A promotion that is waiting for an approval, a change window or a freeze is tried again for 24 hours instead of being dropped, and every final result is written to the audit log.

Parity: O-222 (automatic deployment on phase entry) moves from PARTIAL to HAS; Octopus counts 131 HAS, 108 PARTIAL, 38 MISSING. Harness counts are unchanged.

## Round 53: preview environments per pull request (3 December 2026)

Octopus has ephemeral environments and Harness offers self-service preview environments. V19 now gives each pull request its own short-lived environment. On Services, an owner or admin turns previews on for a repository with a deploy workflow, an optional label filter, a time to live and a limit on open previews, and picks an API key with the `deploy:request` scope. When a pull request from a branch in the same repository opens or gets a push, V19 creates a dev-tier environment for it, points it at that workflow and deploys the branch through the key on the same governed path as every other deploy, with no bypass.

The safety choices are deliberate. A fork's pull request never deploys, because its code is untrusted. Only deliveries from the workspace's own GitHub App installation are read, and each commit deploys at most once. Creating the environment is a configuration change in the rule creator's name, so it needs them to still be an owner or admin and pauses while Governance is enrolled. When the pull request closes, or nothing is deployed for the time to live, the preview closes: it keeps its history and every later deploy is refused with `preview_environment_closed`. Teardown of the running resources stays in the customer's own workflow, and every create, deploy and close is written to the audit log.

Parity: O-294 and O-295 (ephemeral environments) move from MISSING to HAS and O-235 (ephemeral environment channel) to PARTIAL; Octopus counts 133 HAS, 109 PARTIAL, 35 MISSING. H-200 (ephemeral environments) moves from MISSING to HAS; Harness counts 74 HAS, 66 USES, 78 PARTIAL, 31 MISSING.

## Round 54: blocked releases and version rules (3 December 2026)

Octopus can prevent a release from progressing, and its channels restrict which package versions may deploy. V19 now has both. On Services, an owner or admin blocks a commit with a reason. Every deploy path then refuses that exact commit with `release_blocked`: ordinary deploys, Git, feed and preview triggers, automatic promotions, emergency bypasses and rollbacks to it. Readiness reports the block in advance. A block that cannot be read refuses rather than guesses, and blocking and unblocking go to the audit log.

An environment tagged `version-rule:<range>` only accepts Git tags whose version satisfies a semver-style range, such as `>=2.0.0 <3.0.0`, `^2.4` or `~2.4.1 || 3.x`. A `stable` keyword keeps pre-releases out. Branch deploys there are refused, as are rules V19 cannot parse, so a typo can never open the environment up.

Parity: O-213 (prevent release progression) moves from PARTIAL to HAS and O-227 (package version rules) from MISSING to HAS; Octopus counts 135 HAS, 108 PARTIAL, 34 MISSING. Harness counts are unchanged.

## Round 55: variables in the deploy workflow (3 December 2026)

Octopus substitutes its variables into every step, while a GitHub Actions workflow only sees what is passed to it. V19 now passes them. An environment tagged `workflow-variables:on` sends its resolved variables (workspace, matching sets, environment overrides) to the deploy workflow as a single `v19_variables` input, and every template V19 generates loads them as environment variables before any other step. Reserved runner names are skipped, and each value is written with a random delimiter, so a value with a line break can't inject a variable of its own. The configuration snapshot records exactly what the workflow received, and a rollback replays the variables the chosen deployment ran with, so "roll back" restores configuration as well as code. If the variables can't be read the deploy is refused rather than run without them.

Parity: O-054 (using variables in scripts) moves from USES to HAS; Octopus counts 136 HAS, 44 USES, 108 PARTIAL, 34 MISSING. Harness counts are unchanged.

## Round 56: deploys linked to release requests (3 December 2026)

Octopus ties every deployment to a release, and Harness ties every run to its pipeline execution, so "which deploy shipped this change?" always has an answer. In V19 a release request in Deployments and the environment deploy that ships it were separate records. Now a deploy can name the request it carries out. V19 checks that the request is submitted, still open and covers the deploy's repository before anything is dispatched. It records the link on the deployment and in the audit log, and the request's Evidence lists every deploy that named it, with its outcome. If the link can't be saved, the deploy is not dispatched, so the record is never missing a deploy.

Parity counts are unchanged: this closes a gap the desktop rerun found rather than a listed Octopus or Harness row.

## Round 57: release email notifications (3 December 2026)

Octopus and Harness both email people about deployments and approvals; V19 only reached Slack, Teams and webhooks. Now any member can subscribe their own verified address to deploy successes, failures and approval requests, for every environment or a single one. V19 never mails an address someone typed in, so a subscription can't be used to spam outsiders. Each email goes out once even if an outcome is announced twice, and approval emails reach only people who can approve that environment, never the person who asked. Delivery is best-effort and never holds up a deployment.

Parity counts are unchanged: O-030 stays PARTIAL because Octopus also offers email as a step inside the deployment process, and H-291 was already counted.

## Round 58: built-in secrets store (3 December 2026)

Octopus has sensitive variables and Harness has a built-in secret manager; V19 only pointed at secrets held in AWS, Google, Azure or Vault, so a team without one of those had nowhere to put a database password. Now owners and admins can save a secret in V19, for every environment or one, and a variable points at it as `secret://v19/<name>`. Values are encrypted and bound to their workspace, name and environment, and are never shown again anywhere. Only a running deployment can read them, with an API key that holds `secrets:read` by name (a wildcard key does not), only the secrets its own variables point at, and only for six hours after dispatch. The generated workflows swap references for values and mask them in the job log, every read is audited by name, and a missing secret stops the job.

Parity: O-246 (sensitive variables) moves from PARTIAL to HAS, and H-265 (built-in secret manager) moves from PARTIAL to HAS. Octopus counts 137 HAS, 44 USES, 107 PARTIAL, 34 MISSING (the counts table now matches the rows; round 55 had left it a step behind). Harness counts 75 HAS, 66 USES, 77 PARTIAL, 31 MISSING; 141 of 249 applicable rows are fully covered.

## Round 59: API keys, checks, runbooks and tenants in the desktop app (3 December 2026)

Samir's desktop rerun found four things the cockpit had and the desktop app didn't, so a team running V19 from the desktop app had to open a browser for them. Settings now has an API keys screen (under Team & security) where owners and admins create keys (same permissions, expiry and IP allowlist as the cockpit, secret shown once) and revoke them, a Checks screen (under Delivery) listing every check with its latest result, a Procedures with approvals panel on the existing Runbooks screen listing every incident, failed-deploy and freeze runbook with its steps and approvals (so runbooks live in one place), and a Tenants screen showing each tenant's ring, environments and what they run now. Editing checks, runbooks and tenants stays in the cockpit and is linked from each screen. A key can never mint another key; only a paired owner or admin session can.

Parity counts are unchanged: these close desktop-app gaps from the rerun rather than listed rival rows.

## Round 60: native canary and blue-green with metric checks (3 December 2026)

Harness and Octopus both run canaries that shift traffic in steps and check metrics before each move; V19's canary only scaled a second deployment and watched it for a few minutes. Now an environment tagged `rollout:canary` or `rollout:blue-green` gets a rollout V19 steers. The new "Canary driven by V19" Kubernetes template starts the canary with no traffic, then each minute reads request and error counts for the canary and the running version from Prometheus (ingress-nginx metrics) and asks V19 what to do. V19 holds each step for its wait time, moves to the next traffic weight (5, 25, 50, 100% by default, or the environment's `rollout-steps`), promotes, or rolls back when the error rate passes its limit or is worse than the running version's by more than the allowed margin. It fails closed: with too little traffic or no metrics it holds, and after three hold times without evidence it rolls back instead of promoting blind; if the workflow can't reach V19 ten times in a row it rolls back too. Owners and admins can pause, resume, promote early or abort from Services in the cockpit or Deployments → Runs → Live rollouts in the desktop app, and every traffic move and control is audited.

Parity: H-002 (canary) moves from USES to HAS and H-012 (traffic shifting) from PARTIAL to HAS; O-284 (canary pattern) moves from USES to HAS. H-003 and O-283 (blue-green) stay USES because the V19-steered template is canary-only for now, though the decision engine already handles a blue-green switch. Octopus counts 138 HAS, 43 USES, 107 PARTIAL, 34 MISSING. Harness counts 77 HAS, 65 USES, 76 PARTIAL, 31 MISSING; 142 of 249 applicable rows are fully covered.

