/**
 * POST /api/dashboard/forgejo-code/exception { repository, number, headSha, rules, reason }
 *
 * Asks for an exception from named V19 Code merge rules for one pull request's head commit
 * (lib/integrations/forgejo/mergeExceptions.ts). Needs a role that may apply changes and every
 * environment enforcing the rule must allow exceptions. Someone else approves it in the approvals
 * queue; it never approves itself. Audited `forgejo.merge_exception_requested`.
 */

import type { NextRequest } from "next/server";
import { requestMergeException } from "@/lib/integrations/forgejo/forgejoMergeExceptions";
import { COMMIT_SHA } from "@/lib/integrations/forgejo/forgejoApi";
import { ERROR_STATUS, readAction, reply } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

const STATUS: Record<string, number> = { ...ERROR_STATUS, invalid_rules: 422, reason_required: 422, rule_not_enforced: 409, exceptions_not_allowed: 409 };

export async function POST(req: NextRequest) {
  const action = await readAction(req, "apply");
  if (!action.ok) return action.response;
  const { ctx, repository, number, body } = action.value;
  const headSha = typeof body.headSha === "string" ? body.headSha : "";
  if (!COMMIT_SHA.test(headSha)) return reply(400, { ok: false, error: "invalid_payload" });
  try {
    const result = await requestMergeException({ organizationId: ctx.organizationId, userId: String(ctx.userId), repository, number, headSha, rules: body.rules, reason: body.reason });
    if (!result.ok) return reply(STATUS[result.error] ?? 502, { ok: false, error: result.error, ...(result.detail ? { detail: result.detail } : {}) });
    return reply(200, { ok: true, data: { requests: result.requests } });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}
