/* eslint-disable @typescript-eslint/no-explicit-any -- the Prisma client (or a test double) is passed in untyped at this boundary */
/**
 * Workspace IP allow list: the I/O boundary around lib/security/workspaceNetworkPolicy.ts.
 *
 * `check` runs on every cockpit, desktop and (when the owner includes them) API-key request. It reads
 * one row by primary key. A request from outside the list is recorded once per person, address and
 * surface (refreshed at most every 10 minutes); in enforce mode it is refused, and the first refusal
 * for that combination (or the first in an hour) writes an audit entry and sends the
 * `security.network_access_blocked` webhook.
 *
 * If the policy can't be read (for example before the migration is applied), access is allowed, the
 * same as the workspace session policy: an unreadable setting never locks a whole company out.
 */
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import {
  checkNetworkPolicyInput, decideNetworkAccess, readStoredNetworkPolicy, NETWORK_SURFACE_LABELS,
  type NetworkPolicy, type NetworkSurface,
} from "./workspaceNetworkPolicy";

type Db = any;
export type ServiceResult<T> = { ok: true; value: T } | { ok: false; error: string; status: number; entry?: string };
type Dispatch = (input: { organizationId: string; eventKind: "security.network_access_blocked"; data: Record<string, unknown> }) => Promise<unknown>;

const REFRESH_MS = 10 * 60_000;
const ALERT_EVERY_MS = 60 * 60_000;
export const OBSERVATION_WINDOW_DAYS = 7;

export interface NetworkObservationView { subject: string; ip: string; surface: NetworkSurface; outcome: "observed" | "blocked"; count: number; firstSeenAt: string; lastSeenAt: string }
export interface NetworkPolicyView extends NetworkPolicy { updatedAt: string | null; updatedBy: string | null }

export function createNetworkPolicyService(db: Db, deps: { dispatch: Dispatch | null; clock?: () => Date }) {
  const clock = deps.clock ?? (() => new Date());

  async function read(organizationId: string): Promise<NetworkPolicy | null> {
    const row = await db.workspaceNetworkPolicy.findUnique({ where: { organizationId }, select: { mode: true, entries: true, applyToApiKeys: true } });
    return readStoredNetworkPolicy(row);
  }

  async function record(organizationId: string, subject: string, ip: string, surface: NetworkSurface, outcome: "observed" | "blocked", now: Date) {
    const key = { organizationId_subject_ip_surface: { organizationId, subject, ip, surface } };
    const existing = await db.networkPolicyObservation.findUnique({ where: key, select: { lastSeenAt: true, outcome: true } });
    if (!existing) {
      await db.networkPolicyObservation.create({ data: { organizationId, subject, ip, surface, outcome, firstSeenAt: now, lastSeenAt: now } });
      return { alert: outcome === "blocked" };
    }
    const age = now.getTime() - new Date(existing.lastSeenAt).getTime();
    if (age < REFRESH_MS && existing.outcome === outcome) return { alert: false };
    await db.networkPolicyObservation.update({ where: key, data: { lastSeenAt: now, outcome, count: { increment: 1 } } });
    return { alert: outcome === "blocked" && (existing.outcome !== "blocked" || age >= ALERT_EVERY_MS) };
  }

  return {
    async get(organizationId: string): Promise<NetworkPolicyView> {
      const row = await db.workspaceNetworkPolicy.findUnique({ where: { organizationId } });
      const policy = readStoredNetworkPolicy(row) ?? { mode: "off" as const, entries: [], applyToApiKeys: false };
      return { ...policy, updatedAt: row?.updatedAt ? new Date(row.updatedAt).toISOString() : null, updatedBy: row?.updatedBy ?? null };
    },

    async observations(organizationId: string): Promise<NetworkObservationView[]> {
      const since = new Date(clock().getTime() - OBSERVATION_WINDOW_DAYS * 86_400_000);
      const rows = await db.networkPolicyObservation.findMany({ where: { organizationId, lastSeenAt: { gte: since } }, orderBy: { lastSeenAt: "desc" }, take: 100 });
      return rows.map((r: any) => ({ subject: r.subject, ip: r.ip, surface: r.surface, outcome: r.outcome === "blocked" ? "blocked" : "observed", count: r.count, firstSeenAt: new Date(r.firstSeenAt).toISOString(), lastSeenAt: new Date(r.lastSeenAt).toISOString() }));
    },

    /** Owners only. `currentIp` is where the owner is saving from; the lockout guard uses it. */
    async set(organizationId: string, actorUserId: string, isOwner: boolean, input: { mode?: unknown; entries?: unknown; applyToApiKeys?: unknown }, currentIp: string | null): Promise<ServiceResult<NetworkPolicyView>> {
      if (!isOwner) return { ok: false, error: "workspace_owner_required", status: 403 };
      const check = checkNetworkPolicyInput(input, currentIp);
      if (!check.ok) return { ok: false, error: check.error, status: check.error === "would_lock_you_out" || check.error === "current_ip_unknown" ? 409 : 400, ...(check.entry ? { entry: check.entry } : {}) };
      const before = await read(organizationId);
      const data = { mode: check.policy.mode, entries: check.policy.entries, applyToApiKeys: check.policy.applyToApiKeys, updatedBy: actorUserId };
      const row = await db.workspaceNetworkPolicy.upsert({ where: { organizationId }, create: { organizationId, ...data }, update: data });
      const p = check.policy;
      const summary = p.mode === "off"
        ? "Turned off the network allow list"
        : `Set the network allow list to ${p.mode} with ${p.entries.length} network${p.entries.length === 1 ? "" : "s"}${p.applyToApiKeys ? ", including API keys" : ""}`;
      await appendAuditEvent(db as AuditEventRepo, {
        organizationId, kind: "security.network_policy_updated", subjectKind: "network_policy", subjectId: organizationId, summary, actorUserId,
        detailJson: { before, after: p, savedFrom: currentIp },
      }).catch(() => false);
      return { ok: true, value: { ...p, updatedAt: new Date(row.updatedAt ?? clock()).toISOString(), updatedBy: actorUserId } };
    },

    /**
     * True when the request may go ahead. `subject` is the user id, or "api_key:<id>".
     * Never throws: a read or write failure allows the request.
     */
    async check(organizationId: string, subject: string, ip: string | null, surface: NetworkSurface): Promise<boolean> {
      let policy: NetworkPolicy | null;
      try { policy = await read(organizationId); } catch { return true; }
      const decision = decideNetworkAccess(policy, ip, surface);
      if (decision === "allow") return true;
      const now = clock();
      const outcome = decision === "block" ? "blocked" : "observed";
      const address = ip ?? "unknown";
      try {
        const { alert } = await record(organizationId, subject, address, surface, outcome, now);
        if (alert) {
          await appendAuditEvent(db as AuditEventRepo, {
            organizationId, kind: "security.network_access_blocked", subjectKind: "network_policy", subjectId: organizationId, outcome: "denied",
            summary: `Blocked ${NETWORK_SURFACE_LABELS[surface].toLowerCase()} access from ${address}, which isn't on the network allow list`,
            actorUserId: subject, detailJson: { ip: address, surface },
          }).catch(() => false);
          if (deps.dispatch) { try { await deps.dispatch({ organizationId, eventKind: "security.network_access_blocked", data: { subject, ip: address, surface } }); } catch { /* best-effort */ } }
        }
      } catch { /* best-effort: recording never changes the decision */ }
      return decision !== "block";
    },
  };
}
