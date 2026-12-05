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
import { isNetworkPolicyMode, MAX_ENTRY_LABEL, MAX_NETWORK_ENTRIES, type NetworkEntry, type NetworkPolicy, type NetworkPolicyError, type NetworkSurface } from "./workspaceNetworkPolicyText";
export * from "./workspaceNetworkPolicyText";

export type NetworkPolicyCheck =
  | { ok: true; policy: NetworkPolicy } | { ok: false; error: NetworkPolicyError; entry?: string };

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


