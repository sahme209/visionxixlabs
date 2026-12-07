/**
 * Workspace IP allow list: types, limits and wording. Browser-safe (no node:net), so the cockpit
 * panel can import it; matching lives in ./workspaceNetworkPolicy.ts.
 */
export const NETWORK_POLICY_MODES = ["off", "monitor", "enforce"] as const;
export type NetworkPolicyMode = (typeof NETWORK_POLICY_MODES)[number];
export const MAX_NETWORK_ENTRIES = 50;
export const MAX_ENTRY_LABEL = 60;

export type NetworkSurface = "browser" | "desktop" | "api_key";
export const NETWORK_SURFACE_LABELS: Record<NetworkSurface, string> = { browser: "Cockpit", desktop: "Desktop app", api_key: "API key" };

export interface NetworkEntry { cidr: string; label: string }
export interface NetworkPolicy { mode: NetworkPolicyMode; entries: NetworkEntry[]; applyToApiKeys: boolean }

export type NetworkPolicyError =
  | "invalid_mode" | "invalid_entries" | "too_many_entries" | "entries_required" | "current_ip_unknown" | "would_lock_you_out";

export function isNetworkPolicyMode(v: unknown): v is NetworkPolicyMode {
  return typeof v === "string" && (NETWORK_POLICY_MODES as readonly string[]).includes(v);
}

export function networkPolicyErrorText(error: string | undefined, entry?: string): string {
  switch (error) {
    case "invalid_mode": return "Choose off, monitor or enforce.";
    case "invalid_entries": return entry ? `"${entry}" isn't an IP address or range. Use forms like 203.0.113.7 or 203.0.113.0/24 (IPv4 from /8, IPv6 from /16).` : "Enter IP addresses or ranges such as 203.0.113.0/24.";
    case "too_many_entries": return `Use at most ${MAX_NETWORK_ENTRIES} addresses or ranges.`;
    case "entries_required": return "Add at least one address or range first.";
    case "current_ip_unknown": return "V19 can't see the address you're connecting from, so it can't confirm you'd keep access. Try again from your company network.";
    case "would_lock_you_out": return "Your current address isn't in the list, so enforcing it would lock you out. Add your network first, or use monitor.";
    case "workspace_owner_required": return "Only workspace owners can change the network allow list.";
    default: return "The network allow list couldn't be saved. Try again shortly.";
  }
}

export function networkPolicySummary(policy: NetworkPolicy | null): string {
  if (!policy || policy.mode === "off") return "Any network can open this workspace.";
  const n = policy.entries.length, nets = n === 1 ? "1 allowed network" : `${n} allowed networks`;
  const scope = policy.applyToApiKeys ? "the cockpit, the desktop app and API keys" : "the cockpit and the desktop app";
  return policy.mode === "monitor"
    ? `Monitoring ${scope} against ${nets}. Nobody is blocked yet.`
    : `Only the ${nets} can open ${scope}.`;
}
