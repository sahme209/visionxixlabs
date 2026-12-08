# From Get set up to an approved Production deploy

Living doc (December 8, 2026). Goal: a new company workspace reaches a Production deploy that a second person approved, from Home → Get set up, with no dead ends. Found by the December 7 first-run audit (Harborline Bank persona), which needed four dead ends, three settings pages, a CI key and a hand-reported build digest.

## The path

1. **Connect GitHub.** Unchanged.
2. **Create Staging and Production** (desktop Home and the cockpit's Set up V19 page). Creates both, gives Production a one-approver rule, and calls `POST /api/desktop|control/branch-policies/recommended`, which adds the **recommended Production deploy rule** for every registered GitHub repository that has none: the repository's default branch, merged pull request, passing tests, promoted from Staging (`lib/onboarding/recommendedProductionRule.ts`). With no repository yet it adds nothing; Deploy offers it later.
3. **Deploy once** deploys main to Staging. Deploy fixes each missing piece in place (`desktop/src/components/deploy/DeployFixes.tsx`):
   - no repository registered → pick one the GitHub App can see, **Register repository** (it also gets the recommended Production rule);
   - `deployment_target_not_configured` → name the workflow file, **Use this workflow**;
   - `branch_policy_production_policy_required` → **Apply the recommended rule** (needs a Staging to promote from, otherwise says to create one);
   - `branch_policy_promotion_artifact_unverified` / `artifact_digest_required` → three steps: add the library check *Same image in every environment* (key `web-image`) in the cockpit, **Create a reporting key** (scope `checks:report` only, 90 days, the self-service maximum, shown once), and the CI step that posts the digest; then redeploy Staging and promote it;
   - `branch_policy_promotion_required` → pick the Staging deployment under *Promote from an earlier deployment*.
4. **Add an approver.** In a company workspace (named at sign-up, not "Personal workspace") this step stays open, and the checklist with it, until a second owner or admin accepts. The owner alone can still approve their own deploys under the solo self-approval rule; the step's summary says so.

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
