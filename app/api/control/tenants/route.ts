/**
 * Tenants (customers with dedicated environments).
 *   GET                         tenants, their environments and what each runs now per repository (members)
 *   POST  { slug, name, ring?, contactEmail?, notes?, environments: [{ suffix, tier, name? }] }
 *                               onboard: the tenant and its environments in one step (owners and admins)
 *   PATCH { slug, ring?, contactEmail?, notes?, archived? }
 *                               update or archive; moving to a LATER ring or archiving needs an owner
 * Every change is audited. Environments are never deleted here.
 */
import { NextResponse, type NextRequest } from "next/server";
import { inheritedSelectorFreezes } from "@/lib/releaseops/deploymentFreeze";
import { selectorMatches } from "@/lib/releaseops/variableSets";
import { WEEKDAYS } from "@/lib/releaseops/environmentChangeWindow";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { Prisma } from "@/lib/prismaClient";
import { workspaceUnenrolled } from "@/lib/governance/intelligence/enrolledRefusal";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { MAX_TENANTS, planTenantOnboarding } from "@/lib/releaseops/tenants";
import { ringOf } from "@/lib/releaseops/ringGate";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ ok: false, error, ...extra }, { status, headers: noStore });

async function member() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  const isOwner = c.roles.includes("owner");
  return { organizationId: String(c.organizationId), userId: String(c.userId), isOwner, isAdmin: isOwner || c.roles.includes("admin") };
}

export async function GET(): Promise<NextResponse> {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  try {
    const [tenants, environments] = await Promise.all([
      prisma.tenant.findMany({ where: { organizationId: ctx.organizationId }, orderBy: [{ ring: "asc" }, { slug: "asc" }], take: MAX_TENANTS * 2 }),
      prisma.environment.findMany({ where: { organizationId: ctx.organizationId }, select: { id: true, slug: true, name: true, tier: true, tags: true }, take: MAX_TENANTS * 6 }),
    ]);
    const tenantEnvs = environments.filter((e) => e.tags.some((t) => t.startsWith("tenant:")));
    // What each tenant environment runs now: its latest successful deployment per repository.
    const runs = tenantEnvs.length ? await prisma.deploymentExecution.findMany({ where: { organizationId: ctx.organizationId, environmentId: { in: tenantEnvs.map((e) => e.id) }, status: "completed", conclusion: "success" }, orderBy: { createdAt: "desc" }, select: { environmentId: true, repositoryFullName: true, sourceCommitSha: true, sourceRef: true, createdAt: true }, take: 5000 }) : [];
    const current = new Map<string, Map<string, { commit: string | null; ref: string | null; at: string }>>();
    for (const r of runs) {
      const byRepo = current.get(r.environmentId) ?? new Map();
      if (!byRepo.has(r.repositoryFullName)) byRepo.set(r.repositoryFullName, { commit: r.sourceCommitSha, ref: r.sourceRef, at: r.createdAt.toISOString() });
      current.set(r.environmentId, byRepo);
    }
    const view = tenants.map((t) => ({
      slug: t.slug, name: t.name, ring: t.ring, contactEmail: t.contactEmail, notes: t.notes, archived: !!t.archivedAt,
      environments: environments.filter((e) => e.tags.includes(`tenant:${t.slug}`)).map((e) => ({
        id: e.id, slug: e.slug, name: e.name, tier: e.tier, ring: ringOf(e.tags),
        releases: [...(current.get(e.id)?.entries() ?? [])].map(([repository, v]) => ({ repository, ...v })),
      })),
    }));
    // Environments tagged for a tenant nobody onboarded (for example from an import): shown so they can be adopted.
    const known = new Set(tenants.map((t) => t.slug));
    const untracked = [...new Set(tenantEnvs.flatMap((e) => e.tags.filter((t) => t.startsWith("tenant:")).map((t) => t.slice(7))))].filter((s) => !known.has(s)).sort();
    return NextResponse.json({ ok: true, data: { canEdit: ctx.isAdmin, isOwner: ctx.isOwner, tenants: view, untracked } }, { headers: noStore });
  } catch {
    return fail("tenants_unavailable", 503);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
  const raw = await request.text();
  if (raw.length > 16 * 1024) return fail("payload_too_large", 413);
  let body: unknown; try { body = JSON.parse(raw); } catch { return fail("invalid_payload", 400); }
  const planned = planTenantOnboarding(body);
  if (!planned.ok) return fail("tenant_invalid", 422, { issues: planned.errors });
  const { plan } = planned;
  try {
    if (!await workspaceUnenrolled(ctx.organizationId)) return fail("governance_configuration_mutation_unavailable", 409);
    const outcome = await prisma.$transaction(async (tx) => {
      // One onboarding at a time per workspace, so parallel requests can't pass the limit together.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`v19:tenant_onboarding:${ctx.organizationId}`}, 0))`;
      // Archived tenants don't count toward the limit.
      if ((await tx.tenant.count({ where: { organizationId: ctx.organizationId, archivedAt: null } })) >= MAX_TENANTS) return { error: "tenant_limit_reached" } as const;
      const clash = await tx.environment.findMany({ where: { organizationId: ctx.organizationId, slug: { in: plan.environments.map((e) => e.slug) } }, select: { slug: true } });
      if (clash.length) return { error: "environment_exists", slugs: clash.map((c) => c.slug) } as const;
      const tenant = await tx.tenant.create({ data: { organizationId: ctx.organizationId, slug: plan.slug, name: plan.name, ring: plan.ring, contactEmail: plan.contactEmail, notes: plan.notes, createdBy: ctx.userId } });
      const order = await tx.environment.count({ where: { organizationId: ctx.organizationId } });
      // Freezes started for matching tags (tenant:*, say) cover this new tenant too.
      const rules = (await tx.environment.findMany({ where: { organizationId: ctx.organizationId }, select: { changeWindowRuleJson: true }, take: 20_000 })).map((r: { changeWindowRuleJson: unknown }) => r.changeWindowRuleJson);
      for (const [i, e] of plan.environments.entries()) {
        const inherited = inheritedSelectorFreezes(e.tags, rules, new Date(), selectorMatches);
        const rule = inherited.length ? { weekdays: [...WEEKDAYS], utcWindows: [], freezes: inherited } : undefined;
        await tx.environment.create({ data: { organizationId: ctx.organizationId, slug: e.slug, name: e.name, tier: e.tier as never, tags: e.tags, displayOrder: order + i, ...(rule ? { changeWindowRuleJson: rule } : {}) } });
      }
      return { tenant } as const;
    });
    if ("error" in outcome) return fail(outcome.error as string, 409, "slugs" in outcome ? { slugs: outcome.slugs } : {});
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: ctx.organizationId, kind: "tenant.onboarded", subjectKind: "tenant", subjectId: outcome.tenant.id, summary: `Onboarded tenant ${plan.name} with ${plan.environments.length} environment(s): ${plan.environments.map((e) => e.slug).join(", ")}`, actorUserId: ctx.userId, detailJson: { slug: plan.slug, ring: plan.ring, environments: plan.environments } }).catch(() => undefined);
    return NextResponse.json({ ok: true, data: { slug: plan.slug, environments: plan.environments.map((e) => e.slug) } }, { status: 201, headers: noStore });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return fail("tenant_exists", 409);
    return fail("tenants_unavailable", 503);
  }
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
  const body = await request.json().catch(() => null) as { slug?: unknown; ring?: unknown; contactEmail?: unknown; notes?: unknown; archived?: unknown } | null;
  if (typeof body?.slug !== "string") return fail("invalid_payload", 400);
  if (body.ring !== undefined && body.ring !== null && (typeof body.ring !== "number" || !Number.isInteger(body.ring) || body.ring < 0 || body.ring > 99)) return fail("invalid_payload", 400);
  try {
    const tenant = await prisma.tenant.findFirst({ where: { organizationId: ctx.organizationId, slug: body.slug } });
    if (!tenant) return fail("tenant_not_found", 404);
    // Same check as onboarding: a contact address must look like an email address.
    if (typeof body.contactEmail === "string" && body.contactEmail.trim() && !/^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{1,63}$/.test(body.contactEmail.trim())) return fail("tenant_invalid", 422, { issues: ["contact_email_invalid"] });
    const ring = body.ring === undefined ? tenant.ring : (body.ring as number | null);
    // A later ring waits longer (tightens). Moving earlier or leaving rings skips waiting, so that needs
    // an owner, as does archiving.
    const loosens = ring !== tenant.ring && (ring === null || (tenant.ring !== null && ring < tenant.ring));
    // Archiving and un-archiving both need an owner: un-archiving lets a held tenant deploy again.
    const archiveChange = body.archived === true || (body.archived === false && tenant.archivedAt !== null);
    if ((loosens || archiveChange) && !ctx.isOwner) return fail("workspace_owner_required", 403);
    if (!await workspaceUnenrolled(ctx.organizationId)) return fail("governance_configuration_mutation_unavailable", 409);
    await prisma.$transaction(async (tx) => {
      await tx.tenant.update({ where: { id: tenant.id }, data: {
        ring,
        ...(typeof body.contactEmail === "string" ? { contactEmail: body.contactEmail.trim() || null } : {}),
        ...(typeof body.notes === "string" ? { notes: body.notes.trim().slice(0, 2000) || null } : {}),
        ...(body.archived === true ? { archivedAt: new Date() } : body.archived === false ? { archivedAt: null } : {}),
      } });
      if (ring !== tenant.ring) {
        // Keep the environments' ring tags in step with the tenant.
        const envs = await tx.environment.findMany({ where: { organizationId: ctx.organizationId, tags: { has: `tenant:${tenant.slug}` } }, select: { id: true, tags: true } });
        for (const e of envs) await tx.environment.update({ where: { id: e.id }, data: { tags: [...e.tags.filter((t) => !t.startsWith("ring:")), ...(ring !== null ? [`ring:${ring}`] : [])].sort() } });
      }
    });
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: ctx.organizationId, kind: "tenant.updated", subjectKind: "tenant", subjectId: tenant.id, summary: `Updated tenant ${tenant.name}${ring !== tenant.ring ? `: ring ${tenant.ring ?? "none"} → ${ring ?? "none"}` : ""}${body.archived === true ? " (archived)" : ""}`, actorUserId: ctx.userId, detailJson: { before: { ring: tenant.ring, archived: !!tenant.archivedAt }, after: { ring, archived: body.archived ?? !!tenant.archivedAt } } }).catch(() => undefined);
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch {
    return fail("tenants_unavailable", 503);
  }
}
