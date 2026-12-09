/**
 * POST /api/dashboard/forgejo-code/secret-allow { repository, number, fingerprint, reason }
 *
 * Allows one credential V19 flagged on one open V19 Code pull request, so the
 * secret protection rule stops failing on it (a test fixture, a key already
 * revoked). Owners and admins only, with a 10–300 character reason. Recorded
 * as forgejo.secret_allowed in the audit log (kind, place, fingerprint and
 * reason; never the credential).
 */

import type { NextRequest } from "next/server";
import { allowSecretFromV19 } from "@/lib/integrations/forgejo/forgejoCode";
import { parseAllowRequest } from "@/lib/integrations/forgejo/secretRule";
import { ERROR_STATUS, readAction, reply } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const STATUS: Record<string, number> = {
  ...ERROR_STATUS,
  finding_not_found: 404,
  already_allowed: 409,
  secrets_unverifiable: 503,
  not_recorded: 503,
};

export async function POST(req: NextRequest) {
  const action = await readAction(req, "member");
  if (!action.ok) return action.response;
  const { ctx, repository, number, body } = action.value;
  if (!ctx.roles.some((role) => role === "owner" || role === "admin")) return reply(403, { ok: false, error: "owner_or_admin_required" });
  const parsed = parseAllowRequest({ fingerprint: body.fingerprint, reason: body.reason });
  if (!parsed.ok || !parsed.fingerprint) return reply(400, { ok: false, error: parsed.ok ? "fingerprint_invalid" : parsed.error });
  try {
    const result = await allowSecretFromV19({ organizationId: ctx.organizationId, userId: String(ctx.userId), repository, number, fingerprint: parsed.fingerprint, reason: parsed.reason });
    if (!result.ok) return reply(STATUS[result.error] ?? 502, { ok: false, error: result.error });
    return reply(200, { ok: true });
  } catch {
    return reply(503, { ok: false, error: "forgejo_connection_unavailable" });
  }
}
