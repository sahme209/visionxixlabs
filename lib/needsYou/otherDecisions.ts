/**
 * Decisions other V19 services ask a person to make, beside deploy approvals: privileged access requests,
 * V19 change tickets, V19 Batch flow changes and deploy releases paused at a manual step. Pure: the rows come in, the
 * items this person may decide come out, using the same rules the deciding routes apply (nobody decides
 * their own request; owners and admins decide, or only the environment's approver group when it names one).
 * Shared by the desktop "Needs you" list (GET /api/desktop/decisions). Proposed standard changes are approved in the
 * cockpit (owner setup), so they stay on the cockpit bell only. No runtime imports.
 */

export type DecisionQueue = "access" | "change_ticket" | "batch" | "release_pause";

export interface DecisionItem {
  /** Stable per request, so an alert fires once. */
  id: string;
  queue: DecisionQueue;
  title: string;
  since: string;
  by?: string;
  detail?: string;
  facts: Array<{ label: string; value: string; mono?: boolean }>;
}

/** Each list is undefined when it could not be read, so nothing claims "nothing waiting" that isn't known. */
export interface OtherDecisions {
  access?: DecisionItem[];
  changeTickets?: DecisionItem[];
  batch?: DecisionItem[];
  releasePauses?: DecisionItem[];
}

export interface Decider {
  userId: string;
  isAdmin: boolean;
  /** Approver group members per environment id; an environment without a group is decided by owners and admins. */
  approverGroups: ReadonlyMap<string, readonly string[]>;
  /** Members per approver group id, for a paused release whose step names a responsible group. */
  groupMembers?: ReadonlyMap<string, readonly string[]>;
}

export interface AccessRow { id: string; userId: string; role: string; reason: string; durationMinutes: number; breakGlass: boolean; status: string; requestedAt: Date }
export interface TicketRow { id: string; number: number; title: string; environmentId: string; environmentName: string; risk: string; changeType: string; state: string; requestedBy: string; approvals: unknown; requiredApprovals: number; windowStart: Date; windowEnd: Date; createdAt: Date }
export interface BatchChangeRow { id: string; flowName: string; environmentId: string | null; reason: string; status: string; requestedByUserId: string; createdAt: Date }
export interface PauseRow { runId: string; release: string; process: string; environmentName: string; pause: string; since: Date; startedByUserId: string; allowDeployer: boolean; responsibleGroupId: string | null }

type Names = (userId: string) => string;

/** May this person approve for this environment? Approver group when the environment names one, else owners and admins. */
export function mayApproveFor(who: Decider, environmentId: string | null): boolean {
  if (environmentId && who.approverGroups.has(environmentId)) return who.approverGroups.get(environmentId)!.includes(who.userId);
  return who.isAdmin;
}

function approvedBy(approvals: unknown): string[] {
  if (!Array.isArray(approvals)) return [];
  return approvals.flatMap((a) => (a && typeof a === "object" && typeof (a as { userId?: unknown }).userId === "string" ? [(a as { userId: string }).userId] : []));
}

const ROLE_WORDS: Record<string, string> = { owner: "owner", admin: "admin", operator: "operator", developer: "developer", viewer: "viewer" };

function minutes(n: number): string {
  if (n % 60 === 0) return `${n / 60} h`;
  return n > 60 ? `${Math.floor(n / 60)} h ${n % 60} min` : `${n} min`;
}

/** Pending elevation requests an owner or admin other than the requester can approve or deny. */
export function accessToDecide(rows: readonly AccessRow[], who: Decider, name: Names): DecisionItem[] {
  if (!who.isAdmin) return [];
  return rows.filter((r) => r.status === "pending" && r.userId !== who.userId).map((r) => ({
    id: `access:${r.id}`, queue: "access",
    title: `${name(r.userId)} asks for ${ROLE_WORDS[r.role] ?? r.role} access for ${minutes(r.durationMinutes)}`,
    since: r.requestedAt.toISOString(), by: name(r.userId), detail: r.breakGlass ? "break-glass" : r.reason.slice(0, 120),
    facts: [{ label: "Role", value: ROLE_WORDS[r.role] ?? r.role }, { label: "For", value: minutes(r.durationMinutes) }, { label: "Reason", value: r.reason.slice(0, 200) }],
  }));
}

/** V19 change tickets awaiting approval that this person may still approve (not the requester, not already approved, window not over). */
export function ticketsToDecide(rows: readonly TicketRow[], who: Decider, name: Names, now: Date): DecisionItem[] {
  return rows.filter((t) => t.state === "awaiting_approval" && t.requestedBy !== who.userId && t.windowEnd > now
    && !approvedBy(t.approvals).includes(who.userId) && mayApproveFor(who, t.environmentId)).map((t) => {
    const have = approvedBy(t.approvals).length;
    return {
      id: `change_ticket:${t.id}`, queue: "change_ticket",
      title: `Approve change V19-${t.number}: ${t.title}`,
      since: t.createdAt.toISOString(), by: name(t.requestedBy), detail: `${t.risk} risk · ${t.environmentName}`,
      facts: [{ label: "Environment", value: t.environmentName }, { label: "Risk", value: t.risk }, { label: "Kind", value: t.changeType },
        { label: "Approvals", value: `${have} of ${t.requiredApprovals}` }],
    };
  });
}

/**
 * Pending V19 Batch flow changes someone else proposed that this person may approve. A solo owner's own change
 * (approvable from the desktop after a fresh sign-in) is left to the Batches page, where that rule is checked.
 */
export function batchToDecide(rows: readonly BatchChangeRow[], who: Decider, name: Names): DecisionItem[] {
  return rows.filter((c) => c.status === "pending" && c.requestedByUserId !== who.userId && mayApproveFor(who, c.environmentId)).map((c) => ({
    id: `batch:${c.id}`, queue: "batch",
    title: `Approve a change to batch flow ${c.flowName}`,
    since: c.createdAt.toISOString(), by: name(c.requestedByUserId), detail: c.reason.slice(0, 120),
    facts: [{ label: "Flow", value: c.flowName, mono: true }, { label: "Reason", value: c.reason.slice(0, 200) }],
  }));
}

/**
 * Deploy releases paused at a manual step that this person may answer: the step's responsible group when it names
 * one, else owners and admins; never the person who started the run unless the step allows it (the same rule the
 * answer applies, `mayAnswerPause`).
 */
export function pausesToDecide(rows: readonly PauseRow[], who: Decider, name: Names): DecisionItem[] {
  return rows.filter((p) => {
    if (p.startedByUserId === who.userId && !p.allowDeployer) return false;
    if (p.responsibleGroupId) return (who.groupMembers?.get(p.responsibleGroupId) ?? []).includes(who.userId);
    return who.isAdmin;
  }).map((p) => ({
    id: `release_pause:${p.runId}`, queue: "release_pause",
    title: `Release ${p.release} is paused at “${p.pause}” in ${p.environmentName}`,
    since: p.since.toISOString(), by: name(p.startedByUserId), detail: `${p.process} · continue or stop`,
    facts: [{ label: "Release", value: p.release, mono: true }, { label: "Deploy process", value: p.process, mono: true }, { label: "Environment", value: p.environmentName }, { label: "Step", value: p.pause.slice(0, 120) }],
  }));
}

/** The run a paused-release item is about, or null for any other item. */
export function pauseRunId(item: Pick<DecisionItem, "id" | "queue">): string | null {
  return item.queue === "release_pause" && item.id.startsWith("release_pause:") ? item.id.slice("release_pause:".length) : null;
}

/** Every item that was read, oldest first, so the longest wait shows first. */
export function allDecisions(d: OtherDecisions): DecisionItem[] {
  return [...(d.access ?? []), ...(d.changeTickets ?? []), ...(d.batch ?? []), ...(d.releasePauses ?? [])]
    .sort((a, b) => Date.parse(a.since) - Date.parse(b.since));
}

/** The count, or undefined when no list could be read. Partly read lists count what was read. */
export function decisionCount(d: OtherDecisions): number | undefined {
  const lists = [d.access, d.changeTickets, d.batch, d.releasePauses];
  if (lists.every((l) => l === undefined)) return undefined;
  return lists.reduce((n, l) => n + (l?.length ?? 0), 0);
}
