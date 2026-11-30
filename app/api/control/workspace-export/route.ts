import { createHash, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/** Rows per table; an export that hits the cap says so instead of silently truncating. */
const CAP = 5_000;

/**
 * GET: the workspace's own records as one JSON file, for owners (data portability, offboarding,
 * auditors). Secrets never leave: webhook secrets and API key hashes are omitted, and connector
 * credentials and provider keys are not included at all. Audited.
 */
export async function GET(): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403 });
  if (!c.roles.includes("owner")) return NextResponse.json({ ok: false, error: "workspace_owner_required" }, { status: 403 });
  const organizationId = String(c.organizationId);
  const where = { organizationId };
  const take = CAP + 1;
  try {
    const [members, environments, approvalPolicies, deploymentTargets, repositories, checks, checkResults, policyRules, deployments, agentRequests, imports, purchases, invoices, webhooks, apiKeys, auditRecords, workflowEvents, serviceTargets, deployApprovals, branchPolicies, incidentWebhooks, sessionPolicies, workflowTargets, approverGroups, changeTickets, runbookRuns, tenants] = await Promise.all([
      prisma.orgMembership.findMany({ where, take, select: { userId: true, role: true, acceptedAt: true, invitedBy: true, createdAt: true } }),
      prisma.environment.findMany({ where, take }),
      prisma.axiomApprovalPolicy.findMany({ where, take }),
      prisma.deploymentTarget.findMany({ where, take }),
      prisma.repository.findMany({ where, take }),
      prisma.deploymentCheck.findMany({ where, take }),
      prisma.deploymentCheckResult.findMany({ where, take, orderBy: { reportedAt: "desc" } }),
      prisma.policyRule.findMany({ where, take }),
      prisma.deploymentExecution.findMany({ where, take, orderBy: { createdAt: "desc" } }),
      prisma.agentGatewayRequest.findMany({ where, take, orderBy: { createdAt: "desc" } }),
      prisma.platformImport.findMany({ where, take }),
      prisma.addOnPurchase.findMany({ where, take, orderBy: { createdAt: "desc" } }),
      prisma.creditInvoice.findMany({ where, take }),
      prisma.webhookEndpoint.findMany({ where, take, omit: { secret: true } }),
      prisma.apiKey.findMany({ where, take, omit: { keyHash: true } }),
      prisma.secureAuditRecord.findMany({ where, take, orderBy: { occurredAt: "desc" } }),
      prisma.auditEvent.findMany({ where, take, orderBy: { createdAt: "desc" } }),
      prisma.serviceDeploymentTarget.findMany({ where, take }),
      prisma.deployApprovalRequest.findMany({ where, take, orderBy: { createdAt: "desc" } }),
      prisma.branchEnvironmentPolicy.findMany({ where, take }),
      prisma.workspaceIncidentWebhook.findMany({ where, take, omit: { encryptedSecret: true } }),
      prisma.workspaceSessionPolicy.findMany({ where, take }),
      prisma.workflowDeploymentTarget.findMany({ where, take }),
      prisma.approverGroup.findMany({ where, take }),
      prisma.changeTicketRecord.findMany({ where, take, orderBy: { createdAt: "desc" } }),
      prisma.runbookRun.findMany({ where, take, orderBy: { createdAt: "desc" } }),
      prisma.tenant.findMany({ where, take }),
    ]);
    const userIds = [...new Set(members.map((m) => m.userId))];
    const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true, name: true } }) : [];
    const tables = { members: members.map((m) => ({ ...m, email: users.find((u) => u.id === m.userId)?.email ?? null, name: users.find((u) => u.id === m.userId)?.name ?? null })), environments, approvalPolicies, deploymentTargets, repositories, checks, checkResults, policyRules, deployments, agentRequests, imports, purchases, invoices, webhooks, apiKeys, auditRecords, workflowEvents, serviceTargets, deployApprovals, branchPolicies, incidentWebhooks, sessionPolicies, workflowTargets, approverGroups, changeTickets, runbookRuns, tenants };
    const truncated = Object.entries(tables).filter(([, rows]) => rows.length > CAP).map(([name]) => name);
    const trimmed = Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name, rows.slice(0, CAP)]));
    const generatedAt = new Date().toISOString();
    const body = JSON.stringify({ schema: "v19.workspace_export", schemaVersion: 1, organizationId, generatedAt, rowCapPerTable: CAP, truncated, excluded: ["webhook signing secrets", "API key hashes", "connector credentials", "AI provider keys", "identity provider secrets", "incident webhook secrets"], tables: trimmed }, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2);
    const digest = createHash("sha256").update(body).digest("hex");
    await auditRecord({ organizationId: organizationId as OrganizationId, actorUserId: String(c.userId) as UserId, action: "governance.update", outcome: "success", entityRef: "workspace_export", correlationId: randomUUID() as CorrelationId, detail: { kind: "workspace.export", sha256: digest, truncated: truncated.length } }).catch(() => undefined);
    return new NextResponse(body, { headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="v19-workspace-${generatedAt.slice(0, 10)}.json"`, "Cache-Control": "private, no-store", "X-V19-Export-SHA256": digest } });
  } catch (err) {
    const correlationId = crypto.randomUUID();
    console.error("[workspace-export] failed", { correlationId, error: err instanceof Error ? err.message : String(err) });
    return NextResponse.json({ ok: false, error: "workspace_export_unavailable", correlationId }, { status: 503 });
  }
}
