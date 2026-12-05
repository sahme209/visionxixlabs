/**
 * Branch deploy rules in the cockpit (Governance → Branch deploy rules). Same rules and checks as the
 * desktop app's Settings → Environments, through lib/releaseops/branchPolicyHttp.ts.
 *   GET                      rules plus repositories and environments to pick from (members)
 *   POST   { repositoryId, environmentId, branchPattern, require*… }   add one rule (owners and admins)
 *   DELETE ?id=…             remove one rule (owners and admins); pauses while Governance is enrolled
 * Every change is audited.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { workspaceUnenrolled } from "@/lib/governance/intelligence/enrolledRefusal";
import { auditBranchPolicyRemoved, createBranchPolicy, readBranchPolicyBoard, type BranchPolicyBody, type BranchPolicyCaller } from "@/lib/releaseops/branchPolicyHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const send = (status: number, body: unknown) => NextResponse.json(body, { status, headers: noStore });
const fail = (error: string, status: number) => send(status, { ok: false, error });

async function member(): Promise<BranchPolicyCaller | null> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), isAdmin: c.roles.includes("owner") || c.roles.includes("admin") };
}

export async function GET(): Promise<NextResponse> {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  const r = await readBranchPolicyBoard(ctx);
  return send(r.status, r.body);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
  const body = (await request.json().catch(() => null)) as BranchPolicyBody;
  try {
    const r = await createBranchPolicy(ctx, body, "cockpit");
    return send(r.status, r.body);
  } catch {
    return fail("branch_policies_unavailable", 503);
  }
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  if (!ctx.isAdmin) return fail("workspace_admin_required", 403);
  const id = request.nextUrl.searchParams.get("id") ?? "";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return fail("not_found", 404);
  try {
    if (!await workspaceUnenrolled(ctx.organizationId)) return fail("governance_configuration_mutation_unavailable", 409);
    const row = await prisma.branchEnvironmentPolicy.findFirst({ where: { id, organizationId: ctx.organizationId }, select: { branchPattern: true } });
    if (!row) return fail("not_found", 404);
    await prisma.branchEnvironmentPolicy.deleteMany({ where: { id, organizationId: ctx.organizationId } });
    await auditBranchPolicyRemoved(ctx, id, row.branchPattern, "cockpit");
    return send(200, { ok: true });
  } catch {
    return fail("branch_policies_unavailable", 503);
  }
}
