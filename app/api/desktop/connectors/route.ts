/**
 * GET  /api/desktop/connectors — the connector marketplace for this workspace: every catalog
 *      connector with its state and admin rule, plus custom servers. Any member can read it.
 * POST /api/desktop/connectors — { action, ... }:
 *      connect { connectorId, token? }, connect_custom { url, title?, token? }, disconnect { serverId },
 *      set_mode { key, mode } (owners and admins), request { connectorId, note? } (any member).
 * Tokens are stored encrypted and never returned. Every change is written to the audit log.
 */
import { NextResponse, type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { prisma } from "@/lib/db";
import { consumeToken } from "@/lib/api/rateLimiter";
import { recordRequiredAudit } from "@/lib/audit/requiredAudit";
import { id } from "@/lib/domain/ids";
import { canManageConnectors } from "@/lib/integrations/connectorMarketplace/connectorPolicy";
import {
  connectCatalogConnector, connectCustomServer, disconnectServer, listWorkspaceConnectors, requestConnector, setConnectorMode,
  type ActorContext, type AuditFn, type ConnectorRepo,
} from "@/lib/integrations/connectorMarketplace/connectorService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const repo = () => prisma as unknown as ConnectorRepo;

async function smallJson(request: NextRequest): Promise<unknown> {
  const reader = request.body?.getReader(); if (!reader) return null;
  let bytes = 0, text = ""; const decoder = new TextDecoder();
  try {
    while (true) { const chunk = await reader.read(); if (chunk.done) break; bytes += chunk.value.byteLength; if (bytes > 8192) { await reader.cancel(); return null; } text += decoder.decode(chunk.value, { stream: true }); }
    return JSON.parse(text + decoder.decode());
  } catch { return null; } finally { reader.releaseLock(); }
}

function auditFor(ctx: ActorContext): AuditFn {
  const correlationId = id.correlation(`conn_${randomUUID()}`);
  return (kind, entityRef, detail, outcome = "success") => recordRequiredAudit({
    organizationId: id.organization(ctx.organizationId), actorUserId: id.user(ctx.userId), actorKind: "user",
    action: kind, outcome, entityRef, correlationId, source: "live", detail,
  });
}

async function session(request: NextRequest, route: string) {
  const s = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route, allowApiKey: false });
  if (!s) return null;
  return { organizationId: String(s.organizationId), userId: String(s.userId), canManage: canManageConnectors(s.role) } satisfies ActorContext;
}

export async function GET(request: NextRequest) {
  try {
    const ctx = await session(request, "GET /api/desktop/connectors");
    if (!ctx) return reply({ ok: false, error: "desktop_session_required" }, 401);
    const data = await listWorkspaceConnectors(repo(), ctx);
    return reply({ ok: true, data: { ...data, canManage: ctx.canManage } });
  } catch { return reply({ ok: false, error: "connectors_unavailable" }, 503); }
}

const STATUS: Record<string, number> = {
  workspace_admin_required: 403, connector_unknown: 404, connector_not_found: 404, invalid_payload: 400, url_invalid: 400, token_invalid: 400, mode_invalid: 400,
  connector_blocked: 409, connect_via_other: 409, connect_in_v19: 409, runs_on_your_computer: 409, connector_limit_reached: 409,
};
// A connection check that didn't pass is an answer, not a server fault.
const statusFor = (error = "") => STATUS[error] ?? (error === "token_refused" || error.startsWith("check_") ? 422 : 503);

export async function POST(request: NextRequest) {
  try {
    const ctx = await session(request, "POST /api/desktop/connectors");
    if (!ctx) return reply({ ok: false, error: "desktop_session_required" }, 401);
    const body = await smallJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply({ ok: false, error: "invalid_payload" }, 400);
    const input = body as Record<string, unknown>;
    const action = input.action;
    // Connecting runs a network check; keep it to a handful per minute per person.
    const heavy = action === "connect" || action === "connect_custom";
    if (!consumeToken(`connectors:${ctx.organizationId}:${ctx.userId}:${heavy ? "connect" : "edit"}`, heavy ? { capacity: 6, tokensPerSecond: 1 / 10 } : { capacity: 20, tokensPerSecond: 1 / 2 }).allowed) return reply({ ok: false, error: "connectors_rate_limited" }, 429);
    const deps = { audit: auditFor(ctx) };
    let result: { ok: boolean; error?: string } & Record<string, unknown>;
    if (action === "connect" && typeof input.connectorId === "string") result = await connectCatalogConnector(repo(), ctx, { connectorId: input.connectorId, token: input.token }, deps);
    else if (action === "connect_custom") result = await connectCustomServer(repo(), ctx, { url: input.url, title: input.title, token: input.token }, deps);
    else if (action === "disconnect" && typeof input.serverId === "string") result = await disconnectServer(repo(), ctx, input.serverId, deps);
    else if (action === "set_mode" && typeof input.key === "string") result = await setConnectorMode(repo(), ctx, { key: input.key, mode: input.mode }, deps);
    else if (action === "request" && typeof input.connectorId === "string") result = await requestConnector(repo(), ctx, { connectorId: input.connectorId, note: input.note }, deps);
    else return reply({ ok: false, error: "invalid_payload" }, 400);
    if (result.ok) { const { ok: _ok, ...data } = result; void _ok; return reply({ ok: true, data }); }
    const detail = typeof result.detail === "string" ? result.detail : null;
    return reply({ ok: false, error: result.error, ...(detail && (result.error === "token_refused" || result.error?.startsWith("check_")) ? { message: `The service didn't accept the connection: ${detail}` } : {}) }, statusFor(result.error));
  } catch { return reply({ ok: false, error: "connectors_unavailable" }, 503); }
}
