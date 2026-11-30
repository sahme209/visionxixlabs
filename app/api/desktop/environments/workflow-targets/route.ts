/**
 * GET    /api/desktop/environments/workflow-targets?environmentId=...
 * POST   /api/desktop/environments/workflow-targets  { environmentId, repositoryFullName, workflowFile }
 * DELETE /api/desktop/environments/workflow-targets?environmentId=...&repositoryFullName=...
 *
 * Per-repository targets that deploy by running the customer's own GitHub Actions workflow.
 * Admins (policy:manage) change them; every change is audited.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { REPOSITORY_RE, validateWorkflowTarget } from "@/lib/releaseops/serviceTargets";
import { withUnenrolledConfigurationMutation } from "@/lib/desktop/configurationMutationRefusal";

type Session = NonNullable<Awaited<ReturnType<typeof resolveRequestDesktopSession>>>;
/** Same Governance-enrollment guard as the default deployment target: configuration pauses while enrolled. */
function guarded<T>(request: NextRequest, session: Session, mutate: (tx: typeof prisma) => Promise<T>): Promise<T> {
  return withUnenrolledConfigurationMutation(prisma, { organizationId: String(session.organizationId), userId: String(session.userId), sessionId: String(session.id) }, request.signal, async () => {
    const current = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", allowApiKey: false, requiredCapability: "policy:manage", recordHeartbeat: false, route: "configuration mutation current authority" });
    if (!current || current.credentialKind !== "desktop_session" || current.id !== session.id || current.userId !== session.userId || current.organizationId !== session.organizationId) throw Error("configuration_identity_changed");
  }, (tx) => mutate(tx as unknown as typeof prisma));
}

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function ownedEnvironment(organizationId: string, environmentId: string) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(environmentId)) return null;
  const env = await prisma.environment.findUnique({ where: { id: environmentId }, select: { id: true, organizationId: true, name: true } });
  return env && env.organizationId === organizationId ? env : null;
}

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/environments/workflow-targets", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const env = await ownedEnvironment(String(session.organizationId), request.nextUrl.searchParams.get("environmentId") ?? "");
  if (!env) return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404 });
  const targets = await prisma.workflowDeploymentTarget.findMany({ where: { organizationId: String(session.organizationId), environmentId: env.id }, orderBy: { repositoryFullName: "asc" }, take: 500 }).catch(() => null);
  if (!targets) return NextResponse.json({ ok: false, error: "workflow_targets_unavailable" }, { status: 503 });
  return NextResponse.json({ ok: true, data: { targets } });
}

export async function POST(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "POST /api/desktop/environments/workflow-targets", allowApiKey: false, requiredCapability: "policy:manage" });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const organizationId = String(session.organizationId);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const env = await ownedEnvironment(organizationId, typeof body?.environmentId === "string" ? body.environmentId : "");
  if (!env) return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404 });
  const parsed = validateWorkflowTarget(body ?? {});
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 422 });
  const v = parsed.value;
  try {
    const row = await guarded(request, session, (tx) => tx.workflowDeploymentTarget.upsert({
      where: { environmentId_repositoryFullName: { environmentId: env.id, repositoryFullName: v.repositoryFullName } },
      create: { organizationId, environmentId: env.id, ...v },
      update: { workflowFile: v.workflowFile },
    }));
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "environment.workflow_target_set", subjectKind: "environment", subjectId: env.id, summary: `Set ${v.repositoryFullName} in ${env.name} to deploy with .github/workflows/${v.workflowFile}`, actorUserId: String(session.userId) }).catch(() => undefined);
    return NextResponse.json({ ok: true, data: row });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/governance|configuration_identity/.test(message)) return NextResponse.json({ ok: false, error: "governance_configuration_mutation_unavailable" }, { status: 409 });
    console.error("[workflow-targets] save failed", { organizationId, environmentId: env.id, message });
    return NextResponse.json({ ok: false, error: "workflow_targets_unavailable" }, { status: 503 });
  }
}

export async function DELETE(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "DELETE /api/desktop/environments/workflow-targets", allowApiKey: false, requiredCapability: "policy:manage" });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const organizationId = String(session.organizationId);
  const env = await ownedEnvironment(organizationId, request.nextUrl.searchParams.get("environmentId") ?? "");
  const repositoryFullName = (request.nextUrl.searchParams.get("repositoryFullName") ?? "").toLowerCase();
  if (!env || !REPOSITORY_RE.test(repositoryFullName)) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  let removed: { count: number };
  try { removed = await guarded(request, session, (tx) => tx.workflowDeploymentTarget.deleteMany({ where: { organizationId, environmentId: env.id, repositoryFullName } })); }
  catch { return NextResponse.json({ ok: false, error: "governance_configuration_mutation_unavailable" }, { status: 409 }); }
  if (removed.count === 0) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "environment.workflow_target_removed", subjectKind: "environment", subjectId: env.id, summary: `Removed the ${repositoryFullName} workflow target in ${env.name}`, actorUserId: String(session.userId) }).catch(() => undefined);
  return NextResponse.json({ ok: true });
}
