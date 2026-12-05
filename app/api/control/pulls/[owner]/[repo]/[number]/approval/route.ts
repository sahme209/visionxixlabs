/**
 * POST /api/control/pulls/{owner}/{repo}/{number}/approval — ask for approval to merge, one request
 * per environment the target branch feeds. Approvers decide it under Deployments → Approvals.
 */
import type { NextRequest } from "next/server";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { requestGithubMergeApproval } from "@/lib/connectors/github/githubPullActions";
import { ERROR_STATUS, member, reply, target } from "../../../../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest, { params }: { params: Promise<{ owner: string; repo: string; number: string }> }) {
  if (!isSameOriginRequest(req)) return reply(403, { ok: false, error: "invalid_request_origin" });
  const ctx = await member();
  if (!ctx) return reply(401, { ok: false, error: "auth_required" });
  const t = target(await params);
  if (!t) return reply(400, { ok: false, error: "invalid_payload" });
  try {
    const result = await requestGithubMergeApproval({ organizationId: ctx.organizationId, userId: ctx.userId, owner: t.owner, name: t.name, number: t.number });
    if (!result.ok) return reply(ERROR_STATUS[result.error] ?? 502, { ok: false, error: result.error });
    return reply(200, { ok: true, data: { requests: result.requests } });
  } catch {
    return reply(503, { ok: false, error: "pull_requests_unavailable" });
  }
}
