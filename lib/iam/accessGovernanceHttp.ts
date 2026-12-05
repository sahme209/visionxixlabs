import "server-only";

/**
 * Shared request handling for privileged access and access reviews, so the cockpit (browser session) and
 * the desktop app (desktop session) behave identically. Callers authenticate and pass who is asking;
 * every authority check (admin, self-approval, owner rules) happens in the services, against the
 * person's membership role.
 */
import { accessReviewSchedules, accessReviews, issuerUrl, privilegedAccess } from "./accessGovernanceServer";
import { certificationCsv } from "./accessReviewCampaign";

export interface Caller { organizationId: string; userId: string; isAdmin: boolean }
export interface HttpOut { status: number; body: unknown; csv?: { filename: string; text: string } }

const ok = (data: unknown): HttpOut => ({ status: 200, body: { ok: true, data } });
const err = (error: string, status: number): HttpOut => ({ status, body: { ok: false, error } });
const out = <T>(r: { ok: true; value: T } | { ok: false; error: string; status: number }): HttpOut => (r.ok ? ok(r.value) : err(r.error, r.status));
const str = (v: unknown, max = 64) => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);

export async function readPrivilegedAccess(c: Caller): Promise<HttpOut> {
  try {
    const [policy, mine, all] = await Promise.all([
      privilegedAccess.getPolicy(c.organizationId),
      privilegedAccess.list(c.organizationId, { userId: c.userId, limit: 50 }),
      c.isAdmin ? privilegedAccess.list(c.organizationId, { limit: 200 }) : Promise.resolve(null),
    ]);
    const active = mine.find((g) => g.status === "active") ?? null;
    const counts = all ? { pending: all.filter((g) => g.status === "pending").length, active: all.filter((g) => g.status === "active").length, needsReview: all.filter((g) => g.needsReview).length } : null;
    return ok({ policy, mine, active, grants: all, counts, me: { userId: c.userId, isAdmin: c.isAdmin } });
  } catch { return err("privileged_access_unavailable", 503); }
}

export async function writePrivilegedAccess(c: Caller, body: Record<string, unknown> | null): Promise<HttpOut> {
  if (!body) return err("invalid_payload", 400);
  try {
    switch (body.action) {
      case "request": return out(await privilegedAccess.request(c.organizationId, c.userId, { role: body.role, minutes: body.minutes, reason: body.reason, ticket: body.ticket, breakGlass: body.breakGlass }));
      case "approve":
      case "deny": {
        const id = str(body.grantId); if (!id) return err("invalid_payload", 400);
        const minutes = body.minutes === undefined || body.minutes === null ? undefined : typeof body.minutes === "number" ? body.minutes : Number.NaN;
        return out(await privilegedAccess.decide(c.organizationId, id, c.userId, { approve: body.action === "approve", minutes, note: body.note }));
      }
      case "cancel": { const id = str(body.grantId); return id ? out(await privilegedAccess.cancel(c.organizationId, id, c.userId)) : err("invalid_payload", 400); }
      case "revoke": { const id = str(body.grantId); return id ? out(await privilegedAccess.revoke(c.organizationId, id, c.userId, body.note)) : err("invalid_payload", 400); }
      case "review": { const id = str(body.grantId); return id ? out(await privilegedAccess.review(c.organizationId, id, c.userId, body.note)) : err("invalid_payload", 400); }
      case "policy": return out(await privilegedAccess.setPolicy(c.organizationId, c.userId, {
        enabled: body.enabled === true, maxMinutes: typeof body.maxMinutes === "number" ? body.maxMinutes : undefined,
        allowedRoles: Array.isArray(body.allowedRoles) ? body.allowedRoles as never : undefined, breakGlass: body.breakGlass === true, requireTicket: body.requireTicket === true,
      }));
      default: return err("invalid_action", 400);
    }
  } catch { return err("privileged_access_unavailable", 503); }
}

/** GET: the list and the recurring schedule; `id` for one campaign; `id` + `format=json|csv` for a completed campaign's certification report. */
export async function readAccessReviews(c: Caller, params: URLSearchParams): Promise<HttpOut> {
  if (!c.isAdmin) return err("workspace_admin_required", 403);
  try {
    const id = str(params.get("id"));
    if (!id) {
      const [campaigns, schedule] = await Promise.all([accessReviews.list(c.organizationId), accessReviewSchedules.get(c.organizationId).catch(() => null)]);
      return ok({ campaigns, schedule });
    }
    const format = params.get("format");
    if (format === "json" || format === "csv") {
      const r = await accessReviews.report(c.organizationId, id);
      if (!r.ok) return err(r.error, r.status);
      const { report, digest, signature, matches } = r.value;
      if (format === "csv") return { status: 200, body: null, csv: { filename: `v19-access-review-${id}.csv`, text: certificationCsv(report) } };
      const issuer = issuerUrl();
      return ok({ ...report, digest: { algorithm: "sha256", value: digest }, signature: signature ? { algorithm: "RS256", jws: signature.jws, keyId: signature.keyId, issuer, jwksUri: `${issuer}/jwks`, audience: "v19:access-review" } : null, verification: { digestMatchesStoredRecord: matches } });
    }
    return out(await accessReviews.get(c.organizationId, id));
  } catch { return err("access_reviews_unavailable", 503); }
}

export async function writeAccessReviews(c: Caller, body: Record<string, unknown> | null): Promise<HttpOut> {
  if (!body) return err("invalid_payload", 400);
  try {
    switch (body.action) {
      case "create": return out(await accessReviews.create(c.organizationId, c.userId, { name: body.name, dueAt: body.dueAt, unusedDays: body.unusedDays }));
      case "decide": {
        const id = str(body.campaignId), item = str(body.itemId);
        return id && item ? out(await accessReviews.decide(c.organizationId, id, item, c.userId, { decision: body.decision, newRole: body.newRole, note: body.note })) : err("invalid_payload", 400);
      }
      case "cancel": { const id = str(body.campaignId); return id ? out(await accessReviews.cancel(c.organizationId, id, c.userId)) : err("invalid_payload", 400); }
      case "schedule": return out(await accessReviewSchedules.set(c.organizationId, c.userId, { enabled: body.enabled, cadence: body.cadence, dueDays: body.dueDays, unusedDays: body.unusedDays }));
      case "complete": {
        const id = str(body.campaignId); if (!id) return err("invalid_payload", 400);
        const r = await accessReviews.complete(c.organizationId, id, c.userId);
        return r.ok ? ok({ digest: r.value.digest, signed: !!r.value.signature, totals: r.value.report.totals }) : err(r.error, r.status);
      }
      default: return err("invalid_action", 400);
    }
  } catch { return err("access_reviews_unavailable", 503); }
}
