/**
 * POST /api/dashboard/forgejo-code/summary { repository, number }
 *
 * AI review summary of a V19 Code pull request, asked for by a person.
 * Built on V19's deterministic risk result; secrets are redacted before the
 * diff leaves the server. Falls back to a summary from the risk result alone.
 */

import type { NextRequest } from "next/server";
import { loadPullReview } from "@/lib/integrations/forgejo/forgejoCode";
import { summarizePull } from "@/lib/integrations/forgejo/forgejoPullSummary";
import { ERROR_STATUS, readAction, reply } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const action = await readAction(req, "member");
  if (!action.ok) return action.response;
  const { ctx, repository, number } = action.value;
  const [owner, name] = repository.split("/");
  try {
    const loaded = await loadPullReview(ctx.organizationId, String(ctx.userId), owner, name, number);
    if (!loaded.ok) return reply(ERROR_STATUS[loaded.error] ?? 502, { ok: false, error: loaded.error });
    const { pull, diff, risk, verdict } = loaded.data;
    const summary = await summarizePull({ pull, diff, risk, verdict });
    return reply(200, { ok: true, data: { ...summary, headSha: pull.headSha } });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}
