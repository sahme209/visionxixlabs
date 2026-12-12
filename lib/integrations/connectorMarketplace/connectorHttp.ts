/**
 * Connector marketplace over HTTP, shared by the desktop app (/api/desktop/connectors, Apps & Skills →
 * Connectors) and the cockpit (/api/control/connectors, Apps & Skills → Connectors) so both apply the
 * same rules, limits and audit. Callers resolve who is asking; this module does the rest.
 *   read    every catalog connector with its state, admin rule, tools and the Agent's last 7 days of calls
 *           through it (from the audit log, no arguments), plus custom servers (any member)
 *   action  connect { connectorId, token? }, connect_custom { url, title?, token? }, disconnect { serverId },
 *           set_mode { key, mode }, tool_rule { serverId, tool, rule: on|ask|off }, decline { connectorId, note? }
 *           (owners and admins; the requester is emailed when their request is declined or connected), request { connectorId, note? } (any member)
 * Tokens are stored encrypted and never returned. Every change is written to the audit log.
 */
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { consumeToken } from "@/lib/api/rateLimiter";
import { recordRequiredAudit } from "@/lib/audit/requiredAudit";
import { id } from "@/lib/domain/ids";
import { prismaAuditStore } from "@/lib/audit/auditStore.prisma";
import { emailConnectorMember } from "./connectorEmail.server";
import { ACTIVITY_WINDOW_DAYS, summarizeConnectorActivity, type ConnectorActivity } from "./connectorActivity";
import {
  connectCatalogConnector, connectCustomServer, declineRequest, disconnectServer, listWorkspaceConnectors, requestConnector, setConnectorMode, setToolRule,
  type ActorContext, type AuditFn, type ConnectorRepo,
} from "./connectorService";

export interface ConnectorHttpOut { status: number; body: unknown }
const repo = () => prisma as unknown as ConnectorRepo;

function auditFor(ctx: ActorContext): AuditFn {
  const correlationId = id.correlation(`conn_${randomUUID()}`);
  return (kind, entityRef, detail, outcome = "success") => recordRequiredAudit({
    organizationId: id.organization(ctx.organizationId), actorUserId: id.user(ctx.userId), actorKind: "user",
    action: kind, outcome, entityRef, correlationId, source: "live", detail,
  });
}

/** The Agent's connector calls in the last week. Best-effort: the board still loads without them. */
async function recentActivity(organizationId: string): Promise<Map<string, ConnectorActivity>> {
  try {
    const records = await prismaAuditStore.query({ organizationId: id.organization(organizationId), action: "connector.tool_call", sinceIso: new Date(Date.now() - ACTIVITY_WINDOW_DAYS * 86_400_000).toISOString(), limit: 1000 });
    return summarizeConnectorActivity(records.map((r) => ({ occurredAt: r.occurredAt, outcome: r.outcome, detail: (r.detail ?? null) as Record<string, unknown> | null })));
  } catch { return new Map(); }
}

export async function readConnectorBoard(ctx: ActorContext): Promise<ConnectorHttpOut> {
  try {
    const data = await listWorkspaceConnectors(repo(), ctx, await recentActivity(ctx.organizationId));
    return { status: 200, body: { ok: true, data: { ...data, canManage: ctx.canManage } } };
  } catch { return { status: 503, body: { ok: false, error: "connectors_unavailable" } }; }
}

const STATUS: Record<string, number> = {
  workspace_admin_required: 403, connector_unknown: 404, connector_not_found: 404, invalid_payload: 400, url_invalid: 400, token_invalid: 400, mode_invalid: 400, rule_invalid: 400, tool_unknown: 404, request_not_found: 404,
  connector_blocked: 409, connect_via_other: 409, connect_in_v19: 409, runs_on_your_computer: 409, connector_limit_reached: 409,
};
// A connection check that didn't pass is an answer, not a server fault.
const statusFor = (error = "") => STATUS[error] ?? (error === "token_refused" || error.startsWith("check_") ? 422 : 503);

export async function runConnectorAction(ctx: ActorContext, body: unknown): Promise<ConnectorHttpOut> {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { status: 400, body: { ok: false, error: "invalid_payload" } };
  try {
    const input = body as Record<string, unknown>;
    const action = input.action;
    // Connecting runs a network check; keep it to a handful per minute per person, whichever app asks.
    const heavy = action === "connect" || action === "connect_custom";
    if (!consumeToken(`connectors:${ctx.organizationId}:${ctx.userId}:${heavy ? "connect" : "edit"}`, heavy ? { capacity: 6, tokensPerSecond: 1 / 10 } : { capacity: 20, tokensPerSecond: 1 / 2 }).allowed) {
      return { status: 429, body: { ok: false, error: "connectors_rate_limited" } };
    }
    const deps = { audit: auditFor(ctx), notify: emailConnectorMember };
    let result: { ok: boolean; error?: string } & Record<string, unknown>;
    if (action === "connect" && typeof input.connectorId === "string") result = await connectCatalogConnector(repo(), ctx, { connectorId: input.connectorId, token: input.token }, deps);
    else if (action === "connect_custom") result = await connectCustomServer(repo(), ctx, { url: input.url, title: input.title, token: input.token }, deps);
    else if (action === "disconnect" && typeof input.serverId === "string") result = await disconnectServer(repo(), ctx, input.serverId, deps);
    else if (action === "set_mode" && typeof input.key === "string") result = await setConnectorMode(repo(), ctx, { key: input.key, mode: input.mode }, deps);
    else if (action === "tool_rule" && typeof input.serverId === "string") result = await setToolRule(repo(), ctx, { serverId: input.serverId, tool: input.tool, rule: input.rule }, deps);
    else if (action === "decline" && typeof input.connectorId === "string") result = await declineRequest(repo(), ctx, { connectorId: input.connectorId, note: input.note }, deps);
    else if (action === "request" && typeof input.connectorId === "string") result = await requestConnector(repo(), ctx, { connectorId: input.connectorId, note: input.note }, deps);
    else return { status: 400, body: { ok: false, error: "invalid_payload" } };
    if (result.ok) { const { ok: _ok, ...data } = result; void _ok; return { status: 200, body: { ok: true, data } }; }
    const detail = typeof result.detail === "string" ? result.detail : null;
    return { status: statusFor(result.error), body: { ok: false, error: result.error, ...(detail && (result.error === "token_refused" || result.error?.startsWith("check_")) ? { message: `The service didn't accept the connection: ${detail}` } : {}) } };
  } catch { return { status: 503, body: { ok: false, error: "connectors_unavailable" } }; }
}
