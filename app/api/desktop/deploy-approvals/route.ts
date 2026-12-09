/**
 * Desktop: ask for approval to deploy one commit to an environment with an approval rule
 * (POST), and list your recent requests with their progress (GET), or with ?for=me the pending requests
 * you may decide, each saying whether you already approved it, who asked, and for a pull request its
 * title, number, link and whether you wrote part of it (then your approval can't count). Merge requests
 * whose pull request was merged, closed or pushed past are closed first, so they never wait here. Approvers decide in the app under
 * Deployments → Approvals (POST /api/desktop/deploy-approvals/{id}/decide) or in the web cockpit.
 */
import { emailApprovalRequest } from "@/lib/releaseops/releaseEmailNotificationsServer";
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { APPROVAL_VALID_HOURS, BYPASS_VALID_MINUTES, COMMIT_SHA, approvalsOf, approverGroupFor, findUsableApproval } from "@/lib/releaseops/deployApprovals";
import { deployApprovalsRequired } from "@/lib/releaseops/deployRisk";
import { BYPASS_REASON_MIN_LENGTH } from "@/lib/releaseops/bypassReason";
import { soloSelfApprovalStillValid } from "@/lib/releaseops/soloSelfApproval";
import { describeQueue, reconcileGithubMergeApprovals } from "@/lib/releaseops/approvalQueue";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const view = (r: { id: string; environmentId: string; repositoryFullName: string; commitSha: string; status: string; requiredApprovals: number; approvals: unknown; createdAt: Date; expiresAt: Date; kind?: string; reason?: string; requestedBy?: string; decidedNote?: string | null }, viewerId?: string) => {
  const approvals = approvalsOf(r.approvals);
  return {
    id: r.id, environmentId: r.environmentId, repositoryFullName: r.repositoryFullName, commitSha: r.commitSha, status: r.status,
    // An approver must see what they are agreeing to: an emergency bypass, and the requester's reason.
    kind: r.kind ?? "deploy", reason: r.reason ?? "", requestedBy: r.requestedBy ?? "",
    requiredApprovals: r.requiredApprovals, approvals: approvals.length, createdAt: r.createdAt.toISOString(), expiresAt: r.expiresAt.toISOString(),
    // Whether the person reading already approved: a second vote is refused, so the app shows it as done.
    ...(viewerId ? { youApproved: approvals.some((a) => a.userId === viewerId) } : {}),
    // The reader's own request, shown to the owner of a one-person workspace to approve themselves.
    ...(viewerId && r.requestedBy === viewerId ? { yours: true } : {}),
    ...(approvals.some((a) => a.self === true) ? { selfApproved: true } : {}),
    // The requester sees why a request was rejected.
    ...(r.status === "rejected" && r.decidedNote ? { decidedNote: r.decidedNote } : {}),
  };
};

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/deploy-approvals", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  // ?for=me: pending requests from other people that this person may decide: members of the
  // request's approver group, or owners and admins when it has none (the decision re-checks this).
  const forMe = request.nextUrl.searchParams.get("for") === "me";
  const organizationId = String(session.organizationId); const userId = String(session.userId);
  // The owner of a one-person workspace decides their own requests (never an emergency bypass), so they
  // are listed for them too. The decision re-checks the safeguards (lib/releaseops/soloSelfApproval.ts).
  const members = forMe ? await prisma.orgMembership.findMany({ where: { organizationId, acceptedAt: { not: null } }, select: { userId: true, role: true }, take: 3 }).catch(() => []) : [];
  const solo = soloSelfApprovalStillValid(members, userId);
  // Merge requests whose pull request was merged, closed or pushed past close themselves before the list is
  // read, and the queue learns each pull request's title, link and author (lib/releaseops/approvalQueue.ts).
  const pulls = forMe ? await reconcileGithubMergeApprovals(organizationId, { withWriters: true, actorUserId: null }).catch(() => new Map()) : new Map();
  let rows = await prisma.deployApprovalRequest.findMany({
    where: forMe
      ? solo
        ? { organizationId, status: "pending", expiresAt: { gt: new Date() }, OR: [{ requestedBy: { not: userId } }, { requestedBy: userId, kind: { notIn: ["bypass", "exception"] } }] }
        : { organizationId, status: "pending", requestedBy: { not: userId }, expiresAt: { gt: new Date() } }
      : { organizationId, requestedBy: userId },
    orderBy: { createdAt: "desc" }, take: forMe ? 50 : 20,
  });
  if (forMe) {
    const groupIds = [...new Set(rows.map((r) => r.approverGroupId).filter((g): g is string => Boolean(g)))];
    const groups = groupIds.length ? await prisma.approverGroup.findMany({ where: { organizationId, id: { in: groupIds } }, select: { id: true, memberUserIds: true } }) : [];
    const mine = new Set(groups.filter((g) => g.memberUserIds.includes(userId)).map((g) => g.id));
    const isAdmin = session.role === "owner" || session.role === "admin";
    rows = rows.filter((r) => (r.approverGroupId ? mine.has(r.approverGroupId) : isAdmin)).slice(0, 20);
  }
  if (!forMe) return NextResponse.json({ ok: true, data: { requests: rows.map((r) => view(r, userId)) } });
  const viewer = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } }).catch(() => null);
  const facts = await describeQueue(organizationId, rows, pulls, viewer?.email ?? null).catch(() => new Map());
  return NextResponse.json({ ok: true, data: { requests: rows.map((r) => ({ ...view(r, userId), ...(facts.get(r.id) ?? {}) })) } });
}

export async function POST(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "POST /api/desktop/deploy-approvals", allowApiKey: false, requiredCapability: "deploy:execute" });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const organizationId = String(session.organizationId); const userId = String(session.userId);
  const body = await request.json().catch(() => null) as { environmentId?: unknown; repositoryFullName?: unknown; commitSha?: unknown; reason?: unknown; kind?: unknown } | null;
  const kind = body?.kind === "bypass" ? "bypass" : "deploy";
  const environmentId = typeof body?.environmentId === "string" ? body.environmentId : "";
  const repositoryFullName = typeof body?.repositoryFullName === "string" ? body.repositoryFullName.trim() : "";
  const commitSha = typeof body?.commitSha === "string" ? body.commitSha.trim().toLowerCase() : "";
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(environmentId) || !(/^[\w.-]+\/[\w.-]+$/.test(repositoryFullName) || /^change:[a-z_]{2,20}:[0-9a-f]{16}$/.test(repositoryFullName)) || !COMMIT_SHA.test(commitSha)) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 });
  if (reason.length < 10 || reason.length > 2000) return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });
  if (kind === "bypass") {
    // Two-person emergency bypass: ask a second owner or admin to agree, for one hour.
    if (!session.capabilities.includes("deploy:production_bypass")) return NextResponse.json({ ok: false, error: "production_bypass_forbidden" }, { status: 403 });
    if (reason.length < BYPASS_REASON_MIN_LENGTH) return NextResponse.json({ ok: false, error: "production_bypass_reason_required" }, { status: 400 });
    try {
      const env = await prisma.environment.findFirst({ where: { id: environmentId, organizationId }, select: { tier: true } });
      if (!env) return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404 });
      if (env.tier !== "prod") return NextResponse.json({ ok: false, error: "production_bypass_only" }, { status: 400 });
      const existing = await prisma.deployApprovalRequest.findFirst({ where: { organizationId, environmentId, repositoryFullName, commitSha, requestedBy: userId, kind: "bypass", status: { in: ["pending", "approved"] }, expiresAt: { gt: new Date() } } });
      if (existing) return NextResponse.json({ ok: true, data: { request: view(existing), existing: true } });
      const created = await prisma.deployApprovalRequest.create({ data: { organizationId, environmentId, repositoryFullName, commitSha, reason, requestedBy: userId, requiredApprovals: 1, kind: "bypass", expiresAt: new Date(Date.now() + BYPASS_VALID_MINUTES * 60_000) } });
      await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "release.production_bypass_requested", subjectKind: "environment", subjectId: environmentId, summary: `Asked a second owner or admin to agree to an emergency bypass for ${repositoryFullName}@${commitSha.slice(0, 12)}: ${reason.slice(0, 200)}`, actorUserId: userId }).catch(() => undefined);
      return NextResponse.json({ ok: true, data: { request: view(created), existing: false } }, { status: 201 });
    } catch {
      return NextResponse.json({ ok: false, error: "deploy_approvals_unavailable" }, { status: 503 });
    }
  }
  try {
    const environment = await prisma.environment.findFirst({ where: { id: environmentId, organizationId }, select: { id: true, tier: true, tags: true, changeWindowRuleJson: true } });
    if (!environment) return NextResponse.json({ ok: false, error: "environment_not_found" }, { status: 404 });
    // The environment's rule, raised by deploy risk when it enforces risk (risk-gate:on).
    const { required } = await deployApprovalsRequired(organizationId, environment, new Date());
    if (required < 0) return NextResponse.json({ ok: false, error: "deploy_approvals_unavailable" }, { status: 503 });
    if (required === 0) return NextResponse.json({ ok: false, error: "approval_not_required" }, { status: 409 });
    const approverGroupId = await approverGroupFor(organizationId, environmentId);
    const existing = await prisma.deployApprovalRequest.findFirst({ where: { organizationId, environmentId, repositoryFullName, commitSha, requestedBy: userId, kind: "deploy", status: { in: ["pending", "approved"] }, expiresAt: { gt: new Date() } } });
    if (existing) {
      // Reuse it only while it can still count. A request made under other approvers, or an approval
      // voided because an approver left the group or workspace, is closed so a new one can be collected.
      const stillValid = (existing.approverGroupId ?? null) === approverGroupId && existing.requiredApprovals >= required
        && (existing.status === "pending" || !!(await findUsableApproval({ organizationId, environmentId, repositoryFullName, commitSha, now: new Date(), deployerUserId: userId, requiredApprovals: required }).catch(() => null)));
      if (stillValid) return NextResponse.json({ ok: true, data: { request: view(existing), existing: true } });
      await prisma.deployApprovalRequest.updateMany({ where: { id: existing.id, organizationId, status: existing.status }, data: { status: "voided" } });
      await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "deploy_approval.voided", subjectKind: "environment", subjectId: environmentId, summary: `Closed an approval request for ${repositoryFullName}@${commitSha.slice(0, 12)} that can no longer count (approvers changed); asking again`, actorUserId: userId }).catch(() => undefined);
    }
    const created = await prisma.deployApprovalRequest.create({ data: { organizationId, environmentId, repositoryFullName, commitSha, reason, requestedBy: userId, requiredApprovals: required, approverGroupId, expiresAt: new Date(Date.now() + APPROVAL_VALID_HOURS * 3_600_000) } });
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "deploy_approval.requested", subjectKind: "environment", subjectId: environmentId, summary: `Requested approval to deploy ${repositoryFullName}@${commitSha.slice(0, 12)}: ${reason.slice(0, 200)}`, actorUserId: userId }).catch(() => undefined);
    await emailApprovalRequest({ id: created.id, organizationId, environmentId, repositoryFullName, commitSha, reason, requestedBy: userId, approverGroupId: approverGroupId ?? null }).catch(() => undefined);
    return NextResponse.json({ ok: true, data: { request: view(created), existing: false } }, { status: 201 });
  } catch {
    return NextResponse.json({ ok: false, error: "deploy_approvals_unavailable" }, { status: 503 });
  }
}
