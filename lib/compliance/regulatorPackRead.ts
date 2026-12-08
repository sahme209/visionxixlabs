import "server-only";
import { prisma } from "@/lib/db";
import { readChangeReport } from "./changeReportRead";
import { buildRegulatorPack, regulatorGuardDecision, type RegulatorFramework, type RegulatorPack } from "./regulatorPack";
import type { ChangeReport } from "./changeReport";

const LIMIT = 20_000;

/** Loads the period's deployments, governed changes and observed changes and builds the pack. */
export async function readRegulatorPack(organizationId: string, framework: RegulatorFramework, from: Date, to: Date): Promise<RegulatorPack> {
  return (await readRegulatorPackWithReport(organizationId, framework, from, to)).pack;
}

/** The pack and the change report it was built from (the Auditor Room samples the report's rows). */
export async function readRegulatorPackWithReport(organizationId: string, framework: RegulatorFramework, from: Date, to: Date): Promise<{ pack: RegulatorPack; report: ChangeReport }> {
  const report = await readChangeReport(organizationId, from, to);
  const ids = report.rows.map((r) => r.id);
  const prodIds = report.rows.filter((r) => r.production).map((r) => r.id).slice(0, LIMIT);
  const [approved, changes, observed, agentRows, guardRows, rollbackRows] = await Promise.all([
    ids.length ? prisma.deployApprovalRequest.findMany({ where: { organizationId, usedByExecutionId: { in: ids.slice(0, LIMIT) }, status: "approved" }, take: LIMIT, select: { usedByExecutionId: true } }) : Promise.resolve([]),
    prisma.governedChange.findMany({ where: { organizationId, createdAt: { gte: from, lte: to } }, orderBy: { createdAt: "asc" }, take: LIMIT + 1, select: { id: true, environmentId: true, kind: true, target: true, risk: true, status: true, emergency: true, approvalRequestId: true, changeTicket: true, rollbackPlan: true, requestedBy: true, createdAt: true } }),
    prisma.observedChange.findMany({ where: { organizationId, occurredAt: { gte: from, lte: to } }, orderBy: { occurredAt: "asc" }, take: LIMIT + 1, select: { id: true, environmentId: true, actor: true, action: true, resource: true, explained: true, acknowledgedBy: true, occurredAt: true } }),
    // AI-agent requests on production (the gateway's production class, or a named production environment).
    prisma.agentGatewayRequest.findMany({ where: { organizationId, environment: "production", createdAt: { gte: from, lte: to } }, orderBy: { createdAt: "asc" }, take: LIMIT, select: { id: true, agentName: true, actionKind: true, target: true, status: true, policyDecision: true, decidedByUserId: true, outcome: true, createdAt: true } }),
    // Production guard decisions (round 7). Not caught: an unreadable list fails the pack rather than
    // reporting guarded deployments as unchecked.
    prisma.auditEvent.findMany({ where: { organizationId, subjectKind: "environment", kind: { in: ["guard.release_checked", "release.gate_refused"] }, createdAt: { gte: new Date(from.getTime() - 60_000), lte: to } }, orderBy: { createdAt: "asc" }, take: LIMIT, select: { id: true, kind: true, subjectId: true, actorUserId: true, createdAt: true, detailJson: true } }),
    prodIds.length ? prisma.deploymentExecution.findMany({ where: { organizationId, id: { in: prodIds }, rollbackOfExecutionId: { not: null } }, select: { id: true } }) : Promise.resolve([]),
  ]);
  const envIds = [...new Set([...changes.map((c) => c.environmentId), ...observed.map((o) => o.environmentId), ...guardRows.map((g) => g.subjectId).filter((x): x is string => Boolean(x))])];
  const environments = envIds.length ? await prisma.environment.findMany({ where: { organizationId, id: { in: envIds } }, select: { id: true, name: true, tier: true } }) : [];
  const env = new Map(environments.map((e) => [e.id, e]));
  const approvalIds = changes.map((c) => c.approvalRequestId).filter((x): x is string => Boolean(x));
  const approvedChanges = approvalIds.length ? new Set((await prisma.deployApprovalRequest.findMany({ where: { organizationId, id: { in: approvalIds }, status: "approved" }, select: { id: true } })).map((a) => a.id)) : new Set<string>();
  const userIds = [...new Set([...changes.map((c) => c.requestedBy), ...agentRows.map((a) => a.decidedByUserId).filter((x): x is string => Boolean(x)), ...guardRows.map((g) => g.actorUserId).filter((x): x is string => Boolean(x))])];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true } }) : [];
  const who = new Map(users.map((u) => [u.id, u.email ?? u.id]));
  const pack = buildRegulatorPack({
    framework, report, generatedAt: new Date(),
    approvedExecutionIds: new Set(approved.map((a) => a.usedByExecutionId).filter((x): x is string => Boolean(x))),
    governedChanges: changes.slice(0, LIMIT).map((c) => ({ id: c.id, date: c.createdAt.toISOString(), environment: env.get(c.environmentId)?.name ?? c.environmentId, production: env.get(c.environmentId)?.tier === "prod", kind: c.kind, target: c.target, risk: c.risk, status: c.status, emergency: c.emergency, approved: !!c.approvalRequestId && approvedChanges.has(c.approvalRequestId), changeTicket: c.changeTicket, hasRollbackPlan: !!c.rollbackPlan?.trim(), requestedBy: who.get(c.requestedBy) ?? c.requestedBy })),
    observedChanges: observed.slice(0, LIMIT).map((o) => ({ id: o.id, date: o.occurredAt.toISOString(), environment: env.get(o.environmentId)?.name ?? o.environmentId, actor: o.actor, action: o.action, resource: o.resource, explained: o.explained, acknowledgedBy: o.acknowledgedBy })),
    agentRequests: agentRows.map((a) => ({ id: a.id, date: a.createdAt.toISOString(), agentName: a.agentName, actionKind: a.actionKind, target: a.target, status: a.status, policyDecision: a.policyDecision, decidedBy: a.decidedByUserId ? who.get(a.decidedByUserId) ?? a.decidedByUserId : null, outcome: a.outcome })),
    guardDecisions: guardRows.flatMap((g) => {
      const e = g.subjectId ? env.get(g.subjectId) : undefined;
      // Only production environments count; the report names environments the same way.
      if (!e || e.tier !== "prod") return [];
      const d = regulatorGuardDecision({ id: g.id, kind: g.kind, at: g.createdAt.toISOString(), detail: g.detailJson, environment: e.name, by: g.actorUserId ? who.get(g.actorUserId) ?? g.actorUserId : null });
      return d ? [d] : [];
    }),
    rollbackExecutionIds: new Set(rollbackRows.map((r) => r.id)),
    truncated: changes.length > LIMIT || observed.length > LIMIT || guardRows.length >= LIMIT,
  });
  return { pack, report };
}
