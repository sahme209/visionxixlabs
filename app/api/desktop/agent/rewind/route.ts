/**
 * POST /api/desktop/agent/rewind — put the Agent's own v19/ branch back to how it was before a
 * message, like Claude Code's rewind. History is never rewritten: a new commit on top carries the
 * earlier code, so rewinding is itself reversible. Only the Agent's work branches, only with the
 * admin's Agent branch writes switched on, only for people who may write to GitHub, and never
 * when it would change CI/CD or other protected automation files (those always need a review).
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { hasDesktopCapability } from "@/lib/desktop/desktopAuthorization";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { isProtectedAutomationPath } from "@/lib/axiom/agentRuntime/devSandbox";
import { parseRewindBody } from "@/lib/axiom/agentRuntime/agentRewind";
import { readDevBranchWrites } from "@/lib/axiom/agentRuntime/agentIdentityPolicy";
import { parseRepositoryFullName, resolveTenantScopedToken } from "@/lib/connectors/github/resolveTenantScopedToken";
import { rewindBranch } from "@/lib/connectors/github/githubWriteClient";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const STATUS: Record<string, number> = {
  rewind_no_earlier_commit: 409, rewind_nothing_to_undo: 409, rewind_point_not_on_branch: 409,
  rewind_too_large: 409, rewind_touches_protected_path: 409, agent_branch_writes_off: 403,
};

export async function POST(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "POST /api/desktop/agent/rewind", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  if (!hasDesktopCapability(session.role, "github:write")) return NextResponse.json({ ok: false, error: "github_write_not_allowed" }, { status: 403 });
  const input = parseRewindBody(await request.json().catch(() => null));
  if (!input.ok) return NextResponse.json(input, { status: 400 });
  const organizationId = String(session.organizationId);
  const userId = String(session.userId);
  if (!(await readDevBranchWrites(organizationId))) return NextResponse.json({ ok: false, error: "agent_branch_writes_off" }, { status: 403 });
  const repo = parseRepositoryFullName(input.repositoryFullName)!;
  const token = await resolveTenantScopedToken(organizationId, repo);
  if (!token.ok) return NextResponse.json({ ok: false, error: token.error }, { status: 409 });
  const result = await rewindBranch({
    owner: repo.owner, repo: repo.repo, branch: input.branch, before: input.before, installationToken: token.token,
    refusePath: isProtectedAutomationPath,
    // The admin switch is read again right before each write, so turning it off stops a rewind in flight.
    beforeWrite: async () => { if (!(await readDevBranchWrites(organizationId))) throw new Error("agent_branch_writes_off"); },
  }).then(outcome => !outcome.ok && outcome.error === "github_write_authority_unavailable" ? { ok: false as const, error: "agent_branch_writes_off" } : outcome)
    .catch(() => ({ ok: false as const, error: "action_outcome_unknown" }));
  const correlationId = request.headers.get("x-correlation-id") ?? `rewind_${Date.now()}`;
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId, actorUserId: userId, correlationId,
    kind: result.ok ? "agent.code_rewound" : "agent.code_rewind_refused", subjectKind: "github_branch", subjectId: `${input.repositoryFullName}@${input.branch}`,
    summary: result.ok ? `Rewound ${input.repositoryFullName} ${input.branch} to ${result.data.toSha.slice(0, 7)} (${result.data.files.length} files)` : `Rewind of ${input.repositoryFullName} ${input.branch} refused: ${result.error.split(":")[0]}`,
    detailJson: result.ok ? { before: input.before, fromSha: result.data.fromSha, toSha: result.data.toSha, newSha: result.data.newSha, files: result.data.files.slice(0, 100) } : { before: input.before, error: result.error.split(":")[0] },
  }).catch(() => undefined);
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error.split(":")[0] }, { status: STATUS[result.error] ?? 502 });
  return NextResponse.json({ ok: true, data: result.data });
}
