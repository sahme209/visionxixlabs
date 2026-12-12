/**
 * V19 Secrets: what needs someone now, and the rotation picture. Pure and browser-safe (cockpit and desktop).
 *
 * The list is the screen's first thing: one line per secret that needs a person, most urgent first, each with the
 * one next step that resolves it. The version rail shows, per secret, every kept version and which workloads still
 * run each one, so "is this rotation finished?" is answered by looking, not by reading a table.
 */
import type { SecretConsumerView, SecretView } from "./secretsViews";
import { consumerKindLabel, requestActionLabel, rotationLabel } from "./secretsPresentation";

export type AttentionKind = "leaked" | "reused" | "blocked" | "overdue" | "stale_workloads" | "awaiting_approval" | "due_soon" | "unused";
export type AttentionNext =
  | { kind: "rotate" }
  | { kind: "delete" }
  | { kind: "open"; href: string; label: string }
  | { kind: "none" };

export interface AttentionItem {
  secretId: string;
  name: string;
  scope: string;
  kind: AttentionKind;
  severity: "urgent" | "soon";
  title: string;
  detail: string;
  next: AttentionNext;
}

/** Lower comes first. */
const ORDER: Record<AttentionKind, number> = { leaked: -1, reused: 0, blocked: 1, overdue: 2, stale_workloads: 3, awaiting_approval: 4, due_soon: 5, unused: 6 };

/** Where a person redeploys or reruns a workload of this kind. */
export function consumerHref(kind: string): { href: string; label: string } {
  switch (kind) {
    case "deployment": return { href: "/control/runs", label: "Open Runs" };
    case "hosting": return { href: "/control/hosting", label: "Open Hosting" };
    case "batch": return { href: "/control/batch", label: "Open Batch flows" };
    case "runner": return { href: "/control/runners", label: "Open Runners" };
    default: return { href: "/control/runs", label: "Open Runs" };
  }
}

function plural(n: number, one: string, many: string): string { return `${n} ${n === 1 ? one : many}`; }

/**
 * One item per secret (its most urgent problem), sorted most urgent first, then by name. A secret with a change
 * already waiting isn't asked to rotate again: the waiting change is the item. Blocked requests stay visible
 * until someone acts, because a refused rotation means the old value is still live.
 */
export function attentionItems(secrets: readonly SecretView[], recentlyBlocked: ReadonlyArray<{ name: string; environmentId: string; detail: string }> = []): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const s of secrets) {
    const stale = s.consumers.filter((c) => !c.current);
    const base = { secretId: s.id, name: s.name, scope: s.scope };
    const blocked = !s.pending ? recentlyBlocked.find((b) => b.name === s.name && b.environmentId === s.environmentId) : undefined;
    const leakedRunning = s.consumers.filter((c) => s.leak != null && c.version <= s.leak.version);
    if (s.leak?.status === "live") {
      items.push(s.pending?.status === "awaiting_approval"
        ? { ...base, kind: "leaked", severity: "urgent", title: "Leaked value is still live: its replacement waits for approval", detail: `${leakDetail(s)} The new value applies by itself once someone other than the requester approves it.`, next: { kind: "open", href: "/control/governance", label: "Open approvals" } }
        : { ...base, kind: "leaked", severity: "urgent", title: "Leaked value is still live", detail: `${leakDetail(s)} Set a new value now, and revoke the old one where it was issued.`, next: { kind: "rotate" } });
    } else if (s.leak?.status === "running" && leakedRunning.length) {
      const first = leakedRunning[0]!;
      items.push({ ...base, kind: "leaked", severity: "urgent", title: `${plural(leakedRunning.length, "workload still runs", "workloads still run")} the leaked value`, detail: `${staleSummary(leakedRunning)}. They get version ${s.version} when they redeploy or run again; revoke the old value where it was issued once they have.`, next: { kind: "open", ...consumerHref(first.kind) } });
    } else if (s.reusedInNonProduction && !s.pending) {
      items.push({ ...base, kind: "reused", severity: "urgent", title: "Production shares this value with a non-production environment", detail: "Anyone who can read that environment's workloads can read production's. Set a new production value.", next: { kind: "rotate" } });
    } else if (blocked) {
      items.push({ ...base, kind: "blocked", severity: "urgent", title: "The last change was refused", detail: `${blocked.detail}. The previous value is still live.`, next: { kind: "rotate" } });
    } else if (s.rotation.status === "overdue" && !s.pending) {
      items.push({ ...base, kind: "overdue", severity: "urgent", title: rotationLabel(s.rotation), detail: s.rotateEveryDays ? `The reminder asks for a new value every ${s.rotateEveryDays} days.` : "", next: { kind: "rotate" } });
    } else if (stale.length) {
      const first = stale[0]!;
      items.push({ ...base, kind: "stale_workloads", severity: "urgent", title: `Rotation not finished: ${plural(stale.length, "workload still runs", "workloads still run")} an old version`, detail: `${staleSummary(stale)}. They get version ${s.version} when they redeploy or run again.`, next: { kind: "open", ...consumerHref(first.kind) } });
    } else if (s.pending?.status === "awaiting_approval") {
      items.push({ ...base, kind: "awaiting_approval", severity: "soon", title: `${requestActionLabel(s.pending.action, s.pending.rollbackToVersion)} waits for approval`, detail: `${s.pending.governedBy ? `Under ${s.pending.governedBy}'s rules. ` : ""}It applies by itself once someone other than the requester approves.`, next: { kind: "open", href: "/control/governance", label: "Open approvals" } });
    } else if (s.rotation.status === "due_soon") {
      items.push({ ...base, kind: "due_soon", severity: "soon", title: rotationLabel(s.rotation), detail: "", next: { kind: "rotate" } });
    } else if (s.unusedDays != null && !s.pending) {
      items.push({ ...base, kind: "unused", severity: "soon", title: `Nothing has used this in ${s.unusedDays} days`, detail: "No deployment, app, batch flow or test job has received it. A secret nobody needs can still leak: delete it, or leave it if something will need it again.", next: { kind: "delete" } });
    }
  }
  return items.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.name.localeCompare(b.name) || a.scope.localeCompare(b.scope));
}

function leakDetail(s: SecretView): string {
  const n = s.leak?.exposedWorkloads ?? 0;
  return `Marked as leaked${s.leak?.note ? `: ${s.leak.note}` : ""}. ${n ? `${plural(n, "workload has", "workloads have")} received it in the last 30 days.` : "No workload has received it in the last 30 days."}`;
}

function staleSummary(stale: readonly SecretConsumerView[]): string {
  const shown = stale.slice(0, 2).map((c) => `${consumerKindLabel(c.kind).toLowerCase()} ${c.label} on v${c.version}`);
  return stale.length > 2 ? `${shown.join(", ")} and ${stale.length - 2} more` : shown.join(" and ");
}

export interface RailStop {
  version: number;
  fingerprint: string;
  current: boolean;
  /** Retired more than the rollback window ago: only the fingerprint is kept. */
  valueKept: boolean;
  /** A person marked this version's value as leaked. */
  leaked?: boolean;
  consumers: SecretConsumerView[];
}

/**
 * The secret's versions oldest to newest, each with the workloads whose latest read got it. Only versions that
 * are current, still restorable, or still in use are shown, at most `max` (the newest kept), so the rail stays short.
 */
export function versionRail(s: SecretView, max = 5): RailStop[] {
  const byVersion = new Map<number, SecretConsumerView[]>();
  for (const c of s.consumers) byVersion.set(c.version, [...(byVersion.get(c.version) ?? []), c]);
  const known = new Map(s.versions.map((v) => [v.version, v]));
  if (!known.has(s.version)) known.set(s.version, { version: s.version, fingerprint: s.fingerprint, source: "set", changeId: null, createdAt: s.updatedAt, retiredAt: null, restorable: false, current: true });
  const stops: RailStop[] = [...known.values()]
    .filter((v) => v.version === s.version || v.restorable || byVersion.has(v.version))
    .sort((a, b) => a.version - b.version)
    .map((v) => ({ version: v.version, fingerprint: v.fingerprint, current: v.version === s.version, valueKept: v.version === s.version || v.restorable, consumers: byVersion.get(v.version) ?? [], ...(s.leak != null && v.version <= s.leak.version ? { leaked: true } : {}) }));
  // Workloads on a version that is no longer listed (older than the kept history) still belong on the rail.
  for (const [version, consumers] of byVersion) if (!known.has(version)) stops.push({ version, fingerprint: "", current: false, valueKept: false, consumers });
  stops.sort((a, b) => a.version - b.version);
  return stops.length > max ? stops.slice(stops.length - max) : stops;
}

/** Secrets ordered for the list: those with an attention item first (in its order), then the rest by name. */
export function orderSecrets(secrets: readonly SecretView[], items: readonly AttentionItem[]): SecretView[] {
  const rank = new Map(items.map((i, n) => [i.secretId, n]));
  return [...secrets].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || a.name.localeCompare(b.name) || a.scope.localeCompare(b.scope));
}

/** "Updated just now", "Updated 2 min ago": shown beside live data so nobody acts on a stale screen. */
export function freshnessLabel(loadedAt: number | null, now: number): string {
  if (loadedAt === null) return "";
  const s = Math.max(0, Math.round((now - loadedAt) / 1000));
  return s < 10 ? "Updated just now" : s < 60 ? `Updated ${s} s ago` : `Updated ${Math.floor(s / 60)} min ago`;
}

/** A refused change stays on the list this long, unless a newer request for the same secret replaced it. */
export const BLOCKED_VISIBLE_DAYS = 7;

/**
 * Secrets whose latest request was refused within the last week. Requests must be newest first (as the reader
 * returns them). The detail is plain text for the attention line.
 */
export function latestBlocked(
  requests: ReadonlyArray<{ name: string; environmentId: string; status: string; createdAt: string; blockedReason: string | null; blockedDetail: string | null }>,
  now: number,
  describe: (reason: string | null, detail: string | null) => string,
): Array<{ name: string; environmentId: string; detail: string }> {
  const seen = new Set<string>();
  const out: Array<{ name: string; environmentId: string; detail: string }> = [];
  for (const r of requests) {
    const key = `${r.name}\u0000${r.environmentId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (r.status === "blocked" && now - Date.parse(r.createdAt) <= BLOCKED_VISIBLE_DAYS * 86_400_000) out.push({ name: r.name, environmentId: r.environmentId, detail: describe(r.blockedReason, r.blockedDetail) });
  }
  return out;
}
