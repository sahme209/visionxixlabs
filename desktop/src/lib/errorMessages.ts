/**
 * Plain messages for server error codes that otherwise reach the person as raw codes.
 * Unknown codes fall back to the caller's own message, never the code itself.
 */
const MESSAGES: Record<string, string> = {
  // Company sign-in (SSO)
  no_verified_domains: "Verify at least one email domain before turning this on.",
  identity_provider_not_active: "Activate the connection first: run a passing test sign-in, then choose Activate.",
  identity_provider_not_found: "This identity provider no longer exists. Refresh Settings → Identity.",
  identity_providers_unavailable: "Identity settings couldn't be reached. Try again shortly.",
  sso_unavailable: "Company sign-in couldn't be reached. Try again shortly.",
  workspace_owner_required: "Only a workspace owner can change this.",
  // Billing
  billing_portal_unavailable: "The billing portal isn't available for this workspace yet. Manage billing in the web cockpit under Usage & billing.",
  // Members and roles
  owner_role_is_protected: "The owner's role can't be changed here. Ownership moves through a separate handoff.",
  cannot_change_own_role: "You can't change your own role. Ask another owner or admin.",
  member_not_found: "That person is no longer a member. Refresh the list.",
  governance_enrolled_privilege_increase: "Governance is active for this workspace, so role increases wait for a reviewed admission.",
  branch_policy_unsigned_commit: "This branch policy needs a signed commit, and GitHub hasn't verified this commit's signature. Sign the commit (GPG or SSH) and add the key to GitHub, then deploy again.",
  branch_policy_commit_signature_unavailable: "GitHub couldn't confirm the commit's signature. Try again shortly.",
  change_ticket_required: "This environment needs an approved change ticket. Enter the Jira issue or ServiceNow change number, then deploy again.",
  change_ticket_invalid: "That isn't a change ticket number this environment accepts. Check the key, such as CHG0012345 or OPS-123.",
  change_ticket_not_recorded: "V19 hasn't received this ticket from your change system yet. Make sure its Jira or ServiceNow automation reports to V19, then try again.",
  change_ticket_not_approved: "This change ticket isn't approved (or was closed or cancelled). Get it approved in your change system, then deploy again.",
  change_ticket_wrong_environment: "This change ticket covers a different environment.",
  change_ticket_wrong_commit: "This change ticket covers a different commit.",
  change_ticket_outside_window: "It's outside this change ticket's implementation window.",
  change_ticket_rule_unreadable: "This environment's change-ticket rule can't be read, so nothing was deployed. Ask an owner to set it again under Governance.",
  change_tickets_unavailable: "Change tickets couldn't be read, so nothing was deployed. Try again shortly.",
  change_ticket_already_used: "This change ticket already covered a deployment here. Each deployment needs its own approved ticket.",
  change_ticket_recorded_by_deployer: "You created the API key that recorded this ticket's approval, so you can't deploy under it. Ask someone else to deploy, or have the change system's own key record it.",
  bypass_second_person_required: "An emergency bypass needs a second owner or admin to agree to this exact commit. Ask them below; their agreement lasts an hour.",
  servicenow_change_not_found: "ServiceNow has no change with that number.",
  servicenow_change_not_approved: "ServiceNow says this change isn't approved and scheduled (or it was closed or cancelled).",
  servicenow_verification_unavailable: "V19 couldn't read the change from ServiceNow, so nothing was deployed. Check the ServiceNow connection under Connections, then try again.",
  previous_ring_rolled_back: "An environment in the previous ring was rolled back from this version, so later rings wait. Fix it there and deploy it again first.",
  not_in_approver_group: "Only members of this environment's approver group can decide.",
  approver_rule_changed: "Who may approve changed after this was requested. Ask for approval again.",
  workflow_file_invalid: "Enter the workflow file name from .github/workflows, such as deploy.yml.",
  workflow_file_missing: "That workflow file isn't in the commit you're deploying. Add it to .github/workflows, then deploy again.",
  workflow_file_unavailable: "GitHub couldn't confirm the workflow file. Try again shortly.",
  workflow_targets_unavailable: "Workflow targets couldn't be read, so nothing was deployed. Try again shortly.",
  artifact_signature_required: "This workspace requires signed builds, and no verified signature was reported for this build. Report the build with its Sigstore attestation, then deploy again.",
  self_approval_team_recently_changed: "You created this key, and the team changed in the last 24 hours, so another owner or admin must decide. Try again after 24 hours without team changes, or ask another admin.",
  artifact_digest_conflict: "CI reported more than one image digest for this commit. Build once and report one digest, then deploy again.",
  artifact_digest_unavailable: "Build results couldn't be read. Try again shortly.",
  service_targets_unavailable: "Service targets couldn't be read, so nothing was deployed. Try again shortly.",
  deploy_approval_already_used: "That approval was just used by another deployment. Request a new approval.",
  artifact_digest_required: "CI hasn't reported a passing build with an image digest for this commit. Report the build-once check result with its digest, then deploy again.",
  source_ref_moved: "The branch moved while the deploy was being checked. Check readiness again.",
  branch_policy_promotion_digest_mismatch: "This image isn't the one that succeeded in the earlier environment. Promote the same build.",
  image_workflow_missing: "Add .github/workflows/v19-deploy-aws-ecs-image.yml (V19's image deploy template) to this repository, then deploy again.",
  image_workflow_modified: "The repository's v19-deploy-aws-ecs-image.yml differs from V19's template. Restore the template exactly; V19 only runs the published workflow for image deploys.",
  image_workflow_unavailable: "The deploy workflow couldn't be read from GitHub. Try again shortly.",
  repository_invalid: "Enter the repository as owner/repo.",
  role_arn_invalid: "Enter an IAM role ARN such as arn:aws:iam::123456789012:role/v19-deploy.",
  region_invalid: "Enter an AWS region such as us-east-1.",
  cluster_invalid: "Enter the ECS cluster name.",
  service_invalid: "Enter the ECS service name.",
  container_invalid: "Enter the container name from the task definition.",
  image_repository_invalid: "Enter the image repository without a tag or digest, such as 123456789012.dkr.ecr.us-east-1.amazonaws.com/checkout.",
  reason_required: "Explain why this deployment is needed (at least 10 characters).",
  approval_not_required: "This environment doesn't need approval. Deploy it directly.",
  deploy_approvals_unavailable: "Approvals couldn't be reached. Try again shortly.",
  governance_enrolled_connection_increase: "Governance is active for this workspace, so new connections wait for a reviewed admission.",
};

export function humanError(code: string | null | undefined, fallback: string): string {
  if (!code) return fallback;
  if (MESSAGES[code]) return MESSAGES[code];
  // A raw snake_case code is never useful to a person; anything else is already a sentence.
  return /^[a-z][a-z0-9_.]*$/.test(code) ? fallback : code;
}
