/**
 * GET  /api/desktop/branch-policies
 * POST /api/desktop/branch-policies
 * Body (POST): { repositoryId, environmentId, branchPattern, requireReleaseTag?, requireCodeowners?, requirePrLink?, requireChangeTicket?, requirePromotionFromEnvironmentId?, requireTestsPassing?, requireSignedCommits?, priority? }
 *
 * Admin-gated tenant-wide configuration. Both deployment entry points
 * enforce these rows through lib/releaseops/deploymentPolicyGuard.ts.
 */

import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { prisma } from "@/lib/db";
import {
  buildBranchEnvironmentPolicyListResponse,
  buildBranchEnvironmentPolicyCreateResponse,
  normalizeRequiredCheckNames,
  type BranchEnvironmentPolicyRepo,
} from "@/lib/releaseops/branchEnvironmentPolicyResponder";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { withUnenrolledConfigurationMutation } from "@/lib/desktop/configurationMutationRefusal";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, {
    requiredScope: "pipeline:read",
    route: "GET /api/desktop/branch-policies",
    allowApiKey: false,
  });
  if (!session) {
    return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  }
  const r = await buildBranchEnvironmentPolicyListResponse(prisma as unknown as BranchEnvironmentPolicyRepo, String(session.organizationId));
  return NextResponse.json(r.body, { status: r.status });
}

export async function POST(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, {
    requiredScope: "pipeline:read",
    route: "POST /api/desktop/branch-policies",
    allowApiKey: false,
    requiredCapability: "policy:manage",
  });
  if (!session) {
    return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as {
    repositoryId?: unknown; environmentId?: unknown; branchPattern?: unknown;
    requireReleaseTag?: unknown; requireCodeowners?: unknown; requirePrLink?: unknown; requireChangeTicket?: unknown;
    requirePromotionFromEnvironmentId?: unknown; requireTestsPassing?: unknown; requireSignedCommits?: unknown; requiredCheckNames?: unknown; priority?: unknown;
  } | null;
  const repositoryId = typeof body?.repositoryId === "string" ? body.repositoryId : null;
  const environmentId = typeof body?.environmentId === "string" ? body.environmentId : null;
  const branchPattern = typeof body?.branchPattern === "string" ? body.branchPattern : null;
  if (!repositoryId || !environmentId || !branchPattern) {
    return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 });
  }
  const environment = await prisma.environment.findUnique({
    where: { id: environmentId },
    select: { tier: true, organizationId: true },
  });
  if (!environment || environment.organizationId !== String(session.organizationId)) {
    return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404 });
  }
  if (environment.tier === "prod" && (
    body?.requirePrLink !== true
    || body?.requireTestsPassing !== true
    || typeof body?.requirePromotionFromEnvironmentId !== "string"
    || !body.requirePromotionFromEnvironmentId
  )) {
    return NextResponse.json({ ok: false, error: "production_policy_controls_required" }, { status: 409 });
  }

  const r = await buildBranchEnvironmentPolicyCreateResponse(prisma as unknown as BranchEnvironmentPolicyRepo, {
    organizationId: String(session.organizationId),
    repositoryId, environmentId, branchPattern,
    requireReleaseTag: body?.requireReleaseTag === true,
    requireCodeowners: body?.requireCodeowners === true,
    requirePrLink: body?.requirePrLink === true,
    requireChangeTicket: body?.requireChangeTicket === true,
    requireTestsPassing: body?.requireTestsPassing === true,
    requireSignedCommits: body?.requireSignedCommits === true,
    requiredCheckNames: normalizeRequiredCheckNames(body?.requiredCheckNames),
    ...(typeof body?.requirePromotionFromEnvironmentId === "string" ? { requirePromotionFromEnvironmentId: body.requirePromotionFromEnvironmentId } : {}),
    ...(typeof body?.priority === "number" ? { priority: body.priority } : {}),
  });

  if (r.body.ok) {
    try {
      await appendAuditEvent(prisma as unknown as AuditEventRepo, {
        organizationId: String(session.organizationId),
        kind: "branch_validation.policy_created",
        subjectKind: "branch_validation",
        subjectId: r.body.data.id,
        summary: `Created branch policy "${branchPattern}" from desktop`,
        actorUserId: String(session.userId),
      });
    } catch { /* best-effort */ }
  }
  return NextResponse.json(r.body, { status: r.status });
}

/**
 * DELETE /api/desktop/branch-policies?id=...
 * Removes one branch policy (admins only, audited). Editing is remove + add. Removing the last
 * production policy makes production deployments refuse (fail closed), never skip the controls.
 * Pauses while Governance is enrolled, like other configuration changes.
 */
export async function DELETE(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, {
    requiredScope: "pipeline:read",
    route: "DELETE /api/desktop/branch-policies",
    allowApiKey: false,
    requiredCapability: "policy:manage",
  });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const organizationId = String(session.organizationId);
  const id = request.nextUrl.searchParams.get("id") ?? "";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  let removed: Array<{ branchPattern: string; environmentId: string }>;
  try {
    removed = await withUnenrolledConfigurationMutation(prisma, { organizationId, userId: String(session.userId), sessionId: String(session.id) }, request.signal, async () => {
      const current = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", allowApiKey: false, requiredCapability: "policy:manage", recordHeartbeat: false, route: "configuration mutation current authority" });
      if (!current || current.credentialKind !== "desktop_session" || current.id !== session.id || current.userId !== session.userId || current.organizationId !== session.organizationId) throw Error("configuration_identity_changed");
    }, async (tx) => {
      const db = tx as unknown as typeof prisma;
      const row = await db.branchEnvironmentPolicy.findFirst({ where: { id, organizationId }, select: { branchPattern: true, environmentId: true } });
      if (!row) return [];
      await db.branchEnvironmentPolicy.deleteMany({ where: { id, organizationId } });
      return [row];
    });
  } catch {
    return NextResponse.json({ ok: false, error: "governance_configuration_mutation_unavailable" }, { status: 409 });
  }
  if (removed.length === 0) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId,
      kind: "branch_validation.policy_removed",
      subjectKind: "branch_validation",
      subjectId: id,
      summary: `Removed branch policy "${removed[0].branchPattern}" from desktop`,
      actorUserId: String(session.userId),
    });
  } catch { /* best-effort, matches policy creation */ }
  return NextResponse.json({ ok: true });
}
