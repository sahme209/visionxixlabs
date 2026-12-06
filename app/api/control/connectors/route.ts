/**
 * Connectors in the cockpit (Apps & Skills → Connectors). Same catalog, rules, limits and audit as the
 * desktop app's Apps & Skills → Connectors, through lib/integrations/connectorMarketplace/connectorHttp.ts.
 *   GET                      every connector with its state and Agent rule, plus custom servers (members)
 *   POST { action, ... }     connect, connect_custom, disconnect, set_mode (owners and admins);
 *                            request (any member asks an admin to add one)
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { canManageConnectors } from "@/lib/integrations/connectorMarketplace/connectorPolicy";
import type { ActorContext } from "@/lib/integrations/connectorMarketplace/connectorService";
import { readConnectorBoard, runConnectorAction } from "@/lib/integrations/connectorMarketplace/connectorHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;
const send = (status: number, body: unknown) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

async function member(): Promise<ActorContext | null> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), canManage: c.roles.some((role) => canManageConnectors(role)) };
}

export async function GET(): Promise<NextResponse> {
  const ctx = await member();
  if (!ctx) return send(403, { ok: false, error: "workspace_membership_required" });
  const r = await readConnectorBoard(ctx);
  return send(r.status, r.body);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return send(403, { ok: false, error: "cross_origin_refused" });
  const ctx = await member();
  if (!ctx) return send(403, { ok: false, error: "workspace_membership_required" });
  const text = await request.text().catch(() => "");
  if (text.length > 8192) return send(400, { ok: false, error: "invalid_payload" });
  let body: unknown = null;
  try { body = JSON.parse(text); } catch { /* invalid_payload below */ }
  const r = await runConnectorAction(ctx, body);
  return send(r.status, r.body);
}
