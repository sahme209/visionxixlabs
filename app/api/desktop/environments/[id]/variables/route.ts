/**
 * /api/desktop/environments/{id}/variables
 *
 * GET    what this environment's configuration resolves to (workspace, variable set and environment
 *        values), its fingerprint, whether it changed since the last deployment, and any secret
 *        references with the command the customer's CI runs to resolve them. Any member may read.
 * PUT    { key, value, expectedVersion? }  set this environment's own value (owners and admins).
 * DELETE { key, expectedVersion }          remove this environment's own value (owners and admins).
 *
 * V19 stores configuration, not secrets: credential-like values are refused, and a secret is kept as a
 * reference (secret://provider/path) that the customer's CI resolves with its own identity.
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { Prisma } from "@/lib/prismaClient";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { MAX_VARIABLES_PER_WORKSPACE, resolvedDigest, scopeKeyFor, validateVariable, VARIABLE_ERROR_TEXT } from "@/lib/releaseops/scopedVariables";
import { MAX_VARIABLE_SETS, resolveWithSets } from "@/lib/releaseops/variableSets";
import { resolveCommandFor, SECRET_PROVIDERS, secretReferencesIn } from "@/lib/releaseops/secretReferences";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ ok: false, error, ...extra }, { status, headers: noStore });
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/environments/{id}/variables", allowApiKey: false });
  if (!session) return fail("desktop_session_required", 401);
  const { id } = await params;
  if (!ID.test(id)) return fail("invalid_payload", 400);
  const organizationId = String(session.organizationId);
  try {
    const environment = await prisma.environment.findFirst({ where: { id, organizationId }, select: { id: true, tags: true } });
    if (!environment) return fail("environment_not_found", 404);
    const [variables, sets, last] = await Promise.all([
      prisma.configVariable.findMany({ where: { organizationId }, orderBy: [{ key: "asc" }], take: MAX_VARIABLES_PER_WORKSPACE, select: { key: true, value: true, scopeKey: true, description: true, version: true } }),
      prisma.variableSet.findMany({ where: { organizationId }, orderBy: [{ slug: "asc" }], take: MAX_VARIABLE_SETS, select: { slug: true, name: true, selector: true } }),
      prisma.deploymentExecution.findFirst({ where: { organizationId, environmentId: id, configDigest: { not: null } }, orderBy: { createdAt: "desc" }, select: { configDigest: true, createdAt: true } }).catch(() => undefined),
    ]);
    const { resolved, conflicts, appliedSets } = resolveWithSets(variables, { id: environment.id, tags: environment.tags ?? [] }, sets);
    const digest = resolvedDigest(resolved);
    const refs = secretReferencesIn(resolved);
    const own = variables.filter((v) => v.scopeKey === scopeKeyFor(id)).map((v) => ({ key: v.key, version: v.version }));
    return NextResponse.json({ ok: true, data: {
      variables: resolved.map((v) => ({ ...v, secretReference: refs[v.key] ? { provider: refs[v.key].provider, providerName: SECRET_PROVIDERS[refs[v.key].provider], path: refs[v.key].path, field: refs[v.key].field, resolveCommand: resolveCommandFor(refs[v.key]) } : null })),
      own, digest, appliedSets, conflicts,
      lastDeployment: last === undefined ? "unavailable" : last?.configDigest ? { digest: last.configDigest, at: last.createdAt.toISOString(), changedSince: last.configDigest !== digest } : null,
      canEdit: session.role === "owner" || session.role === "admin",
    } }, { headers: noStore });
  } catch {
    return fail("variables_unavailable", 503);
  }
}

const putSchema = z.object({ key: z.string().max(64), value: z.string().max(5000), expectedVersion: z.number().int().positive().optional() }).strict();
const deleteSchema = z.object({ key: z.string().max(64), expectedVersion: z.number().int().positive() }).strict();

async function adminSession(request: NextRequest, route: string) {
  return resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route, allowApiKey: false, requireWorkspaceAdmin: true });
}

async function audit(organizationId: string, userId: string, kind: string, key: string, scopeKey: string, before: string | null, after: string | null) {
  try {
    await auditRecord({
      organizationId: organizationId as OrganizationId, actorUserId: userId as UserId, action: "governance.update", outcome: "success",
      entityRef: `config_variable:${scopeKey}:${key}`, correlationId: randomUUID() as CorrelationId,
      detail: { kind, key, scopeKey, before: before?.slice(0, 1000) ?? null, after: after?.slice(0, 1000) ?? null, via: "desktop" },
    });
  } catch { /* best-effort, like the cockpit */ }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const session = await adminSession(request, "PUT /api/desktop/environments/{id}/variables");
  if (!session) return fail("workspace_admin_required", 403);
  const { id } = await params;
  const parsed = putSchema.safeParse(await request.json().catch(() => null));
  if (!ID.test(id) || !parsed.success) return fail("invalid_payload", 400);
  const { key, value, expectedVersion } = parsed.data;
  const organizationId = String(session.organizationId), userId = String(session.userId), scopeKey = scopeKeyFor(id);
  const issues = validateVariable({ key, value, scopeKey });
  if (issues.length) return fail("variable_invalid", 422, { issues, message: issues.map((i) => VARIABLE_ERROR_TEXT[i] ?? i).join(" ") });
  try {
    if (!await prisma.environment.findFirst({ where: { id, organizationId }, select: { id: true } })) return fail("environment_not_found", 404);
    if (expectedVersion === undefined) {
      if (await prisma.configVariable.count({ where: { organizationId } }) >= MAX_VARIABLES_PER_WORKSPACE) return fail("variable_limit_reached", 409);
      try {
        const row = await prisma.configVariable.create({ data: { organizationId, scopeKey, environmentId: id, key, value, updatedByUserId: userId }, select: { key: true, version: true } });
        await audit(organizationId, userId, "variable.create", key, scopeKey, null, value);
        return NextResponse.json({ ok: true, data: row }, { status: 201, headers: noStore });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return fail("variable_exists", 409);
        throw err;
      }
    }
    const prior = await prisma.configVariable.findFirst({ where: { organizationId, scopeKey, key, version: expectedVersion }, select: { value: true } });
    const result = await prisma.configVariable.updateMany({ where: { organizationId, scopeKey, key, version: expectedVersion }, data: { value, updatedByUserId: userId, version: { increment: 1 } } });
    if (result.count !== 1) return fail("variable_changed", 409);
    await audit(organizationId, userId, "variable.update", key, scopeKey, prior?.value ?? null, value);
    return NextResponse.json({ ok: true, data: { key, version: expectedVersion + 1 } }, { headers: noStore });
  } catch {
    return fail("variables_unavailable", 503);
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const session = await adminSession(request, "DELETE /api/desktop/environments/{id}/variables");
  if (!session) return fail("workspace_admin_required", 403);
  const { id } = await params;
  const parsed = deleteSchema.safeParse(await request.json().catch(() => null));
  if (!ID.test(id) || !parsed.success) return fail("invalid_payload", 400);
  const organizationId = String(session.organizationId), userId = String(session.userId), scopeKey = scopeKeyFor(id);
  try {
    const prior = await prisma.configVariable.findFirst({ where: { organizationId, scopeKey, key: parsed.data.key, version: parsed.data.expectedVersion }, select: { value: true } });
    const result = await prisma.configVariable.deleteMany({ where: { organizationId, scopeKey, key: parsed.data.key, version: parsed.data.expectedVersion } });
    if (result.count !== 1) return fail("variable_changed", 409);
    await audit(organizationId, userId, "variable.delete", parsed.data.key, scopeKey, prior?.value ?? null, null);
    return NextResponse.json({ ok: true, data: { removed: true } }, { headers: noStore });
  } catch {
    return fail("variables_unavailable", 503);
  }
}
