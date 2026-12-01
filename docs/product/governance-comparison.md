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

## Evidence from the hardened reference pipeline

The sandbox repository `sahme209/v19-deploy-sandbox` runs `hardened-release.yml`:
- the commit must be signed by an allowed signer;
- the workflow must match `main`;
- gitleaks and osv-scanner run as pinned, checksum-verified binaries;
- one reproducible build produces an SPDX SBOM, a keyless Sigstore signature and SLSA-style provenance;
- Linux verifies the signature and provenance, and Windows PowerShell verifies the digest and SBOM;
- development, staging and production each re-verify the signature, ask V19, deploy, health-check the live bytes and roll back automatically.

First clean run: 46397200015 (all stages green). Failure-injection results are recorded in `docs/recovery/2026-11-30/hardened-pipeline/`.
