import "server-only";
/**
 * IO for two people to make an admin. Rules in ./adminPromotion.ts.
 * A missing table (P2021) is not a reason to skip the second person: callers get `unavailable`
 * and refuse, so a promotion never goes through unchecked.
 */
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import {
  decideRefusal, expiresAtFrom, isExpired, needsSecondPerson, stillApplies, withdrawRefusal,
  type DecideRefusal, type PromotionRequest, type PromotionStatus,
} from "./adminPromotion";

export class PromotionsUnavailable extends Error { constructor() { super("admin_promotions_unavailable"); } }

function code(e: unknown): string | undefined {
  return typeof e === "object" && e !== null ? (e as { code?: string }).code : undefined;
}

function toRequest(r: { id: string; membershipId: string; userId: string; fromRole: string; toRole: string; requestedBy: string; status: string; expiresAt: Date }): PromotionRequest {
  return { ...r, status: r.status as PromotionStatus };
}

async function audit(org: string, kind: string, subjectId: string, summary: string, actor: string, detail: Record<string, unknown>) {
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: org, kind, subjectKind: "membership", subjectId, summary, actorUserId: actor, detailJson: detail });
}

/** Accepted owners and admins other than the given user ids. */
export async function otherAdmins(org: string, exclude: string[]): Promise<number> {
  return prisma.orgMembership.count({ where: { organizationId: org, role: { in: ["owner", "admin"] }, acceptedAt: { not: null }, userId: { notIn: exclude } } });
}

export type GateResult = { kind: "direct"; sole: boolean } | { kind: "requested"; id: string } | { kind: "already_waiting" };

/**
 * Called by every path that changes a member's role before it writes. `direct` means go ahead
 * (not a promotion to admin, or nobody else could approve). Throws PromotionsUnavailable when it
 * can't tell or can't record the request.
 */
export async function gateRoleChange(input: { org: string; membershipId: string; userId: string; fromRole: string; toRole: string; requestedBy: string }): Promise<GateResult> {
  let others: number;
  try { others = await otherAdmins(input.org, [input.requestedBy, input.userId]); }
  catch { throw new PromotionsUnavailable(); }
  if (!needsSecondPerson(input.fromRole, input.toRole, others)) {
    return { kind: "direct", sole: input.toRole === "admin" && input.fromRole !== "admin" && input.fromRole !== "owner" };
  }
  try {
    const row = await prisma.workspaceAdminPromotion.create({
      data: { organizationId: input.org, membershipId: input.membershipId, userId: input.userId, fromRole: input.fromRole, toRole: input.toRole, requestedBy: input.requestedBy, expiresAt: expiresAtFrom(new Date()) },
      select: { id: true },
    });
    try { await audit(input.org, "member.admin_promotion_requested", input.membershipId, `Asked to make a ${input.fromRole} an admin; waits for a second owner or admin`, input.requestedBy, { promotionId: row.id, userId: input.userId, fromRole: input.fromRole }); } catch { /* best-effort */ }
    return { kind: "requested", id: row.id };
  } catch (e) {
    if (code(e) === "P2002") return { kind: "already_waiting" };
    throw new PromotionsUnavailable();
  }
}

export type PromotionRow = {
  id: string; userId: string; personLabel: string; fromRole: string; requestedBy: string; askedByLabel: string;
  status: PromotionStatus; expiresAt: string; createdAt: string; decidedByLabel: string | null; note: string | null;
};

/** Waiting requests (stale ones closed as expired on read) and the last 10 decided in 30 days. */
export async function listPromotions(org: string): Promise<{ waiting: PromotionRow[]; recent: PromotionRow[] }> {
  const now = new Date();
  try {
    await prisma.workspaceAdminPromotion.updateMany({ where: { organizationId: org, status: "pending", expiresAt: { lte: now } }, data: { status: "expired", decidedAt: now } });
    const [waiting, recent] = await Promise.all([
      prisma.workspaceAdminPromotion.findMany({ where: { organizationId: org, status: "pending" }, orderBy: { createdAt: "asc" }, take: 50 }),
      prisma.workspaceAdminPromotion.findMany({ where: { organizationId: org, status: { not: "pending" }, createdAt: { gte: new Date(now.getTime() - 30 * 86_400_000) } }, orderBy: { createdAt: "desc" }, take: 10 }),
    ]);
    const ids = [...new Set([...waiting, ...recent].flatMap((r) => [r.userId, r.requestedBy, r.decidedBy].filter((x): x is string => Boolean(x))))];
    const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } });
    const label = (id: string | null) => { if (!id) return null; const u = users.find((x) => x.id === id); return u ? (u.name || u.email || "Someone") : "Someone who left"; };
    const row = (r: (typeof waiting)[number]): PromotionRow => ({
      id: r.id, userId: r.userId, personLabel: label(r.userId) ?? "Someone", fromRole: r.fromRole, requestedBy: r.requestedBy,
      askedByLabel: label(r.requestedBy) ?? "Someone", status: r.status as PromotionStatus, expiresAt: r.expiresAt.toISOString(),
      createdAt: r.createdAt.toISOString(), decidedByLabel: label(r.decidedBy), note: r.note,
    });
    return { waiting: waiting.map(row), recent: recent.map(row) };
  } catch (e) {
    if (code(e) === "P2021") return { waiting: [], recent: [] };
    throw new PromotionsUnavailable();
  }
}

export type DecideOutcome =
  | { ok: true; status: "approved" | "rejected" | "withdrawn" }
  | { ok: false; error: DecideRefusal | "not_allowed" | "not_found" | "target_changed" | "changed_meanwhile" };

export async function decidePromotion(input: { org: string; id: string; deciderId: string; action: "approve" | "reject" | "withdraw"; note: string }): Promise<DecideOutcome> {
  const now = new Date();
  const outcome = await prisma.$transaction(async (tx) => {
    const r = await tx.workspaceAdminPromotion.findFirst({ where: { id: input.id, organizationId: input.org } });
    if (!r) return { ok: false, error: "not_found" } as const;
    const req = toRequest(r);
    const me = await tx.orgMembership.findUnique({ where: { userId_organizationId: { userId: input.deciderId, organizationId: input.org } }, select: { role: true, acceptedAt: true } });
    const close = async (status: PromotionStatus) => (await tx.workspaceAdminPromotion.updateMany({ where: { id: r.id, status: "pending" }, data: { status, decidedBy: input.deciderId, decidedAt: now, note: input.note || null } })).count === 1;

    if (input.action === "withdraw") {
      const refusal = withdrawRefusal(req, { userId: input.deciderId, role: me?.acceptedAt ? me.role : null });
      if (refusal) return { ok: false, error: refusal } as const;
      return (await close("withdrawn")) ? { ok: true, status: "withdrawn" } as const : { ok: false, error: "changed_meanwhile" } as const;
    }
    if (isExpired(req, now)) { await tx.workspaceAdminPromotion.updateMany({ where: { id: r.id, status: "pending" }, data: { status: "expired", decidedAt: now } }); return { ok: false, error: "expired" } as const; }
    const refusal = decideRefusal(req, { userId: input.deciderId, role: me?.role ?? null, accepted: Boolean(me?.acceptedAt) }, input.note, now);
    if (refusal) return { ok: false, error: refusal } as const;
    if (input.action === "reject") return (await close("rejected")) ? { ok: true, status: "rejected" } as const : { ok: false, error: "changed_meanwhile" } as const;

    const target = await tx.orgMembership.findFirst({ where: { id: r.membershipId, organizationId: input.org, userId: r.userId }, select: { role: true, acceptedAt: true } });
    if (!stillApplies(req, target ? { role: target.role, accepted: Boolean(target.acceptedAt) } : null)) {
      await close("withdrawn");
      return { ok: false, error: "target_changed" } as const;
    }
    if (!(await close("approved"))) return { ok: false, error: "changed_meanwhile" } as const;
    const moved = await tx.orgMembership.updateMany({ where: { id: r.membershipId, organizationId: input.org, role: r.fromRole as never }, data: { role: "admin", customRoleId: null } });
    if (moved.count !== 1) throw new Error("target_changed");
    return { ok: true, status: "approved" } as const;
  }).catch((e: unknown) => {
    if (e instanceof Error && e.message === "target_changed") return { ok: false, error: "target_changed" } as const;
    throw new PromotionsUnavailable();
  });
  if (outcome.ok) {
    const words = { approved: "Approved making a member an admin", rejected: "Turned down making a member an admin", withdrawn: "Withdrew a request to make a member an admin" }[outcome.status];
    try { await audit(input.org, `member.admin_promotion_${outcome.status}`, input.id, words, input.deciderId, { promotionId: input.id, note: input.note || null }); } catch { /* best-effort; the decision is stored */ }
  }
  return outcome;
}
