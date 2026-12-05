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
  // Agent playbooks (Teach mode)
  playbook_name_taken: "A playbook with this name already exists. Choose another name.",
  playbook_limit_reached: "This workspace already has 50 playbooks. Remove one you no longer use, then save again.",
  playbook_storage_unavailable: "Playbooks couldn't be saved right now. Nothing was lost; try again in a moment.",
  playbook_owner_required: "Only the person who taught this playbook, or a workspace owner or admin, can change or remove it.",
  invalid_playbook_name: "Give the playbook a name of up to 60 characters.",
  invalid_playbook_values: "A playbook can ask for at most 8 different values.",
  app_control_target_blocked: "This recording includes a control only a person may use, such as an approval or a key. Record the task without it.",
  app_control_too_many_steps: "A playbook can have up to 12 steps. Record a shorter task.",
  app_control_plan_invalid: "This recording couldn't be saved as a playbook. Record the task again.",
  // Billing
  billing_portal_unavailable: "The billing portal isn't available for this workspace yet. Manage billing in the web cockpit under Usage & billing.",
  // Members and roles
  owner_role_is_protected: "The owner's role can't be changed here. Ownership moves through a separate handoff.",
  cannot_change_own_role: "You can't change your own role. Ask another owner or admin.",
  member_not_found: "That person is no longer a member. Refresh the list.",
  invite_not_pending: "That invitation is no longer pending: it was accepted, cancelled or expired. Refresh the list, or invite them again in the browser.",
  invites_unavailable: "Invitations couldn't be read. Refresh members and try again.",
  invite_secret_misconfigured: "Invitation links can't be made because the server's invite signing key isn't set up.",
  governance_enrolled_privilege_increase: "Governance is active for this workspace, so role increases wait for a reviewed admission.",
  production_policy_controls_required: "A production policy must require a merged pull request, passing tests and promotion from an earlier environment.",
  branch_policy_production_policy_required: "Production needs a branch policy for this repository first. Add one in Settings → Environments → Configure (deploy rules) (production requires a merged pull request, passing tests and promotion from an earlier environment). Nothing was dispatched.",
  branch_policy_production_controls_required: "This repository's production branch policy must require a merged pull request, passing tests and promotion from an earlier environment. Update it in Settings → Environments → Configure (deploy rules). Nothing was dispatched.",
  branch_policy_no_matching_ref: "No branch policy for this environment matches that branch or tag. Deploy a matching ref, or add a policy for it in Settings → Environments → Configure (deploy rules). Nothing was dispatched.",
  deployment_freeze_active: "This environment is in a deployment freeze. The environment's row under Deployments → Deploy shows the freeze reason and when it ends (\"Frozen until …\"). Nothing was dispatched.",
  outside_change_window: "This environment is outside its change window. Deployments → Deploy shows when its change window next opens. Nothing was dispatched.",
  slug_invalid: "Slugs use lowercase letters, digits and hyphens, start with a letter or digit, and have at most 32 characters.",
  name_invalid: "Give the environment a display name.",
  workspace_name_invalid: "Use 2 to 80 characters for the workspace name.",
  workspace_name_unavailable: "The workspace name could not be saved right now. Try again in a moment.",
  workspace_admin_required: "Only workspace owners and admins can change this.",
  audit_reader_required: "Your role can't read the audit log. Owners, admins, security reviewers and read-only members can.",
  tier_invalid: "Choose one of the listed tiers.",
  repository_not_accessible: "V19's GitHub App can't read that repository. Check the owner and name, or add the repository to the V19 App installation on GitHub, then register it again.",
  repository_name_invalid: "Enter the repository as owner and name, for example acme/web.",
  remote_url_invalid: "Enter the repository's https:// address on your own Git server, for example https://code.example.com/acme/web.",
  branch_policy_lookup_failed: "Branch policies couldn't be read, so nothing was dispatched. Try again shortly.",
  branch_policy_release_tag_required: "This environment only deploys release tags. Choose Tag and enter a release tag. Nothing was dispatched.",
  branch_policy_tests_required_no_checks: "This environment requires passing tests, and GitHub has no test results for this commit. Run your CI on it first. Nothing was dispatched.",
  branch_policy_required_check_missing: "A check this policy requires hasn't reported on this commit. Run it in CI (or fix the check name in the branch policy), then deploy. Nothing was dispatched.",
  branch_policy_tests_pending: "Tests for this commit are still running. Deploy again when they finish. Nothing was dispatched.",
  branch_policy_tests_failed: "Tests failed for this commit, so it can't be deployed here. Nothing was dispatched.",
  branch_policy_pull_request_required: "This environment requires the pull request that merged this commit. Enter its number. Nothing was dispatched.",
  branch_policy_pull_request_not_merged: "That pull request isn't merged yet. Merge it, then deploy. Nothing was dispatched.",
  branch_policy_pull_request_ref_mismatch: "That pull request didn't produce the commit you're deploying. Check the PR number. Nothing was dispatched.",
  branch_policy_codeowners_approval_required: "This environment needs a code owner's approval on the pull request. Nothing was dispatched.",
  branch_policy_change_ticket_required: "This environment requires an approved change ticket linked to the release. Nothing was dispatched.",
  branch_policy_promotion_required: "This environment only accepts promotions. Under \"Promote from an earlier deployment\", pick the successful deployment of this commit. Nothing was dispatched.",
  branch_policy_promotion_execution_not_found: "The earlier deployment you picked no longer exists. Pick another one. Nothing was dispatched.",
  branch_policy_promotion_not_successful: "The earlier deployment you picked didn't succeed. Promote from a successful one. Nothing was dispatched.",
  branch_policy_promotion_wrong_environment: "The earlier deployment you picked ran in a different environment from the one this policy promotes from. Nothing was dispatched.",
  branch_policy_promotion_commit_mismatch: "The earlier deployment you picked ran a different commit. Promote the same commit. Nothing was dispatched.",
  branch_policy_unsigned_commit: "This branch policy needs a signed commit, and GitHub hasn't verified this commit's signature. Sign the commit (GPG or SSH) and add the key to the committer's GitHub account as a signing key (a repository allowed_signers file alone isn't enough), then deploy again.",
  branch_policy_commit_signature_unavailable: "GitHub couldn't confirm the commit's signature. Try again shortly.",
  governance_configuration_mutation_unavailable: "This setting couldn't be changed. Only owners and admins can change it, and changes pause while Governance is active. Sign in again if your session is old, then retry.",
  environment_not_found: "That environment no longer exists. Refresh Settings → Environments.",
  workspace_owner_required_to_lower: "Only a workspace owner can loosen this: lower an approval rule, allow more deploy times, move to an earlier ring or remove a tenant tag.",
  owner_required_to_end_long_freeze: "Only a workspace owner can end a freeze longer than 24 hours early. Short incident freezes can be ended by admins.",
  too_many_environments: "This workspace has more environments than one freeze can cover. Contact support.",
  workspace_owner_required_to_add_approvers: "An environment relies on this approver group, so only a workspace owner can add people to it.",
  approvals_unavailable: "Approval rules couldn't be reached right now. Try again shortly.",
  self_approval_forbidden: "You asked for this approval, so someone else has to decide it.",
  request_not_pending: "This approval was already decided.",
  request_expired: "This approval request expired. Ask for a new one.",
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
  approval_reason_required: "Say why you approve. It is recorded with your name.",
  tenant_archived: "This environment belongs to an archived tenant, so it takes no new deployments. Restore the tenant under Tenants in the cockpit first.",
  previous_ring_rolled_back: "An environment in the previous ring was rolled back from this version, so later rings wait. Fix it there and deploy it again first.",
  not_in_approver_group: "Only members of this environment's approver group can decide.",
  approver_rule_changed: "Who may approve changed after this was requested. Ask for approval again.",
  branch_policy_promotion_artifact_unverified: "This repository deploys through a workflow, and CI hasn't reported a build-once digest for this commit, so V19 can't prove the earlier environment ran the same build. Report a digest from CI (a check of kind build-once artifact), or deploy without choosing an earlier deployment.",
  github_not_connected: "Connect the V19 GitHub App to this workspace (Settings → Integrations → GitHub) before deploying. Nothing was dispatched.",
  github_token_unavailable: "GitHub didn't issue a token for this repository. The V19 GitHub App may have been uninstalled or lost access to it; reconnect it under Settings → Integrations → GitHub. Nothing was dispatched.",
  workflow_file_invalid: "Enter the workflow file name from .github/workflows, such as deploy.yml.",
  workflow_file_missing: "That workflow file isn't in the commit you're deploying. Add it to .github/workflows, then deploy again.",
  workflow_file_unavailable: "GitHub couldn't confirm the workflow file. Try again shortly.",
  workflow_targets_unavailable: "Workflow targets couldn't be reached right now, so nothing changed. Try again shortly.",
  artifact_signature_required: "This workspace requires signed builds, and no verified signature was reported for this build. Report the build with its Sigstore attestation, then deploy again.",
  self_approval_team_recently_changed: "Your team changed in the last 24 hours, so someone else has to decide. Try again after 24 hours without team changes, or ask another owner or admin.",
  self_approval_fresh_sign_in_required: "To approve your own request, sign out and sign in again in the V19 app first. Sign-ins older than 12 hours don't count.",
  self_approval_owner_required: "Only the workspace owner can approve their own request in a one-person workspace.",
  artifact_digest_conflict: "CI reported more than one image digest for this commit. Build once and report one digest, then deploy again.",
  artifact_digest_unavailable: "Build results couldn't be read. Try again shortly.",
  service_targets_unavailable: "Service targets couldn't be read, so nothing was deployed. Try again shortly.",
  deploy_approval_already_used: "That approval was just used by another deployment. Request a new approval.",
  artifact_digest_required: "CI hasn't reported a passing build with an image digest for this commit. Report the build-once check result with its digest, then deploy again.",
  source_ref_moved: "The branch moved while the deploy was being checked. Check readiness again.",
  branch_policy_promotion_digest_mismatch: "This image isn't the one that succeeded in the earlier environment. Promote the same build.",
  image_workflow_missing: "Add .github/workflows/v19-deploy-aws-ecs-image.yml (V19's image deploy template) to this repository, then deploy again.",
  image_workflow_modified: "The repository's v19-deploy-aws-ecs-image.yml differs from V19's template. Restore the template exactly; V19 only runs the published workflow for image deploys.",
  audit_export_unavailable: "The audit log couldn't be exported right now. Try again shortly.",
  cannot_remove_self: "You can't remove yourself. Ask another owner or admin.",
  owner_cannot_be_removed: "Owners can't be removed here. Ownership moves through a separate handoff.",
  member_changed: "That member's role changed while you were removing them. Refresh and try again.",
  members_unavailable: "Workspace members couldn't be reached. Try again shortly.",
  invalid_email: "That isn't an email address.",
  audit_unconfirmed: "The change couldn't be recorded in the audit log, so it wasn't made. Try again shortly.",
  role_not_assignable_to_owner_or_admin: "Custom roles narrow operator, security reviewer, finance viewer and read-only members. Owners and admins keep their full role.",
  role_not_found: "That custom role no longer exists. Refresh the member list.",
  roles_unavailable: "Custom roles couldn't be reached. Try again shortly.",
  audit_integrity_unavailable: "The audit log couldn't be checked right now. Try again shortly.",
  // Configuration variables
  variable_changed: "Someone changed or removed this value after you loaded it. Reload and try again.",
  variable_exists: "This environment already has its own value for that name. Edit it instead.",
  variable_limit_reached: "This workspace has reached its limit of configuration variables.",
  variables_unavailable: "Configuration couldn't be reached. Try again shortly.",
  // Deploys and readiness
  deploy_permission_required: "Your role can't start deployments in this workspace. Ask an owner, admin or operator to deploy, or ask an owner to change your role.",
  desktop_session_required: "This app's sign-in no longer allows this. Sign in again from Settings, or ask an owner or admin about your access.",
  certificates_unavailable: "Certificate expiry checks couldn't be read, so V19 can't confirm this deployment is safe. Try again shortly. Nothing was dispatched.",
  deploy_approval_required: "This deployment needs approval first. Request approval below.",
  deployment_target_not_configured: "This environment has no deploy workflow or service target yet. Choose one in Settings → Environments. Nothing was dispatched.",
  deployments_unavailable: "Deployment history couldn't be read. Try again shortly. Nothing was dispatched.",
  error_budget_exhausted: "This environment has used its error budget. Deploy a fix, or have an owner or admin record a reason to deploy anyway. Nothing was dispatched.",
  invalid_payload: "Some deploy details are missing. Choose a repository, an environment and a branch or tag.",
  invalid_repository_full_name: "Enter the repository as owner/name, for example acme/web.",
  production_bypass_forbidden: "Only workspace owners and admins can use the emergency production bypass.",
  production_bypass_only: "The emergency bypass applies only to production environments.",
  production_bypass_reason_required: "Explain the emergency (at least 20 characters) to use the production bypass.",
  // Deciding deploy approvals
  already_approved_by_you: "You already approved this request. It is waiting for the other approvers.",
  rejection_reason_required: "Say why you reject it. The requester sees your reason.",
  slo_storage_unavailable: "Reliability targets couldn't be read, so V19 can't confirm this deployment is safe. Try again shortly. Nothing was dispatched.",
  stability_reason_required: "This environment failed repeatedly. Record a reason to deploy again anyway (at least 10 characters).",
  tenants_unavailable: "Tenant settings couldn't be read. Try again shortly. Nothing was dispatched.",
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

/** Transport failures from fetch (Chromium, WebKit, Firefox) and the native HTTP client. */
const OFFLINE = /^(Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?|The network connection was lost\.?|error sending request.*|The Internet connection appears to be offline\.?)$/i;
export const OFFLINE_MESSAGE = "V19 couldn't reach its service. Check your connection and try again. Nothing was changed.";

export function humanError(code: string | null | undefined, fallback: string): string {
  if (!code) return fallback;
  if (MESSAGES[code]) return MESSAGES[code];
  if (OFFLINE.test(code.trim())) return OFFLINE_MESSAGE;
  // A bare status line ("HTTP 404") says nothing a person can act on.
  if (/^HTTP \d{3}$/.test(code.trim())) return fallback;
  // A raw snake_case code is never useful to a person; anything else is already a sentence.
  return /^[a-z][a-z0-9_.]*$/.test(code) ? fallback : code;
}

/** Generic sentence for a server refusal V19 has no specific wording for. */
export const GENERIC_ERROR = "That didn't go through. Try again; if it keeps happening, contact support at visionxixlabs.com/contact.";

/**
 * Makes any error text safe to show: known codes become their plain message,
 * unknown snake_case codes become a generic sentence, and sentences pass through.
 */
export function plainError(text: string | null | undefined, fallback: string = GENERIC_ERROR): string {
  return humanError(text, fallback);
}
