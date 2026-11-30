/**
 * GET /api/desktop/environments/{id}/approvals → { level, approversShort }
 * PUT /api/desktop/environments/{id}/approvals { level: 0 | 1 | 2 }
 *
 * How many owners or admins other than the deployer must approve a release to this environment,
 * from the desktop app (it was web-only). Same rule as the cockpit: owners and admins may add or
 * raise a rule, only owners may lower or remove one; changes pause under Governance and are audited.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { withUnenrolledConfigurationMutation } from "@/lib/desktop/configurationMutationRefusal";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { approversShort, canChangeApprovals, isApprovalLevel } from "@/lib/releaseops/environmentApprovalPolicy";
import { readEnvironmentApprovalLevel, setEnvironmentApprovals } from "@/lib/releaseops/setEnvironmentApprovals";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
type Tx = Parameters<typeof setEnvironmentApprovals>[0];

async function ownersAndAdmins(organizationId: string): Promise<number> {
  return prisma.orgMembership.count({ where: { organizationId, acceptedAt: { not: null }, role: { in: ["owner", "admin"] } } });
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/environments/{id}/approvals", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const { id } = await params;
  const organizationId = String(session.organizationId);
  if (!ID_RE.test(id)) return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404 });
  try {
    const env = await prisma.environment.findFirst({ where: { id, organizationId }, select: { approvalPolicyId: true } });
    if (!env) return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404 });
    const level = await readEnvironmentApprovalLevel(prisma as unknown as Tx, organizationId, env.approvalPolicyId ?? null);
    return NextResponse.json({ ok: true, data: { level, approversShort: isApprovalLevel(level) ? approversShort(level, await ownersAndAdmins(organizationId)) : 0 } });
  } catch {
    return NextResponse.json({ ok: false, error: "approvals_unavailable" }, { status: 503 });
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "PUT /api/desktop/environments/{id}/approvals", allowApiKey: false, requiredCapability: "policy:manage" });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as { level?: unknown } | null;
  if (!ID_RE.test(id) || !isApprovalLevel(body?.level)) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 });
  const level = body.level;
  const organizationId = String(session.organizationId);
  const userId = String(session.userId);
  const isOwner = session.role === "owner";
  const isAdmin = isOwner || session.role === "admin";
  let outcome: { kind: "not_found" } | { kind: "forbidden" } | { kind: "done"; from: number; slug: string; changed: boolean };
  try {
    outcome = await withUnenrolledConfigurationMutation(prisma, { organizationId, userId, sessionId: String(session.id) }, request.signal, async () => {
      const current = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", allowApiKey: false, requiredCapability: "policy:manage", recordHeartbeat: false, route: "configuration mutation current authority" });
      if (!current || current.credentialKind !== "desktop_session" || current.id !== session.id || current.userId !== session.userId || current.organizationId !== session.organizationId || current.role !== session.role) throw Error("configuration_identity_changed");
    }, async (raw) => {
      const tx = raw as unknown as Tx & typeof prisma;
      const env = await tx.environment.findFirst({ where: { id, organizationId }, select: { slug: true, approvalPolicyId: true } });
      if (!env) return { kind: "not_found" } as const;
      const from = await readEnvironmentApprovalLevel(tx, organizationId, env.approvalPolicyId ?? null);
      if (!canChangeApprovals({ from, to: level, isOwner, isAdmin })) return { kind: "forbidden" } as const;
      if (from === level) return { kind: "done", from, slug: env.slug, changed: false } as const;
      await setEnvironmentApprovals(tx, { organizationId, environmentId: id, level, actorId: userId });
      return { kind: "done", from, slug: env.slug, changed: true } as const;
    });
  } catch {
    return NextResponse.json({ ok: false, error: "governance_configuration_mutation_unavailable" }, { status: 409 });
  }
  if (outcome.kind === "not_found") return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404 });
  if (outcome.kind === "forbidden") return NextResponse.json({ ok: false, error: "workspace_owner_required_to_lower" }, { status: 403 });
  if (outcome.changed) {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "environment.approvals_changed", subjectKind: "environment", subjectId: id, summary: `Approvals for ${outcome.slug}: ${outcome.from} → ${level} (desktop)`, actorUserId: userId }).catch(() => undefined);
  }
  return NextResponse.json({ ok: true, data: { level, approversShort: approversShort(level, await ownersAndAdmins(organizationId)) } });
}
