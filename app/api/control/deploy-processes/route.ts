/**
 * Deploy processes (cockpit).
 *   GET                 processes, the template library (members)
 *   GET ?slug=          one process: current steps, check results, versions with what each changed, changes waiting
 *   POST { action: "create", slug, name, description?, repositoryFullName? }                     owners and admins
 *   POST { action: "preview", slug?, definition, skip?: string[] }  check results, the plan per environment and what
 *                                                                  a save would change where; nothing saved (members)
 *   POST { action: "save", slug, expectedVersion, definition, note? }                            owners and admins
 *        saved at once, or waits for approval in each production environment whose plan changes
 *   POST { action: "restore", slug, expectedVersion, version }                                    owners and admins
 *   POST { action: "withdraw", changeId }                                        the requester, owners and admins
 *   POST { action: "save_template", template }        a workspace step template, new version (owners and admins)
 * Docs: docs/product/deploy-processes.md.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { changeImpact, environmentsToApprove, planForEnvironment, readDefinition, validateProcess } from "@/lib/deployProcess/processKernel";
import { createProcess, credentialIssues, environmentFacts, listProcesses, readProcess, restoreVersion, saveProcessVersion, saveWorkspaceTemplate, templateLibrary, withdrawProcessChange } from "@/lib/deployProcess/processStore";
import type { StepTemplate } from "@/lib/deployProcess/stepTemplates";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ ok: false, error, ...extra }, { status, headers: noStore });
const ok = (data: unknown, status = 200) => NextResponse.json({ ok: true, data }, { status, headers: noStore });

async function member() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  const isAdmin = c.roles.includes("owner") || c.roles.includes("admin");
  return { organizationId: String(c.organizationId), userId: String(c.userId), isAdmin };
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  const slug = req.nextUrl.searchParams.get("slug");
  try {
    if (slug) {
      const one = await readProcess(ctx.organizationId, slug);
      if (!one) return fail("process_not_found", 404);
      return ok({ ...one, canEdit: ctx.isAdmin, userId: ctx.userId });
    }
    const [processes, templates] = await Promise.all([listProcesses(ctx.organizationId), templateLibrary(ctx.organizationId)]);
    return ok({ processes, templates, canEdit: ctx.isAdmin });
  } catch {
    return fail("deploy_processes_unavailable", 503);
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(req)) return fail("cross_origin_refused", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body.action !== "string") return fail("body_invalid", 400);
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  try {
    if (body.action === "preview") {
      const definition = readDefinition(body.definition);
      const environments = await environmentFacts(ctx.organizationId);
      const skip = Array.isArray(body.skip) ? body.skip.filter((s): s is string => typeof s === "string").slice(0, 50) : [];
      let current = readDefinition({ steps: [] });
      const slug = str(body.slug);
      if (slug) { const one = await readProcess(ctx.organizationId, slug); if (one) current = one.definition; }
      // Target roles and rolling batches show once V19 Runner deploy targets exist (round 2).
      const impact = changeImpact(current, definition, environments);
      return ok({
        issues: [...validateProcess(definition, environments), ...credentialIssues(definition)],
        plans: environments.map((e) => planForEnvironment(definition, e, { skip })),
        impact,
        needsApproval: environmentsToApprove(impact).map((i) => i.environment.slug),
      });
    }
    if (!ctx.isAdmin && body.action !== "withdraw") return fail("workspace_admin_required", 403);
    switch (body.action) {
      case "create": {
        const r = await createProcess({ organizationId: ctx.organizationId, userId: ctx.userId, slug: str(body.slug), name: str(body.name), description: str(body.description) || null, repositoryFullName: str(body.repositoryFullName) || null });
        return r.ok ? ok(r, 201) : fail(r.error, r.status);
      }
      case "save": {
        if (!Number.isInteger(body.expectedVersion)) return fail("expected_version_required", 400);
        const r = await saveProcessVersion({ organizationId: ctx.organizationId, userId: ctx.userId, slug: str(body.slug), expectedVersion: body.expectedVersion as number, definition: readDefinition(body.definition), note: str(body.note) || null });
        return r.ok ? ok(r, r.outcome === "awaiting_approval" ? 202 : 200) : fail(r.error, r.status, { ...(r.issues ? { issues: r.issues } : {}), ...(r.detail ? { detail: r.detail } : {}) });
      }
      case "restore": {
        if (!Number.isInteger(body.expectedVersion) || !Number.isInteger(body.version)) return fail("version_required", 400);
        const r = await restoreVersion({ organizationId: ctx.organizationId, userId: ctx.userId, slug: str(body.slug), expectedVersion: body.expectedVersion as number, version: body.version as number });
        return r.ok ? ok(r) : fail(r.error, r.status, { ...(r.issues ? { issues: r.issues } : {}), ...(r.detail ? { detail: r.detail } : {}) });
      }
      case "withdraw": {
        const r = await withdrawProcessChange({ organizationId: ctx.organizationId, userId: ctx.userId, isAdmin: ctx.isAdmin, changeRequestId: str(body.changeId) });
        return r.ok ? ok(r) : fail(r.error, r.status);
      }
      case "save_template": {
        const t = body.template as StepTemplate | undefined;
        if (!t || typeof t !== "object") return fail("template_required", 400);
        const r = await saveWorkspaceTemplate({ organizationId: ctx.organizationId, userId: ctx.userId, template: { ...t, parameters: Array.isArray(t.parameters) ? t.parameters : [], outputs: Array.isArray(t.outputs) ? t.outputs : [] } });
        return r.ok ? ok(r, 201) : fail(r.error, r.status, r.issues ? { issues: r.issues } : {});
      }
      default:
        return fail("action_unknown", 400);
    }
  } catch {
    return fail("deploy_processes_unavailable", 503);
  }
}
