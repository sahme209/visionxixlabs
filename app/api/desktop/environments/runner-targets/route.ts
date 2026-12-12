/**
 * GET    /api/desktop/environments/runner-targets?environmentId=...
 * POST   /api/desktop/environments/runner-targets  { environmentId, repositoryFullName, serverId | serverIds, rolloutWindow?, onFailure? }
 * DELETE /api/desktop/environments/runner-targets?environmentId=...&repositoryFullName=...
 *
 * Per-repository targets that deploy by running the repository's own `.v19/deploy.json` on a V19 Runner server
 * of this workspace (lib/runnerDeploy). Admins (policy:manage) change them; every change is audited. A repository
 * that already has an image, workflow or hosting target there is refused: those win, and a target that would
 * never be used must not look set. A target can name up to 20 servers in rollout order with a rolling window
 * ("all", a count, or "N%"; lib/runnerDeploy/rolloutKernel.ts): each batch must succeed before the next starts.
 * `onFailure` "ask" pauses a failed server for a person to retry, go on without it, or stop (guidedFailure.ts).
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { REPOSITORY_RE } from "@/lib/releaseops/serviceTargets";
import { withUnenrolledConfigurationMutation } from "@/lib/desktop/configurationMutationRefusal";
import { DEPLOY_PROCESS_PATH } from "@/lib/runnerDeploy/runnerDeployKernel";
import { parseRolloutWindow, ROLLOUT_MAX_SERVERS, rolloutWindowLabel, rolloutWindowText } from "@/lib/runnerDeploy/rolloutKernel";
import { onFailureLabel, onFailureText, parseOnFailure } from "@/lib/runnerDeploy/guidedFailure";

type Session = NonNullable<Awaited<ReturnType<typeof resolveRequestDesktopSession>>>;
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
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/environments/runner-targets", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const organizationId = String(session.organizationId);
  const env = await ownedEnvironment(organizationId, request.nextUrl.searchParams.get("environmentId") ?? "");
  if (!env) return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404 });
  try {
    const [targets, servers] = await Promise.all([
      prisma.runnerDeployTarget.findMany({ where: { organizationId, environmentId: env.id }, orderBy: { repositoryFullName: "asc" }, take: 500 }),
      prisma.hostingServer.findMany({ where: { organizationId, status: { in: ["active", "pending"] } }, orderBy: { name: "asc" }, take: 100, select: { id: true, name: true, status: true, ciEnabled: true } }),
    ]);
    return NextResponse.json({ ok: true, data: { targets, servers: servers.map((s) => ({ ...s, ready: s.status === "active" && s.ciEnabled })), processPath: DEPLOY_PROCESS_PATH } });
  } catch {
    return NextResponse.json({ ok: false, error: "runner_targets_unavailable" }, { status: 503 });
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "POST /api/desktop/environments/runner-targets", allowApiKey: false, requiredCapability: "policy:manage" });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const organizationId = String(session.organizationId);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const env = await ownedEnvironment(organizationId, typeof body?.environmentId === "string" ? body.environmentId : "");
  if (!env) return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404 });
  const repositoryFullName = typeof body?.repositoryFullName === "string" ? body.repositoryFullName.trim().toLowerCase() : "";
  const rawIds: unknown[] = Array.isArray(body?.serverIds) ? body.serverIds : typeof body?.serverId === "string" ? [body.serverId] : [];
  if (!REPOSITORY_RE.test(repositoryFullName)) return NextResponse.json({ ok: false, error: "invalid_repository" }, { status: 422 });
  if (rawIds.length === 0 || rawIds.length > ROLLOUT_MAX_SERVERS || rawIds.some((id) => typeof id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) || new Set(rawIds).size !== rawIds.length) {
    return NextResponse.json({ ok: false, error: "invalid_server", message: `Choose 1 to ${ROLLOUT_MAX_SERVERS} servers, each once.` }, { status: 422 });
  }
  const serverIds = rawIds as string[];
  const window = parseRolloutWindow(body?.rolloutWindow);
  if (!window.ok) return NextResponse.json({ ok: false, error: window.error, message: "A rolling window is all servers at once, a number of servers, or a percentage from 10% to 100%." }, { status: 422 });
  const failure = parseOnFailure(body?.onFailure);
  if (!failure.ok) return NextResponse.json({ ok: false, error: failure.error, message: "When a step fails, a deploy either stops or pauses and asks." }, { status: 422 });
  const onFailure = onFailureText(failure.value);
  try {
    const found = await prisma.hostingServer.findMany({ where: { id: { in: serverIds }, organizationId }, select: { id: true, name: true, status: true } });
    const byId = new Map(found.filter((server) => server.status !== "revoked").map((server) => [server.id, server]));
    if (serverIds.some((id) => !byId.has(id))) return NextResponse.json({ ok: false, error: "server_not_found" }, { status: 404 });
    const servers = serverIds.map((id) => byId.get(id)!);
    const rolloutWindow = servers.length > 1 ? rolloutWindowText(window.window) : null;
    const key = { environmentId_repositoryFullName: { environmentId: env.id, repositoryFullName } };
    const [service, workflow, hosting] = await Promise.all([
      prisma.serviceDeploymentTarget.findUnique({ where: key, select: { id: true } }),
      prisma.workflowDeploymentTarget.findUnique({ where: key, select: { id: true } }),
      prisma.hostingTarget.findUnique({ where: key, select: { id: true } }),
    ]);
    const other = service ? "an image target" : workflow ? "a workflow target" : hosting ? "a V19 Hosting target" : null;
    if (other) return NextResponse.json({ ok: false, error: "other_target_wins", message: `${repositoryFullName} already deploys to ${env.name} through ${other}, which would be used instead. Remove it first.` }, { status: 409 });
    const row = await guarded(request, session, (tx) => tx.runnerDeployTarget.upsert({
      where: key,
      create: { organizationId, environmentId: env.id, repositoryFullName, serverId: servers[0].id, serverIds, rolloutWindow, onFailure, createdByUserId: String(session.userId) },
      update: { serverId: servers[0].id, serverIds, rolloutWindow, onFailure },
    }));
    const where = servers.length === 1 ? `the V19 Runner ${servers[0].name}` : `${servers.length} V19 Runner servers (${servers.map((server) => server.name).join(", ")}): ${rolloutWindowLabel(window.window, servers.length).toLowerCase()}`;
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "environment.runner_target_set", subjectKind: "environment", subjectId: env.id, summary: `Set ${repositoryFullName} in ${env.name} to deploy with ${DEPLOY_PROCESS_PATH} on ${where}. ${onFailureLabel(failure.value)}.`, actorUserId: String(session.userId), detailJson: { repositoryFullName, serverId: servers[0].id, serverIds, rolloutWindow, onFailure } }).catch(() => undefined);
    return NextResponse.json({ ok: true, data: row });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/governance|configuration_identity/.test(message)) return NextResponse.json({ ok: false, error: "governance_configuration_mutation_unavailable" }, { status: 409 });
    return NextResponse.json({ ok: false, error: "runner_targets_unavailable" }, { status: 503 });
  }
}

export async function DELETE(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "DELETE /api/desktop/environments/runner-targets", allowApiKey: false, requiredCapability: "policy:manage" });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const organizationId = String(session.organizationId);
  const env = await ownedEnvironment(organizationId, request.nextUrl.searchParams.get("environmentId") ?? "");
  const repositoryFullName = (request.nextUrl.searchParams.get("repositoryFullName") ?? "").toLowerCase();
  if (!env || !REPOSITORY_RE.test(repositoryFullName)) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  let removed: { count: number };
  try { removed = await guarded(request, session, (tx) => tx.runnerDeployTarget.deleteMany({ where: { organizationId, environmentId: env.id, repositoryFullName } })); }
  catch { return NextResponse.json({ ok: false, error: "governance_configuration_mutation_unavailable" }, { status: 409 }); }
  if (removed.count === 0) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "environment.runner_target_removed", subjectKind: "environment", subjectId: env.id, summary: `Removed the ${repositoryFullName} V19 Runner target in ${env.name}`, actorUserId: String(session.userId) }).catch(() => undefined);
  return NextResponse.json({ ok: true });
}
