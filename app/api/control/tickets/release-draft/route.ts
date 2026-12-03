import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { readBoundedRequestJson } from "@/lib/api/readBoundedRequestJson";
import { resolveCorrelationId } from "@/lib/api/correlation";
import { browserReleaseScope } from "@/lib/releaseops/browserReleaseScope";
import { changeDraftSourceSchema, ticketLinkId, type ChangeDraftSource } from "@/lib/tauri/ticketDirectoryContract";
import { createReleaseResolutionDraft, parseReleaseResolutionDraft } from "@/lib/tauri/releaseResolutionDraft";
import type { DeploymentRequestRepo } from "@/lib/tauri/deploymentRequestRepo";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const reply = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

/**
 * POST — web cockpit "Release from ticket". Saves the same unresolved release draft as the desktop app's
 * Tickets → Release from ticket: title, applications, what needs releasing, optional ticket link and owner,
 * and optionally the Jira or ServiceNow change ticket it started from. It cannot submit, approve or deploy.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return reply({ ok: false, error: "invalid_request_origin" }, 403);
  try {
    const scope = browserReleaseScope(await currentContext());
    if (!scope) return reply({ ok: false, error: "auth_required" }, 401);
    const organizationId = String(scope.organizationId), userId = String(scope.userId);
    let raw: unknown;
    try { raw = await readBoundedRequestJson(request, AbortSignal.any([request.signal, AbortSignal.timeout(5000)]), 80 * 1024); } catch { return reply({ ok: false, error: "invalid_json" }, 400); }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return reply({ ok: false, error: "invalid_payload" }, 400);
    const { sourceChangeTicketId, sourceTicket: claimedSource, ...draftFields } = raw as Record<string, unknown>;
    if (claimedSource !== undefined) return reply({ ok: false, error: "invalid_payload" }, 400);
    let sourceTicket: ChangeDraftSource | undefined;
    if (sourceChangeTicketId !== undefined) {
      const id = ticketLinkId.safeParse(sourceChangeTicketId);
      if (!id.success) return reply({ ok: false, error: "invalid_payload" }, 400);
      const row = await prisma.changeTicket.findFirst({ where: { id: id.data, organizationId }, select: { id: true, organizationId: true, provider: true, externalKey: true } });
      const source = changeDraftSourceSchema.safeParse(row && { id: row.id, provider: row.provider, reference: row.externalKey });
      if (!source.success || row?.id !== id.data || row.organizationId !== organizationId) return reply({ ok: false, error: "source_ticket_unavailable" }, 404);
      sourceTicket = source.data;
    }
    // The workspace or account may have changed while the ticket was read.
    const current = browserReleaseScope(await currentContext());
    if (!current || String(current.organizationId) !== organizationId || String(current.userId) !== userId) return reply({ ok: false, error: "workspace_changed" }, 403);
    const parsed = parseReleaseResolutionDraft({ ...draftFields, sourceTicket, kind: "resolution_draft", schemaVersion: 1, id: `tdr_${crypto.randomUUID().replaceAll("-", "")}`, tenantId: organizationId });
    if (!parsed.ok) return reply({ ok: false, error: "invalid_payload", issues: parsed.issues }, 400);
    const correlationId = resolveCorrelationId(request.headers);
    const result = await createReleaseResolutionDraft(prisma as unknown as DeploymentRequestRepo, { organizationId, requesterUserId: userId, actorRole: "requester", correlationId, draft: parsed.draft });
    if (!result.ok) return reply({ ok: false, error: result.reason }, result.reason === "tenant_mismatch" ? 403 : result.reason === "correlation_conflict" ? 409 : 422);
    return reply({ ok: true, data: { id: result.request.id, title: result.request.title, status: result.request.status, version: result.request.version, correlationId: result.request.correlationId, replayed: result.replayed } },
      result.replayed ? 200 : 201, { "x-correlation-id": correlationId });
  } catch (cause) {
    const conflict = cause && typeof cause === "object" && "code" in cause && cause.code === "P2002";
    return reply({ ok: false, error: conflict ? "request_idempotency_conflict_retry" : "release_draft_create_failed" }, conflict ? 409 : 500);
  }
}
