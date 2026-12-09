/**
 * Runbook run requests from monitoring, ITSM or scripts (parity: Octopus webhook runbook triggers).
 *
 * GET  /api/v1/runbooks/runs                     — the latest 50 runs and their state.
 * POST /api/v1/runbooks/runs                     — ask to run an executable runbook in one environment.
 *      Body: { key, environment, reason, changeTicket?, source? }. `source` names what asked, for example
 *      "pagerduty:INC-42"; it is recorded in the audit log.
 *      Optional header Idempotency-Key (8–255 characters, for example the alert's id): a retried
 *      webhook returns the first answer instead of asking approvers for a second run.
 *
 * Needs `runbook:request`, and the key acts as its owner, who must still be an owner, admin or operator.
 * Every runbook gate applies (allowed environments, archived tenant, freeze, change window, change
 * ticket), and a request made with a key ALWAYS waits for at least one approval from someone other than
 * the key's owner, even when the runbook's steps need none: an alert can ask, a person decides.
 */
import { RUN_ERRORS } from "@/lib/releaseops/runbookRunMessages";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { resolveApiKeyOwner } from "@/lib/security/apiKeyOwner";
import { listRunbookRuns, startRunbookRun } from "@/lib/releaseops/runbookRuns";
import { idempotentRequest } from "@/lib/security/idempotentRequest";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SLUG = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/);
const bodySchema = z.object({
  key: SLUG,
  environment: SLUG,
  reason: z.string().trim().min(10).max(500),
  changeTicket: z.string().trim().min(1).max(40).optional(),
  source: z.string().trim().min(1).max(120).regex(/^[A-Za-z0-9 _.:#/@-]+$/, "letters, digits, space and _ . : # / @ -").optional(),
}).strict();

const fail = (error: string, status: number, detail?: string) => NextResponse.json({ ok: false, error, ...(RUN_ERRORS[error] ? { message: RUN_ERRORS[error] } : {}), ...(detail ? { detail } : {}) }, { status, headers: noStore });

export async function GET(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "runbook:request", "GET /api/v1/runbooks/runs");
  if (auth instanceof NextResponse) return auth;
  try {
    return NextResponse.json({ ok: true, data: await listRunbookRuns(auth.organizationId) }, { headers: noStore });
  } catch {
    return fail("runbook_runs_unavailable", 503);
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "runbook:request", "POST /api/v1/runbooks/runs");
  if (auth instanceof NextResponse) return auth;
  const body = await readJson(req, 8 * 1024);
  if (body instanceof NextResponse) return body;
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_payload", issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 422, headers: noStore });
  const answer = (error: string, status: number, detail?: string) => ({ status, body: { ok: false, error, ...(RUN_ERRORS[error] ? { message: RUN_ERRORS[error] } : {}), ...(detail ? { detail } : {}) } });
  return idempotentRequest(req, { organizationId: auth.organizationId, routePath: "POST /api/v1/runbooks/runs", body: parsed.data, headers: noStore }, async () => {
    const owner = await resolveApiKeyOwner(auth.organizationId, auth.apiKeyId);
    if (owner === undefined) return answer("api_key_owner_unavailable", 503);
    if (!owner) return answer("api_key_owner_required", 403, "The key's owner is no longer a member of this workspace.");
    try {
      const r = await startRunbookRun({
        organizationId: auth.organizationId, userId: owner.userId, roles: [owner.role],
        key: parsed.data.key, environment: parsed.data.environment, reason: parsed.data.reason, changeTicket: parsed.data.changeTicket ?? null,
        via: { apiKeyId: auth.apiKeyId, source: parsed.data.source ?? null },
      });
      return r.ok ? { status: 201, body: { ok: true, data: r.data } } : answer(r.error, r.status);
    } catch {
      return answer("runbook_runs_unavailable", 503);
    }
  });
}
