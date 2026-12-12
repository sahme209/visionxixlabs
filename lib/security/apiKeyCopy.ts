/**
 * Words for creating API keys, shared by desktop Settings → API keys and the cockpit's API keys page
 * so both apps say the same thing. Pure strings: no React, no server or native imports.
 */
import { MAX_ALLOWED_CIDRS } from "./ipAllowlistLimits";
import { API_KEY_POLICY_ERRORS } from "./apiKeyWorkspacePolicy";

export const ALLOWED_IPS_LABEL = "Allowed IP ranges (optional)";
export const ALLOWED_IPS_PLACEHOLDER = "203.0.113.0/24, 2001:db8::/48";
export const ALLOWED_IPS_HELP = "Leave empty to allow any address. With ranges, requests from anywhere else are refused and logged.";

const API_KEY_ERRORS: Record<string, string> = {
  owner_or_admin_required: "Only workspace owners and admins can manage API keys.",
  name_required: "Give the key a name (up to 80 characters).",
  scopes_required: "Tick at least one permission.",
  scope_not_allowed: "One of those permissions can't be given to a self-service key.",
  expiry_invalid: "Keys last between 1 and 90 days.",
  too_many_keys: "This workspace already has 20 active keys. Revoke one first.",
  governance_enrolled_credential_increase: "This workspace is enrolled in Governance, so new keys wait until it is unenrolled. Revoking keys still works.",
  service_account_not_found: "That service account no longer exists or was switched off.",
  service_accounts_unavailable: "Service accounts couldn't be read right now, so the key wasn't created.",
  ...API_KEY_POLICY_ERRORS,
};

/** What to show when creating a key fails. `entry` is the first allowed-IP value the server refused. */
export function apiKeyErrorText(error: string | undefined, entry?: string): string {
  if (error === "allowed_ips_invalid") {
    return `Allowed IP ranges must be addresses or CIDR ranges such as 203.0.113.0/24, at most ${MAX_ALLOWED_CIDRS}${entry ? ` (check ${entry})` : ""}.`;
  }
  return (error && API_KEY_ERRORS[error]) ?? "The key wasn't created. Nothing changed; try again shortly.";
}

/** The overlap choices when rotating a key, in the order both apps show them. */
export const ROTATION_OVERLAP_CHOICES: ReadonlyArray<{ hours: 0 | 24 | 168; label: string }> = [
  { hours: 24, label: "Old key keeps working for 1 day" },
  { hours: 168, label: "Old key keeps working for 7 days" },
  { hours: 0, label: "Old key stops working now" },
];

export const ROTATE_HELP = "Rotate makes a new key with the same name, permissions and IP ranges for the same length of time (shorter if the workspace's key policy asks). Put the new secret where the old one is used before the old key stops working.";

const ROTATE_ERRORS: Record<string, string> = {
  owner_or_admin_required: "Only workspace owners and admins can rotate API keys.",
  not_found: "That key no longer exists in this workspace.",
  overlap_invalid: "Choose how long the old key keeps working.",
  scopes_not_narrower: "A rotation can only keep permissions the old key already has. Nothing changed.",
  key_revoked: "That key was already revoked, so there's nothing to rotate. Create a new key instead.",
  key_expired: "That key has already expired. Create a new key instead.",
  key_already_rotated: "That key was already rotated. Use its replacement.",
  too_many_keys: "This workspace already has 20 active keys, so both keys can't overlap. Revoke one first, or rotate with the old key stopping now.",
  governance_enrolled_credential_increase: "This workspace is enrolled in Governance, so the old and new keys can't overlap. Rotate with the old key stopping now.",
  api_key_policy_unavailable: "V19 couldn't read this workspace's key policy, so nothing changed. Try again shortly.",
};

/** What to show when a rotation fails. */
export function rotateErrorText(error: string | undefined): string {
  return (error && ROTATE_ERRORS[error]) ?? "The key wasn't rotated. Nothing changed; try again shortly.";
}

/** Advice for one active key: rotate soon, nobody uses it, or replaced. Null when there is nothing to say. */
export function keyHealthText(h: { state: string; daysLeft?: number; days?: number | null; endsAt?: Date }): string | null {
  if (h.state === "expiring_soon") return `expires in ${h.daysLeft} day${h.daysLeft === 1 ? "" : "s"}: rotate it to keep things working`;
  if (h.state === "unused") return h.days === null || h.days === undefined ? "never used in 30+ days: revoke it if nothing needs it" : `unused for ${h.days} days: revoke it if nothing needs it`;
  if (h.state === "replaced" && h.endsAt) return `replaced; stops working ${h.endsAt.toLocaleString()}`;
  return null;
}
