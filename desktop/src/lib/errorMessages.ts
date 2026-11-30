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
