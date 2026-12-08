/**
 * GET /api/control/pulls — open pull requests across the workspace's GitHub repositories, with each
 * one's V19 merge check, for the Pull requests screens in the cockpit and the desktop app.
 */
import { listGithubPullsForV19 } from "@/lib/connectors/github/githubPullActions";
import { member, reply } from "./shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET() {
  const ctx = await member();
  if (!ctx) return reply(401, { ok: false, error: "auth_required" });
  try {
    return reply(200, { ok: true, data: await listGithubPullsForV19(ctx.organizationId, { viewerId: ctx.userId }) });
  } catch {
    return reply(503, { ok: false, error: "pull_requests_unavailable" });
  }
}
