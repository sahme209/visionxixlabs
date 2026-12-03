import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import type { AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { recordSampleDeploy, sampleDeployDone } from "@/lib/onboarding/sampleDeployRecord";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const repo = () => prisma as unknown as AuditEventRepo;

async function member() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId) };
}

/** GET: whether this workspace finished the sample first deploy. Any member. */
export async function GET(): Promise<NextResponse> {
  const ctx = await member();
  if (!ctx) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const done = await sampleDeployDone(repo(), ctx.organizationId);
  if (done === null) return NextResponse.json({ ok: false, error: "audit_unavailable" }, { status: 503, headers: noStore });
  return NextResponse.json({ ok: true, data: { done } }, { headers: noStore });
}

/** POST { headHash }: record once that a member finished it (sample data; nothing deployed). */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const ctx = await member();
  if (!ctx) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const body = (await request.json().catch(() => null)) as { headHash?: unknown } | null;
  const r = await recordSampleDeploy(repo(), { ...ctx, headHash: body?.headHash, via: "web" });
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status, headers: noStore });
  return NextResponse.json({ ok: true, data: { recorded: r.recorded } }, { headers: noStore });
}
