/**
 * POST /api/v1/change-tickets
 *
 * Your Jira Automation rule or ServiceNow business rule records a change ticket's state whenever it
 * changes, so environments that require a change ticket only accept deploys under an approved one.
 * Body: { provider: "jira" | "servicenow", ticketKey, state: "approved" | "rejected" | "cancelled" | "closed",
 *         environment?, commit?, windowStart?, windowEnd?, approvedBy?, url?, updatedAt? }
 * The most recent state by `updatedAt` (when it changed in the source system) decides; a closed or
 * cancelled ticket stays closed. Records are never edited or deleted, so the history is evidence.
 *
 * Auth: Bearer API key with the `change:record` scope. Give that key only to the ITSM automation.
 */
import { clientIp } from "@/lib/http/clientIp";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { authenticateApiKey } from "@/lib/security/authenticateApiKey";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { CHANGE_PROVIDERS, CHANGE_STATES, validTicketKey } from "@/lib/releaseops/changeTickets";

export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "private, no-store" };

const bodySchema = z.object({
  provider: z.enum(CHANGE_PROVIDERS),
  ticketKey: z.string().trim().min(3).max(40),
  state: z.enum(CHANGE_STATES),
  environment: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/).optional(),
  commit: z.string().regex(/^[0-9a-fA-F]{40}$/).optional(),
  windowStart: z.string().datetime({ offset: true }).optional(),
  windowEnd: z.string().datetime({ offset: true }).optional(),
  approvedBy: z.string().trim().min(1).max(200).optional(),
  /** When the ticket changed in Jira or ServiceNow (sys_updated_on); orders out-of-order deliveries. */
  updatedAt: z.string().datetime({ offset: true }).optional(),
  url: z.string().url().max(500).refine((u) => u.startsWith("https://"), "must be https").optional(),
}).strict();

export async function POST(req: NextRequest): Promise<NextResponse> {
  const auth = await authenticateApiKey({
    authorizationHeader: req.headers.get("authorization"),
    sourceIp: clientIp(req) ?? null,
    requiredScope: "change:record",
    correlationId: `v1_change_ticket_${Date.now().toString(36)}`,
    route: "POST /api/v1/change-tickets",
  });
  if (!auth.ok) {
    const headers: Record<string, string> = { ...noStore };
    if (typeof auth.retryAfterSeconds === "number") headers["Retry-After"] = String(auth.retryAfterSeconds);
    return NextResponse.json({ ok: false, error: auth.reason, ...(auth.requiredScope ? { requiredScope: auth.requiredScope } : {}) }, { status: auth.httpStatus, headers });
  }
  const text = await req.text();
  if (text.length > 4 * 1024) return NextResponse.json({ ok: false, error: "payload_too_large" }, { status: 413, headers: noStore });
  let raw: unknown; try { raw = JSON.parse(text); } catch { return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400, headers: noStore }); }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_payload", issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 422, headers: noStore });
  const b = parsed.data;
  if (!validTicketKey(b.provider, b.ticketKey)) return NextResponse.json({ ok: false, error: "ticket_key_invalid", hint: b.provider === "jira" ? "Use the issue key, such as OPS-123." : "Use the change number, such as CHG0012345." }, { status: 422, headers: noStore });
  const windowStart = b.windowStart ? new Date(b.windowStart) : null;
  const windowEnd = b.windowEnd ? new Date(b.windowEnd) : null;
  if (windowStart && windowEnd && windowEnd <= windowStart) return NextResponse.json({ ok: false, error: "window_invalid" }, { status: 422, headers: noStore });
  try {
    const row = await prisma.changeTicketRecord.create({
      data: {
        organizationId: auth.organizationId, provider: b.provider, ticketKey: b.ticketKey, state: b.state,
        environmentSlug: b.environment ?? null, commitSha: b.commit?.toLowerCase() ?? null, windowStart, windowEnd,
        approvedBy: b.approvedBy ?? null, ticketUrl: b.url ?? null, recordedByApiKeyId: auth.apiKeyId, sourceUpdatedAt: b.updatedAt ? new Date(b.updatedAt) : null,
      },
      select: { id: true, createdAt: true },
    });
    try {
      await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: auth.organizationId, kind: "change_ticket.recorded", subjectKind: "change_ticket", subjectId: `${b.provider}:${b.ticketKey}`, summary: `${b.provider === "jira" ? "Jira" : "ServiceNow"} ${b.ticketKey} is ${b.state}${b.environment ? ` for ${b.environment}` : ""}${b.approvedBy ? ` (approved by ${b.approvedBy})` : ""}`, actorUserId: null, detailJson: { source: "api_key", apiKeyId: auth.apiKeyId, recordId: row.id, state: b.state, environment: b.environment ?? null, commit: b.commit ?? null } });
    } catch { /* best-effort; the record itself is the evidence */ }
    return NextResponse.json({ ok: true, data: { id: row.id, recordedAt: row.createdAt.toISOString() } }, { status: 201, headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "change_tickets_unavailable" }, { status: 503, headers: noStore });
  }
}
