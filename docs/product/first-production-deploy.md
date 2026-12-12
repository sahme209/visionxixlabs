# From Get set up to an approved Production deploy

Living doc (December 8, 2026). Goal: a new company workspace reaches a Production deploy that a second person approved, from Home → Get set up, with no dead ends. Found by the December 7 first-run audit (Harborline Bank persona), which needed four dead ends, three settings pages, a CI key and a hand-reported build digest.

## The path

1. **Connect GitHub.** Unchanged.
2. **Create Staging and Production** (desktop Home and the cockpit's Set up V19 page). Creates both, gives Production a one-approver rule, and calls `POST /api/desktop|control/branch-policies/recommended`, which adds the **recommended Production deploy rule** for every registered GitHub repository that has none: the repository's default branch, merged pull request, passing tests, promoted from Staging (`lib/onboarding/recommendedProductionRule.ts`). With no repository yet it adds nothing; Deploy offers it later.
3. **Deploy once** deploys main to Staging. Deploy fixes each missing piece in place (`desktop/src/components/deploy/DeployFixes.tsx`):
   - no repository registered → pick one the GitHub App can see, **Register repository** (it also gets the recommended Production rule);
   - `deployment_target_not_configured` → pick the workflow file (Deploy lists the repository's own workflows and preselects one named for deploying), **Use this workflow**;
   - `ecs_workflow_missing` / `workflow_file_missing` → the workflow the environment runs isn't in the repository at that commit; the same picker offers the repository's own workflows;
   - `branch_policy_production_policy_required` → **Apply the recommended rule** (needs a Staging to promote from, otherwise says to create one);
   - `branch_policy_promotion_artifact_unverified` / `artifact_digest_required` → three steps: add the library check *Same image in every environment* (key `web-image`) in the cockpit, **Create a reporting key** (scope `checks:report` only, 90 days, the self-service maximum, shown once), and the CI step that posts the digest; then redeploy Staging and promote it;
   - `branch_policy_promotion_required` → pick the Staging deployment under *Promote from an earlier deployment*.
4. **Add an approver.** Done once someone *other than the person looking* can approve Production: the members of Production's approver group when it names one, otherwise accepted owners and admins (`lib/onboarding/productionApprovers.ts`, the same pool `decideDeployApproval` uses). The person deploying never counts. "Invite an approver" opens the invite with the **Approver** role template (`security_reviewer`: approves, cannot deploy, change settings or manage people), not Admin; on desktop it goes through the strict browser hand-off with `template=approver` (`lib/desktop/browserNavigationIntent.ts`, `desktop/src/lib/memberCockpit.ts`). Pending owner, admin and approver invitations show as waiting. Once the approver has accepted, the step offers an owner **Let <name> approve Production** (`POST /api/control/approvers/production`, `POST /api/desktop/approvers/production`, owners only, the desktop one inside the Governance configuration wrapper). It adds them to Production's group, or, when Production has none, creates **Production approvers** from today's owners and admins plus them and points every prod-tier environment without a group at it, so nobody who could approve loses that. It takes the same per-slug locks as `/api/control/approver-groups` and is audited the same way (`approver_group.created|updated` with before/after, `environment.approvals_changed` with `approverGroupFrom/To`). Approval requests already waiting were asked under the old rule and must be asked again (`approver_rule_changed`). In a company workspace the step stays open until someone else can approve; the owner alone can still approve their own deploys under the solo self-approval rule.

## People who are invited (operators, approvers, auditors)

The four steps are for owners and admins. A person invited with the Operator, Approver or Auditor template cannot act on them, so they get their own first screen instead: on desktop Home (`desktop/src/components/home/MemberStartCard.tsx`) and as the first card on cockpit Overview (`components/cockpit/MemberStartCard.tsx`), both from `memberStart()` in `lib/onboarding/memberStart.ts` (pure) and `readMemberStart()` in `memberStart.server.ts`. `GET /api/desktop/setup` returns it as `member` (null for owners, admins and roles without a template).

It says, in order: the job they were given ("You joined as an Approver"), where they stand on Production, whether the workspace is still being set up and who finishes it, what the role can and cannot do (the same lines as the role templates on Members, which a test keeps true against the capability matrix), and one place to start (Approvals, Deploy or the audit log).

Rules:

- An approver is told plainly whether they are in Production's approver pool. When they are not, it names the owner who can add them (the owner sees **Let <name> approve Production** on their own checklist).
- An operator is never told they approve. An auditor is told nothing about Production approvals.
- Anything that could not be read is left out, never guessed: an unreadable approver pool means no Production line.
- It grants nothing. The server checks the role exactly as before.
- Hide puts it away for that workspace on that device.


   The invitee still verifies their email and still gets their own "Personal workspace". The invite link can be handed out directly when email isn't configured, so it does not prove the invitee owns the address. The personal workspace is recreated on every sign-in (`ensurePersonalWorkspaceMembership`), so removing it for invitees is not a small, safe change. Both are left as they are on purpose.

## Rules that do not change

- Production stays fail-closed in `lib/releaseops/deploymentPolicyGuard.ts`. The recommended rule is exactly the production minimum and is created through `createBranchPolicy`, so `productionRuleProblem` and the audit entry (`branch_validation.policy_created`) apply as for a hand-made rule. Existing rules are never changed or removed.
- Applying the rule is owners and admins only (`policy:manage` on desktop, owner/admin in the cockpit).

## Wording fixed

- `branch_policy_promotion_artifact_unverified` no longer suggests "deploy without choosing an earlier deployment" on Production; it says Production always needs the proof.
- The promotion picker's "no build digest" label now reads the digest the server recorded: listed deployments carry `evidence.requestedArtifactDigest` from `DeploymentExecution.artifactDigest` (`serializeDeploymentExecution`).
- The checklist says "Deploy your main branch to Staging", not "to development" (no development environment is created).

Tests: `lib/onboarding/__tests__/recommendedProductionRule.test.ts`, `firstDeploySteps.test.ts`, `setupGuide.test.ts`, `lib/desktop/__tests__/deployFixes.test.ts`, `app/control/setup/__tests__/SetupGuideClient.test.ts`, `lib/releaseops/__tests__/deploymentExecutionResponder.test.ts`. Demo step `desktop-home-setup-checklist`.

## Verified end to end (2026-12-07, local server, fresh accounts)

A new company workspace (owner and one invited admin) went from sign-up to a Production deploy using only the desktop app and the steps it shows: GitHub connected, Staging and Production created, the repository registered from Deploy (which added the recommended Production rule), the workflow set in place, a Staging deploy, the build digest reported by CI with the reporting key, Staging redeployed with the digest, approval requested, the invited admin approved, and Production deployed the same build. "Add an approver" stayed open until the admin joined. The digest the workflow rebuilds must match the one CI reported; a different one fails the Staging deploy and the build-once check, as intended.

## Time from sign-up to first deploy

The first-deploy receipt (cockpit Overview and setup guide, desktop Home) says how long the workspace took: "From sign-up to this deploy: 23 minutes." Sign-up is when the workspace's first owner joined, the same moment the founder funnel counts as created. The founder funnel (`/founder/funnel`) shows the median across every workspace that has deployed. Rules live in `lib/onboarding/timeToFirstDeploy.ts` (pure): a time that is missing, unreadable or earlier than sign-up is never shown, and workspaces that have not deployed are left out of the median, never counted as zero.
