/**
 * GET  /api/control/hosting   Apps (with what runs in each environment), servers with their load, legacy targets.
 * POST /api/control/hosting   { action, ... } (owners and admins only):
 *   create_app     { name?, slug?, repositoryFullName, buildMode, dockerfilePath?, imageRepository?, port, healthPath,
 *                    previewsEnabled?, previewServerId?, placements: [{ environmentId, serverId, domains }] }
 *   update_app     { appId, ...same settings }        -> applies from the next deploy
 *   place_app      { appId, environmentId, serverId, domains }
 *   unplace_app    { appId, targetId }
 *   delete_app     { appId }
 *   add_server     { name }                         -> one-time enrollment token + install command (shown once)
 *   new_token      { serverId }                     -> a fresh token; the old agent credential stops working
 *   remove_server  { serverId }                     -> revoked; its hosting targets stop accepting deploys
 *   set_target     { environmentId, serverId, repositoryFullName, imageRepository, port, healthPath, domains }
 *   remove_target  { targetId }
 * Deploys, promotions and rollbacks go through /api/control/hosting/apps/<id>/deploy|rollback with every environment rule.
 */
import { resolve4 } from "node:dns/promises";
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { cleanFacts, domainPointsAt, ENROLLMENT_TTL_MS, hashToken, MAX_SERVERS_PER_WORKSPACE, newEnrollmentToken, SERVER_NAME_RE, serverHealth, slotFor, validateHostingTarget } from "@/lib/hosting/hostingKernel";
import { installCommand } from "@/lib/hosting/agentRelease";
import { createApp, deleteApp, hostingOverview, placeApp, unplaceApp, updateApp } from "@/lib/hosting/hostingApps";
import { validateApp } from "@/lib/hosting/hostingPlatform";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ ok: false, error, ...extra }, { status, headers: noStore });

async function member() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), isAdmin: isAdminOrOwner({ email: c.email, roles: c.roles }) };
}

async function lookup(domain: string): Promise<string[]> {
  try { return await Promise.race([resolve4(domain), new Promise<string[]>((_, reject) => setTimeout(() => reject(new Error("timeout")), 2000))]); }
  catch { return []; }
}

export async function GET() {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  try {
    const [servers, targets, environments, rollouts] = await Promise.all([
      prisma.hostingServer.findMany({ where: { organizationId: ctx.organizationId }, orderBy: { createdAt: "asc" }, take: MAX_SERVERS_PER_WORKSPACE * 2, select: { id: true, name: true, status: true, facts: true, lastSeenAt: true, enrollmentExpiresAt: true, createdAt: true } }),
      prisma.hostingTarget.findMany({ where: { organizationId: ctx.organizationId }, orderBy: [{ repositoryFullName: "asc" }], take: 500 }),
      prisma.environment.findMany({ where: { organizationId: ctx.organizationId }, orderBy: [{ displayOrder: "asc" }, { name: "asc" }], select: { id: true, name: true, slug: true, tier: true } }),
      prisma.hostingRollout.findMany({ where: { organizationId: ctx.organizationId }, orderBy: { createdAt: "desc" }, take: 200, select: { id: true, targetId: true, executionId: true, image: true, commitSha: true, status: true, reason: true, logTail: true, createdAt: true, finishedAt: true } }),
    ]);
    const now = new Date();
    const serverView = servers.map((s) => ({ ...s, facts: cleanFacts(s.facts), health: serverHealth(s.status, s.lastSeenAt, now), enrollmentOpen: Boolean(s.enrollmentExpiresAt && s.enrollmentExpiresAt > now) }));
    const ipOf = new Map(serverView.map((s) => [s.id, s.facts.publicIp]));
    const legacyTargets = targets.filter((t) => !t.appId);
    const domainChecks = await Promise.all(legacyTargets.flatMap((t) => t.domains.map(async (domain) => ({ targetId: t.id, domain, state: domainPointsAt(await lookup(domain), ipOf.get(t.serverId)) }))));
    const targetView = legacyTargets.map((t) => ({
      ...t,
      domainChecks: domainChecks.filter((d) => d.targetId === t.id).map(({ domain, state }) => ({ domain, state })),
      rollouts: rollouts.filter((r) => r.targetId === t.id).slice(0, 10),
    }));
    const [overview, repositories] = await Promise.all([
      hostingOverview(ctx.organizationId, now),
      prisma.repository.findMany({ where: { organizationId: ctx.organizationId, provider: "github" }, orderBy: [{ remoteOwner: "asc" }, { remoteName: "asc" }], take: 300, select: { remoteOwner: true, remoteName: true, defaultBranch: true } }).catch(() => []),
    ]);
    return NextResponse.json({ ok: true, data: { canEdit: ctx.isAdmin, servers: overview.servers, environments, targets: targetView, apps: overview.apps,
      repositories: repositories.map((r) => ({ fullName: `${r.remoteOwner}/${r.remoteName}`.toLowerCase(), defaultBranch: r.defaultBranch })) } }, { headers: noStore });
  } catch {
    return fail("hosting_unavailable", 503);
  }
}

async function audit(ctx: { organizationId: string; userId: string }, kind: string, subjectId: string, summary: string) {
  await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: ctx.organizationId, kind, subjectKind: "hosting_server", subjectId, summary, actorUserId: ctx.userId }).catch(() => undefined);
}

async function ownedServer(organizationId: string, serverId: unknown) {
  if (typeof serverId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(serverId)) return null;
  return prisma.hostingServer.findFirst({ where: { id: serverId, organizationId } });
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
  const text = await request.text();
  if (text.length > 16 * 1024) return fail("payload_too_large", 413);
  let body: Record<string, unknown>;
  try { body = JSON.parse(text) as Record<string, unknown>; } catch { return fail("invalid_payload", 400); }
  const origin = request.nextUrl.origin;
  try {
    switch (body.action) {
      case "add_server": {
        const name = typeof body.name === "string" ? body.name.trim().toLowerCase() : "";
        if (!SERVER_NAME_RE.test(name)) return fail("server_name_invalid", 422);
        const count = await prisma.hostingServer.count({ where: { organizationId: ctx.organizationId, status: { not: "revoked" } } });
        if (count >= MAX_SERVERS_PER_WORKSPACE) return fail("server_limit_reached", 409);
        if (await prisma.hostingServer.findFirst({ where: { organizationId: ctx.organizationId, name }, select: { id: true } })) return fail("server_name_taken", 409);
        const token = newEnrollmentToken();
        const server = await prisma.hostingServer.create({ data: { organizationId: ctx.organizationId, name, createdByUserId: ctx.userId, enrollmentTokenHash: hashToken(token), enrollmentExpiresAt: new Date(Date.now() + ENROLLMENT_TTL_MS) } });
        await audit(ctx, "hosting.server_added", server.id, `Added hosting server ${name}; its one-time install token is valid for 1 hour`);
        return NextResponse.json({ ok: true, data: { serverId: server.id, token, installCommand: installCommand(token, origin) } }, { headers: noStore });
      }
      case "new_token": {
        const server = await ownedServer(ctx.organizationId, body.serverId);
        if (!server) return fail("server_not_found", 404);
        const token = newEnrollmentToken();
        await prisma.hostingServer.update({ where: { id: server.id }, data: { status: "pending", credentialHash: null, revokedAt: null, enrollmentTokenHash: hashToken(token), enrollmentExpiresAt: new Date(Date.now() + ENROLLMENT_TTL_MS) } });
        await audit(ctx, "hosting.server_token_reset", server.id, `Issued a new install token for hosting server ${server.name}; the previous agent credential no longer works`);
        return NextResponse.json({ ok: true, data: { serverId: server.id, token, installCommand: installCommand(token, origin) } }, { headers: noStore });
      }
      case "remove_server": {
        const server = await ownedServer(ctx.organizationId, body.serverId);
        if (!server) return fail("server_not_found", 404);
        await prisma.hostingServer.update({ where: { id: server.id }, data: { status: "revoked", credentialHash: null, enrollmentTokenHash: null, enrollmentExpiresAt: null, revokedAt: new Date() } });
        await audit(ctx, "hosting.server_removed", server.id, `Removed hosting server ${server.name}; its agent stops and deploys to it are refused`);
        return NextResponse.json({ ok: true }, { headers: noStore });
      }
      case "set_target": {
        const server = await ownedServer(ctx.organizationId, body.serverId);
        if (!server || server.status === "revoked") return fail("server_not_found", 404);
        const environmentId = typeof body.environmentId === "string" ? body.environmentId : "";
        const environment = /^[A-Za-z0-9_-]{1,64}$/.test(environmentId) ? await prisma.environment.findFirst({ where: { id: environmentId, organizationId: ctx.organizationId }, select: { id: true, slug: true, name: true } }) : null;
        if (!environment) return fail("environment_not_found", 404);
        const parsed = validateHostingTarget(body);
        if (!parsed.ok) return fail(parsed.error, 422);
        const v = parsed.value;
        // Another kind of target for the same repository and environment would make the deploy ambiguous.
        const key = { environmentId_repositoryFullName: { environmentId: environment.id, repositoryFullName: v.repositoryFullName } };
        const [image, workflow] = await Promise.all([prisma.serviceDeploymentTarget.findUnique({ where: key }), prisma.workflowDeploymentTarget.findUnique({ where: key })]);
        if (image || workflow) return fail("other_target_exists", 409, { message: `${v.repositoryFullName} in ${environment.name} already deploys with ${image ? "an AWS image target" : "a workflow target"}. Remove it first.` });
        const slot = slotFor(v.repositoryFullName, environment.slug);
        const clash = await prisma.hostingTarget.findFirst({ where: { serverId: server.id, slot, NOT: { environmentId: environment.id, repositoryFullName: v.repositoryFullName } }, select: { id: true } });
        if (clash) return fail("slot_taken", 409);
        const row = await prisma.hostingTarget.upsert({ where: key, create: { organizationId: ctx.organizationId, environmentId: environment.id, serverId: server.id, slot, ...v }, update: { serverId: server.id, slot, imageRepository: v.imageRepository, port: v.port, healthPath: v.healthPath, domains: v.domains } });
        await audit(ctx, "hosting.target_set", row.id, `${v.repositoryFullName} in ${environment.name} now runs on hosting server ${server.name} (slot ${slot}, port ${v.port}, health ${v.healthPath}${v.domains.length ? `, ${v.domains.join(", ")}` : ""})`);
        return NextResponse.json({ ok: true, data: row }, { headers: noStore });
      }
      case "remove_target": {
        const targetId = typeof body.targetId === "string" ? body.targetId : "";
        const removed = await prisma.hostingTarget.deleteMany({ where: { id: targetId, organizationId: ctx.organizationId } });
        if (removed.count === 0) return fail("target_not_found", 404);
        await audit(ctx, "hosting.target_removed", targetId, "Removed a hosting target; its server stops routing the app's domains to it");
        return NextResponse.json({ ok: true }, { headers: noStore });
      }
      case "create_app": {
        const parsed = validateApp(body);
        if (!parsed.ok) return fail(parsed.error, 422);
        const placements = Array.isArray(body.placements) ? body.placements.slice(0, 10).map((p) => { const x = (p ?? {}) as Record<string, unknown>; return { environmentId: String(x.environmentId ?? ""), serverId: String(x.serverId ?? ""), domains: Array.isArray(x.domains) ? x.domains.map(String) : typeof x.domains === "string" ? x.domains.split(/[\s,]+/).filter(Boolean) : [] }; }) : [];
        if (placements.length === 0) return fail("placement_required", 422);
        const previewServerId = typeof body.previewServerId === "string" && body.previewServerId ? body.previewServerId : null;
        const created = await createApp(ctx, parsed.value, placements, previewServerId);
        if (!created.ok) return fail(created.error, created.error === "environment_not_found" || created.error === "server_not_found" ? 404 : 409, created.message ? { message: created.message } : {});
        return NextResponse.json({ ok: true, data: { appId: created.appId } }, { headers: noStore });
      }
      case "update_app": {
        const parsed = validateApp(body);
        if (!parsed.ok) return fail(parsed.error, 422);
        const updated = await updateApp(ctx, String(body.appId ?? ""), parsed.value, typeof body.previewServerId === "string" && body.previewServerId ? body.previewServerId : null);
        if (!updated.ok) return fail(updated.error, updated.error === "app_not_found" || updated.error === "server_not_found" ? 404 : 409);
        return NextResponse.json({ ok: true }, { headers: noStore });
      }
      case "place_app": {
        const placed = await placeApp(ctx, String(body.appId ?? ""), { environmentId: String(body.environmentId ?? ""), serverId: String(body.serverId ?? ""), domains: Array.isArray(body.domains) ? body.domains.map(String) : typeof body.domains === "string" ? body.domains.split(/[\s,]+/).filter(Boolean) : [] });
        if (!placed.ok) return fail(placed.error, placed.error.endsWith("not_found") ? 404 : placed.error === "domain_invalid" || placed.error === "too_many_domains" ? 422 : 409, placed.message ? { message: placed.message } : {});
        return NextResponse.json({ ok: true }, { headers: noStore });
      }
      case "unplace_app": {
        if (!(await unplaceApp(ctx, String(body.appId ?? ""), String(body.targetId ?? "")))) return fail("target_not_found", 404);
        return NextResponse.json({ ok: true }, { headers: noStore });
      }
      case "delete_app": {
        if (!(await deleteApp(ctx, String(body.appId ?? "")))) return fail("app_not_found", 404);
        return NextResponse.json({ ok: true }, { headers: noStore });
      }
      default:
        return fail("invalid_action", 400);
    }
  } catch {
    return fail("hosting_unavailable", 503);
  }
}
