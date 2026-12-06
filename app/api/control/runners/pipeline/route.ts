/**
 * GET  /api/control/runners/pipeline                         GitHub repositories in the workspace
 * GET  /api/control/runners/pipeline?repository=owner/name   that repository's .v19/ci.json on its default branch
 * POST /api/control/runners/pipeline (same origin)           roles that may apply changes
 *   { repository, expectedFileSha, viaAgent, pipeline: { image, timeoutMinutes, packages, steps } }
 *   Opens a pull request from a new v19/ branch. Never writes to the default branch.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { hasPermission } from "@/lib/axiom/agent/rbacEngine";
import type { OrgRole } from "@/lib/axiom/enums";
import { parseRepositoryFullName } from "@/lib/connectors/github/resolveTenantScopedToken";
import { listPipelineRepositories, proposePipelineChange, readRepoPipeline } from "@/lib/ci/ciPipelineChange";
import { CI_EDITOR_IMAGES } from "@/lib/ci/ciPipelineDraft";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });
const STATUS: Record<string, number> = { repository_not_registered: 404, github_not_connected: 409, github_unavailable: 503, pipeline_changed_since_read: 409, pipeline_unchanged: 409, governance_enrolled: 409, action_outcome_unknown: 502, pull_request_failed: 502 };

async function member() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return {
    organizationId: String(c.organizationId),
    userId: String(c.userId),
    label: typeof c.email === "string" && c.email ? c.email : "a workspace member",
    canPropose: c.roles.some((role) => hasPermission(role as OrgRole, "actions:apply")),
  };
}

export async function GET(req: NextRequest) {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  const full = req.nextUrl.searchParams.get("repository");
  try {
    if (!full) return NextResponse.json({ ok: true, data: { repositories: await listPipelineRepositories(ctx.organizationId), canPropose: ctx.canPropose, images: CI_EDITOR_IMAGES } }, { headers: noStore });
    const repo = parseRepositoryFullName(full);
    if (!repo) return fail("invalid_repository_full_name", 400);
    const result = await readRepoPipeline(ctx.organizationId, repo.owner, repo.repo);
    if (!result.ok) return fail(result.error, STATUS[result.error] ?? 503);
    return NextResponse.json({ ok: true, data: result.data }, { headers: noStore });
  } catch {
    return fail("ci_unavailable", 503);
  }
}

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return fail("invalid_request_origin", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!ctx.canPropose) return fail("forbidden_role", 403);
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const repo = typeof body?.repository === "string" ? parseRepositoryFullName(body.repository) : null;
  const expected = body?.expectedFileSha;
  if (!repo || !(expected === null || (typeof expected === "string" && /^[a-f0-9]{40}$/.test(expected))) || !body?.pipeline || typeof body.pipeline !== "object") return fail("invalid_payload", 400);
  try {
    const result = await proposePipelineChange({ organizationId: ctx.organizationId, userId: ctx.userId, actorLabel: ctx.label, owner: repo.owner, name: repo.repo, draft: body.pipeline as Record<string, unknown>, expectedFileSha: expected as string | null, viaAgent: body.viaAgent === true });
    if (!result.ok) return fail(result.error, STATUS[result.error] ?? 400);
    return NextResponse.json({ ok: true, data: result }, { headers: noStore });
  } catch {
    return fail("ci_unavailable", 503);
  }
}
