/**
 * Workspace IP allow list (pure kernel, no I/O).
 *
 * An owner limits which networks people can open the workspace from: the cockpit in a browser, the
 * desktop app, and optionally API keys. Three modes:
 *   - off: no limit (the default).
 *   - monitor: nobody is blocked; V19 lists who connected from outside the list so the owner can
 *     check the list before enforcing it.
 *   - enforce: requests from outside the list get no workspace access.
 * An owner can't turn on enforce from an address that the new list would block (lockout guard).
 * Per-key API allow lists (lib/security/ipAllowlist.ts) still apply on top of this.
 */
import { ipAllowed, parseAllowedCidrs } from "./ipAllowlist";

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

export type NetworkPolicyCheck = { ok: true; policy: NetworkPolicy } | { ok: false; error: NetworkPolicyError; entry?: string };

export function isNetworkPolicyMode(v: unknown): v is NetworkPolicyMode {
  return typeof v === "string" && (NETWORK_POLICY_MODES as readonly string[]).includes(v);
}

/** Validates an owner's change. `currentIp` is the address the owner is saving from. */
export function checkNetworkPolicyInput(input: { mode?: unknown; entries?: unknown; applyToApiKeys?: unknown }, currentIp: string | null): NetworkPolicyCheck {
  if (!isNetworkPolicyMode(input.mode)) return { ok: false, error: "invalid_mode" };
  const raw = input.entries === undefined ? [] : input.entries;
  if (!Array.isArray(raw)) return { ok: false, error: "invalid_entries" };
  const entries: NetworkEntry[] = [];
  for (const item of raw) {
    const cidrIn = typeof item === "string" ? item : item && typeof item === "object" ? (item as { cidr?: unknown }).cidr : undefined;
    const labelIn = item && typeof item === "object" ? (item as { label?: unknown }).label : "";
    if (typeof cidrIn !== "string" || (labelIn !== undefined && labelIn !== null && typeof labelIn !== "string")) return { ok: false, error: "invalid_entries" };
    const parsed = parseAllowedCidrs([cidrIn]);
    if (!parsed.ok) return { ok: false, error: "invalid_entries", entry: parsed.entry ?? cidrIn.slice(0, 64) };
    const cidr = parsed.cidrs[0];
    if (!cidr) continue;
    const label = (typeof labelIn === "string" ? labelIn : "").trim().replace(/\s+/g, " ").slice(0, MAX_ENTRY_LABEL);
    if (!entries.some((e) => e.cidr === cidr)) entries.push({ cidr, label });
  }
  if (entries.length > MAX_NETWORK_ENTRIES) return { ok: false, error: "too_many_entries" };
  const policy: NetworkPolicy = { mode: input.mode, entries, applyToApiKeys: input.applyToApiKeys === true };
  if (policy.mode !== "off" && entries.length === 0) return { ok: false, error: "entries_required" };
  if (policy.mode === "enforce") {
    if (!currentIp) return { ok: false, error: "current_ip_unknown" };
    if (!networkAllows(policy, currentIp)) return { ok: false, error: "would_lock_you_out" };
  }
  return { ok: true, policy };
}

export function networkAllows(policy: Pick<NetworkPolicy, "entries">, ip: string | null): boolean {
  if (policy.entries.length === 0) return true;
  return ipAllowed(policy.entries.map((e) => e.cidr), ip);
}

export type NetworkDecision = "allow" | "observe" | "block";

/** What happens to one request. A missing policy, mode off, or API keys left out of scope always allow. */
export function decideNetworkAccess(policy: NetworkPolicy | null, ip: string | null, surface: NetworkSurface): NetworkDecision {
  if (!policy || policy.mode === "off") return "allow";
  if (surface === "api_key" && !policy.applyToApiKeys) return "allow";
  if (networkAllows(policy, ip)) return "allow";
  return policy.mode === "enforce" ? "block" : "observe";
}

/** Reads a stored row defensively; anything malformed becomes "off" with no entries. */
export function readStoredNetworkPolicy(row: { mode?: unknown; entries?: unknown; applyToApiKeys?: unknown } | null | undefined): NetworkPolicy | null {
  if (!row) return null;
  const mode = isNetworkPolicyMode(row.mode) ? row.mode : "off";
  const entries = Array.isArray(row.entries)
    ? row.entries.flatMap((e) => (e && typeof e === "object" && typeof (e as NetworkEntry).cidr === "string" ? [{ cidr: (e as NetworkEntry).cidr, label: typeof (e as NetworkEntry).label === "string" ? (e as NetworkEntry).label : "" }] : []))
    : [];
  return { mode, entries, applyToApiKeys: row.applyToApiKeys === true };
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
