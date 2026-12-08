/**
 * GET  /api/control/hosting/apps/<appId>/issues?status=open|resolved|ignored|all&environment=<id>|previews|all&find=<words>&sort=last|count|first
 *      One app's errors grouped into issues (same error, different ids = one issue), 50 at a time, with counts.
 * POST /api/control/hosting/apps/<appId>/issues   { issueId, status: "open" | "resolved" | "ignored" }
 *      Resolve, ignore or reopen one issue (owners, admins, operators, security reviewers). Audited.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { canManageIncidents } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { ISSUE_STATUSES, parseIssueFilters, type IssueStatus } from "@/lib/hosting/hostingErrorGroups";
import { appIssues, setIssueStatus } from "@/lib/hosting/hostingErrorGroupStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest, { params }: { params: Promise<{ appId: string }> }) {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  const { appId } = await params;
  try {
    const data = await appIssues(String(c.organizationId), appId, parseIssueFilters(request.nextUrl.searchParams));
    if (!data) return NextResponse.json({ ok: false, error: "app_not_found" }, { status: 404, headers: noStore });
    return NextResponse.json({ ok: true, data: { ...data, canTriage: canManageIncidents({ email: c.email, roles: c.roles }) } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ appId: string }> }) {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, headers: noStore });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return NextResponse.json({ ok: false, error: "workspace_membership_required" }, { status: 403, headers: noStore });
  if (!canManageIncidents({ email: c.email, roles: c.roles })) return NextResponse.json({ ok: false, error: "role_cannot_triage_issues" }, { status: 403, headers: noStore });
  const { appId } = await params;
  const body = (await request.json().catch(() => null)) as { issueId?: unknown; status?: unknown } | null;
  const status = body?.status;
  if (typeof body?.issueId !== "string" || typeof status !== "string" || !(ISSUE_STATUSES as readonly string[]).includes(status)) return NextResponse.json({ ok: false, error: "invalid_request" }, { status: 400, headers: noStore });
  try {
    const r = await setIssueStatus({ organizationId: String(c.organizationId), userId: String(c.userId) }, appId, body.issueId, status as IssueStatus);
    if (!r.ok) return NextResponse.json(r, { status: 404, headers: noStore });
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "hosting_unavailable" }, { status: 503, headers: noStore });
  }
}
