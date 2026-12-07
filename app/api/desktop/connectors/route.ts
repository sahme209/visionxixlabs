/**
 * GET  /api/desktop/connectors — the connector marketplace for this workspace: every catalog
 *      connector with its state and admin rule, plus custom servers. Any member can read it.
 * POST /api/desktop/connectors — { action, ... }:
 *      connect { connectorId, token? }, connect_custom { url, title?, token? }, disconnect { serverId },
 *      set_mode { key, mode } (owners and admins), request { connectorId, note? } (any member).
 * Tokens are stored encrypted and never returned. Every change is written to the audit log.
 */
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { canManageConnectors } from "@/lib/integrations/connectorMarketplace/connectorPolicy";
import type { ActorContext } from "@/lib/integrations/connectorMarketplace/connectorService";
import { readConnectorBoard, runConnectorAction } from "@/lib/integrations/connectorMarketplace/connectorHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

async function smallJson(request: NextRequest): Promise<unknown> {
  const reader = request.body?.getReader(); if (!reader) return null;
  let bytes = 0, text = ""; const decoder = new TextDecoder();
  try {
    while (true) { const chunk = await reader.read(); if (chunk.done) break; bytes += chunk.value.byteLength; if (bytes > 8192) { await reader.cancel(); return null; } text += decoder.decode(chunk.value, { stream: true }); }
    return JSON.parse(text + decoder.decode());
  } catch { return null; } finally { reader.releaseLock(); }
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
    const r = await readConnectorBoard(ctx);
    return reply(r.body, r.status);
  } catch { return reply({ ok: false, error: "connectors_unavailable" }, 503); }
}

export async function POST(request: NextRequest) {
  try {
    const ctx = await session(request, "POST /api/desktop/connectors");
    if (!ctx) return reply({ ok: false, error: "desktop_session_required" }, 401);
    const r = await runConnectorAction(ctx, await smallJson(request));
    return reply(r.body, r.status);
  } catch { return reply({ ok: false, error: "connectors_unavailable" }, 503); }
}
