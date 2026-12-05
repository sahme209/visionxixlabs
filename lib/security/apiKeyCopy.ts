/**
 * Words for creating API keys, shared by desktop Settings → API keys and the cockpit's API keys page
 * so both apps say the same thing. Pure strings: no React, no server or native imports.
 */
import { MAX_ALLOWED_CIDRS } from "./ipAllowlistLimits";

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
};

/** What to show when creating a key fails. `entry` is the first allowed-IP value the server refused. */
export function apiKeyErrorText(error: string | undefined, entry?: string): string {
  if (error === "allowed_ips_invalid") {
    return `Allowed IP ranges must be addresses or CIDR ranges such as 203.0.113.0/24, at most ${MAX_ALLOWED_CIDRS}${entry ? ` (check ${entry})` : ""}.`;
  }
  return (error && API_KEY_ERRORS[error]) ?? "The key wasn't created. Nothing changed; try again shortly.";
}
