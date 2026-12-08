/**
 * Reads who can approve Production, and lets an invited approver approve it (owners only).
 * The group change is audited like /api/control/approver-groups (approver_group.created|updated,
 * before and after) and pointing Production at the group like /api/control/environments/approvals
 * (environment.approvals_changed with approverGroupFrom/To).
 */
import "server-only";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { record as recordAudit } from "@/lib/audit/secureAudit";
import { id as idFactory } from "@/lib/domain/ids";
import { readEnvironmentApprovalLevel } from "@/lib/releaseops/setEnvironmentApprovals";
import { MAX_GROUPS } from "@/lib/releaseops/approverGroups";
import {
  PRODUCTION_APPROVERS_NAME, PRODUCTION_APPROVERS_SLUG, approverCandidates, approversOtherThan, planLetApproveProduction, productionApproverPool, productionEnvironmentOf,
  type ApproverMember,
} from "./productionApprovers";

export interface ProductionApprovers {
  /** People who can approve Production (its group, or owners and admins). */
  pool: string[];
  /** The group's name when Production names one. */
  groupName: string | null;
  /** Approver-template members who cannot approve Production yet. */
  candidates: { userId: string; name: string }[];
  /** Accepted members with their role, for counting. */
  members: ApproverMember[];
}

async function readMembers(organizationId: string): Promise<ApproverMember[]> {
  const rows = await prisma.orgMembership.findMany({ where: { organizationId, acceptedAt: { not: null } }, take: 2000, select: { userId: true, role: true } });
  const users = rows.length ? await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, name: true, email: true } }) : [];
  return rows.map((r) => { const u = users.find((x) => x.id === r.userId); return { userId: r.userId, role: String(r.role), name: u?.name?.trim() || u?.email || "A teammate" }; });
}

/** Throws when a read fails; callers turn that into "could not be checked", never into done. */
export async function readProductionApprovers(organizationId: string): Promise<ProductionApprovers> {
  const [members, environments] = await Promise.all([
    readMembers(organizationId),
    prisma.environment.findMany({ where: { organizationId }, take: 200, select: { id: true, name: true, tier: true, slug: true, approverGroupId: true } }),
  ]);
  const production = productionEnvironmentOf(environments.map((e) => ({ ...e, tier: String(e.tier) })));
  const group = production?.approverGroupId ? await prisma.approverGroup.findFirst({ where: { id: production.approverGroupId, organizationId }, select: { name: true, memberUserIds: true } }) : null;
  // A Production that names a group that is gone has no approvers until an owner fixes it (decideDeployApproval refuses too).
  const groupMembers = production?.approverGroupId ? (group?.memberUserIds ?? []) : null;
  const pool = productionApproverPool({ groupMembers, members });
  return { pool, groupName: group?.name ?? null, candidates: approverCandidates(members, pool).map((m) => ({ userId: m.userId, name: m.name })), members };
}

export const otherProductionApprovers = (a: ProductionApprovers, viewerUserId: string | null | undefined) => approversOtherThan(a.pool, viewerUserId).length;

export type LetApproveResult =
  | { ok: true; groupName: string; approvers: number; changed: boolean }
  | { ok: false; error: "workspace_owner_required" | "member_not_found" | "no_production" | "group_full" | "group_limit_reached" | "approvers_unavailable"; status: number };

type LetApproveError = Exclude<LetApproveResult, { ok: true }>["error"];
type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
export type LetApproveOutcome =
  | { error: LetApproveError; status: number }
  | { written: { id: string; slug: string; name: string; before: string[] | null; after: string[] }[]; assigned: { id: string; slug: string | null; level: number }[]; defaultGroupId: string | null; groupName: string; approvers: number; changed: boolean };

/**
 * The database half, inside the caller's transaction (the desktop runs it inside the Governance
 * configuration wrapper). Takes the same per-slug locks as /api/control/approver-groups.
 */
export async function applyLetApproveProduction(tx: Tx, input: { organizationId: string; actorUserId: string; userId: string }): Promise<LetApproveOutcome> {
  const { organizationId, actorUserId, userId } = input;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`v19:production_approvers:${organizationId}`}, 0))`;
  const member = await tx.orgMembership.findFirst({ where: { organizationId, userId, acceptedAt: { not: null } }, select: { userId: true } });
  if (!member) return { error: "member_not_found", status: 404 };
  const rows = await tx.orgMembership.findMany({ where: { organizationId, acceptedAt: { not: null } }, take: 2000, select: { userId: true, role: true } });
  const ownersAndAdmins = rows.filter((r) => r.role === "owner" || r.role === "admin").map((r) => r.userId);
  const environments = (await tx.environment.findMany({ where: { organizationId }, take: 200, select: { id: true, name: true, tier: true, slug: true, approverGroupId: true, approvalPolicyId: true } })).map((e) => ({ ...e, tier: String(e.tier) }));
  // Serialize with /api/control/approver-groups, which locks per group slug: take the same locks
  // (sorted, so two writers never wait on each other) before reading the groups we may change.
  const slugRows = await tx.approverGroup.findMany({ where: { organizationId }, take: 100, select: { id: true, slug: true } });
  const prodGroupIds = new Set(environments.filter((e) => e.tier === "prod" && e.approverGroupId).map((e) => e.approverGroupId));
  const slugs = [...new Set([PRODUCTION_APPROVERS_SLUG, ...slugRows.filter((g) => prodGroupIds.has(g.id)).map((g) => g.slug)])].sort();
  for (const slug of slugs) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`v19:approver_group:${organizationId}:${slug}`}, 0))`;
  const groups = await tx.approverGroup.findMany({ where: { organizationId }, take: 100, select: { id: true, slug: true, name: true, memberUserIds: true } });
  const plan = planLetApproveProduction({ environments, groups, ownersAndAdmins, userId });
  if (!plan.ok) return { error: plan.error, status: 409 };
  const written: { id: string; slug: string; name: string; before: string[] | null; after: string[] }[] = [];
  for (const g of plan.groups) {
    if (g.id) {
      await tx.approverGroup.update({ where: { id: g.id }, data: { memberUserIds: g.after } });
      written.push({ ...g, id: g.id });
    } else {
      if (groups.length >= MAX_GROUPS) return { error: "group_limit_reached", status: 409 };
      const row = await tx.approverGroup.create({ data: { organizationId, slug: g.slug, name: g.name, memberUserIds: g.after, createdBy: actorUserId } });
      written.push({ ...g, id: row.id });
    }
  }
  const defaultGroup = written.find((g) => g.slug === PRODUCTION_APPROVERS_SLUG) ?? groups.find((g) => g.slug === PRODUCTION_APPROVERS_SLUG);
  const assigned: { id: string; slug: string | null; level: number }[] = [];
  for (const envId of plan.assign) {
    const env = environments.find((e) => e.id === envId)!;
    const moved = await tx.environment.updateMany({ where: { id: envId, organizationId, approverGroupId: null }, data: { approverGroupId: defaultGroup!.id } });
    if (moved.count === 0) continue; // someone named a group meanwhile; theirs stands
    assigned.push({ id: envId, slug: env.slug ?? null, level: await readEnvironmentApprovalLevel(tx, organizationId, env.approvalPolicyId) });
  }
  const production = productionEnvironmentOf(environments);
  const productionGroupId = production?.approverGroupId ?? defaultGroup?.id ?? null;
  const finalWritten = written.find((g) => g.id === productionGroupId);
  const finalExisting = groups.find((g) => g.id === productionGroupId);
  return {
    written, assigned, defaultGroupId: defaultGroup?.id ?? null,
    groupName: finalWritten?.name ?? finalExisting?.name ?? PRODUCTION_APPROVERS_NAME,
    approvers: (finalWritten?.after ?? finalExisting?.memberUserIds ?? []).length,
    changed: !plan.unchanged,
  };
}

/** Writes the audit records for an applied change: the group like approver-groups, the environment like environments/approvals. */
export async function auditLetApproveProduction(outcome: Extract<LetApproveOutcome, { written: unknown }>, input: { organizationId: string; actorUserId: string; source: "cockpit" | "desktop" }): Promise<void> {
  const { organizationId, actorUserId } = input;
  for (const g of outcome.written) {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: g.before === null ? "approver_group.created" : "approver_group.updated", subjectKind: "approver_group", subjectId: g.id, summary: `${g.before === null ? "Created" : "Updated"} approver group ${g.name} (${g.after.length} members) to let a member approve Production (${input.source})`, actorUserId, detailJson: { slug: g.slug, before: g.before, after: g.after } }).catch(() => undefined);
  }
  for (const env of outcome.assigned) {
    await recordAudit({
      organizationId: idFactory.organization(organizationId), actorUserId: idFactory.user(actorUserId), actorKind: "user",
      action: "environment.approvals_changed", outcome: "success", entityRef: `environment:${env.id}`,
      correlationId: idFactory.correlation(`approvals_${Date.now().toString(36)}`), source: "live",
      detail: { environment: env.slug, from: env.level, to: env.level, approverGroupFrom: null, approverGroupTo: outcome.defaultGroupId },
    }).catch(() => undefined);
  }
}

export const letApproveResult = (outcome: LetApproveOutcome): LetApproveResult =>
  "error" in outcome ? { ok: false, error: outcome.error, status: outcome.status } : { ok: true, groupName: outcome.groupName, approvers: outcome.approvers, changed: outcome.changed };

/**
 * Lets an accepted member approve Production (cockpit). Owners only: adding approvers to a group an
 * environment relies on, and changing which group an environment uses, both need an owner
 * (canEditGroup, environments/approvals). Approval requests already waiting were asked under the
 * old rule and must be asked again (decideDeployApproval: approver_rule_changed).
 */
export async function letApproveProduction(input: { organizationId: string; actorUserId: string; isOwner: boolean; userId: string }): Promise<LetApproveResult> {
  if (!input.isOwner) return { ok: false, error: "workspace_owner_required", status: 403 };
  if (!USER_ID_RE.test(input.userId)) return { ok: false, error: "member_not_found", status: 404 };
  try {
    const outcome = await prisma.$transaction((tx) => applyLetApproveProduction(tx, input));
    if (!("error" in outcome)) await auditLetApproveProduction(outcome, { ...input, source: "cockpit" });
    return letApproveResult(outcome);
  } catch {
    return { ok: false, error: "approvers_unavailable", status: 503 };
  }
}

export const USER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
