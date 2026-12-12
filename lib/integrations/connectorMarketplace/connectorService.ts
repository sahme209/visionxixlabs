/**
 * Connector marketplace I/O: what a workspace has connected, connecting (token or OAuth),
 * disconnecting, admin modes, member requests and the OAuth callback. Routes call these; the
 * pure rules live in catalog.ts, connectorPolicy.ts and connectorCredentials.ts.
 *
 * Owners and admins connect, disconnect and set modes. Members can browse and ask an admin to add
 * a connector. Every change is written to the audit log.
 */
import "server-only";
import { checkMcpServer, type McpCheckResult } from "@/lib/integrations/mcp/mcpConnectionCheck";
import { CONNECTOR_CATALOG, findConnector, type ConnectorCatalogEntry } from "./catalog";
import type { ConnectorActivity } from "./connectorActivity";
import { DEFAULT_CONNECTOR_MODE, approvedAfterCheck, connectorPolicyKey, defaultModeFor, isConnectorMode, isToolRule, toolRuleOf, type ConnectorMode, type ToolRule } from "./connectorPolicy";
import {
  authorizationHeader, connectorOAuthRedirectUrl, finishConnectorOAuth, hashState, normalizeToken, oauthNeedsRefresh, openCredential,
  refreshConnectorOAuth, sealCredential, startConnectorOAuth, type StoredCredential,
} from "./connectorCredentials";

export const MAX_CONNECTED_SERVERS = 50;

export interface ServerRow {
  id: string; organizationId?: string; registryName: string; title: string; remoteUrl: string; transport: string; enabled: boolean;
  catalogId: string | null; authKind: string; credentialCiphertext: string | null; credentialSetAt: Date | null;
  lastCheckAt: Date | null; lastCheckOutcome: string | null; lastCheckDetail: string | null;
  toolNames: string[]; allowedTools: string[]; readOnlyTools: string[]; askTools?: string[]; createdAt: Date;
}
export interface PolicyRow { connectorKey: string; mode: string; requestedByUserId: string | null; requestedAt: Date | null; requestNote: string | null; requestDeclinedAt?: Date | null; requestDeclineNote?: string | null }

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface ConnectorRepo {
  workspaceMcpServer: {
    findMany(args: any): Promise<ServerRow[]>;
    findFirst(args: any): Promise<ServerRow | null>;
    count(args: any): Promise<number>;
    create(args: any): Promise<ServerRow>;
    updateMany(args: any): Promise<{ count: number }>;
    deleteMany(args: any): Promise<{ count: number }>;
  };
  workspaceConnectorPolicy: {
    findMany(args: any): Promise<PolicyRow[]>;
    findFirst(args: any): Promise<PolicyRow | null>;
    upsert(args: any): Promise<PolicyRow>;
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export type AuditFn = (kind: "connector.connect" | "connector.disconnect" | "connector.policy_update" | "connector.request", entityRef: string, detail: Record<string, unknown>, outcome?: "success" | "failure") => Promise<void>;
export interface ActorContext { organizationId: string; userId: string; canManage: boolean }
export interface ServiceDeps { check?: typeof checkMcpServer; startOAuth?: typeof startConnectorOAuth; finishOAuth?: typeof finishConnectorOAuth; refreshOAuth?: typeof refreshConnectorOAuth; redirectUrl?: string; audit: AuditFn;
  /** Emails one member of the workspace (the person who asked for a connector). Best-effort. */
  notify?: (organizationId: string, userId: string, subject: string, text: string) => Promise<void>;
}

const serverSelect = {
  id: true, organizationId: true, registryName: true, title: true, remoteUrl: true, transport: true, enabled: true, catalogId: true, authKind: true,
  credentialCiphertext: true, credentialSetAt: true, lastCheckAt: true, lastCheckOutcome: true, lastCheckDetail: true,
  toolNames: true, allowedTools: true, readOnlyTools: true, askTools: true, createdAt: true,
} as const;

export type ConnectorState = "not_connected" | "connected" | "needs_reconnect" | "pending_sign_in" | "blocked";
/** One tool a connected server lists, with whether it only reads and the admin's rule for it. */
export interface ToolView { name: string; readOnly: boolean; rule: ToolRule }
const MAX_TOOL_VIEWS = 200;
export interface ConnectorView {
  id: string; name: string; publisher: string; category: string; status: string; auth: string; summary: string;
  connection: ConnectorCatalogEntry["connection"];
  state: ConnectorState; mode: ConnectorMode; serverId: string | null; toolCount: number; readOnlyToolCount: number;
  lastCheck: { at: string | null; outcome: string | null; detail: string | null } | null;
  tools: ToolView[];
  /** What the Agent did through it in the last 7 days; null when nothing ran. */
  activity: ConnectorActivity | null;
  request: { at: string; note: string | null; byYou: boolean } | null;
  /** The last request an admin declined, while nobody has asked again. */
  declined: { at: string; note: string | null; byYou: boolean } | null;
}
export interface CustomServerView { id: string; key: string; title: string; host: string; state: ConnectorState; mode: ConnectorMode; toolCount: number; readOnlyToolCount: number; authKind: string; lastCheck: ConnectorView["lastCheck"]; tools: ToolView[]; activity: ConnectorActivity | null }

function rowState(row: ServerRow | undefined, mode: ConnectorMode): ConnectorState {
  if (mode === "blocked") return "blocked";
  if (!row) return "not_connected";
  if (row.lastCheckOutcome === "pending_sign_in") return "pending_sign_in";
  return row.enabled && row.lastCheckOutcome === "ok" ? "connected" : "needs_reconnect";
}
const toolViews = (row: ServerRow | undefined): ToolView[] => row ? row.toolNames.slice(0, MAX_TOOL_VIEWS).map((name) => ({ name, readOnly: row.readOnlyTools.includes(name), rule: toolRuleOf(row, name) })) : [];
const lastCheck = (row: ServerRow | undefined) => row ? { at: row.lastCheckAt?.toISOString() ?? null, outcome: row.lastCheckOutcome, detail: row.lastCheckDetail } : null;
const policyMode = (p: PolicyRow | undefined, fallback: ConnectorMode = DEFAULT_CONNECTOR_MODE): ConnectorMode => (p && isConnectorMode(p.mode) ? p.mode : fallback);

/** The full marketplace for one workspace: every catalog entry with its state, plus custom servers. */
export async function listWorkspaceConnectors(repo: ConnectorRepo, ctx: ActorContext, activity: ReadonlyMap<string, ConnectorActivity> = new Map()): Promise<{ connectors: ConnectorView[]; custom: CustomServerView[] }> {
  const [rows, policies] = await Promise.all([
    repo.workspaceMcpServer.findMany({ where: { organizationId: ctx.organizationId }, select: serverSelect, take: MAX_CONNECTED_SERVERS, orderBy: { createdAt: "asc" } }),
    repo.workspaceConnectorPolicy.findMany({ where: { organizationId: ctx.organizationId }, take: 500 }),
  ]);
  const byCatalog = new Map(rows.filter((r) => r.catalogId).map((r) => [r.catalogId as string, r]));
  const byKey = new Map(policies.map((p) => [p.connectorKey, p]));
  const connectors = CONNECTOR_CATALOG.map((entry): ConnectorView => {
    const row = byCatalog.get(entry.id), policy = byKey.get(entry.id), mode = policyMode(policy);
    return {
      id: entry.id, name: entry.name, publisher: entry.publisher, category: entry.category, status: entry.status, auth: entry.auth, summary: entry.summary, connection: entry.connection,
      state: rowState(row, mode), mode, serverId: row?.id ?? null, toolCount: row?.toolNames.length ?? 0, readOnlyToolCount: row?.readOnlyTools.length ?? 0, lastCheck: lastCheck(row), tools: toolViews(row), activity: row ? activity.get(row.registryName) ?? null : null,
      request: policy?.requestedAt ? { at: policy.requestedAt.toISOString(), note: policy.requestNote, byYou: policy.requestedByUserId === ctx.userId } : null,
      declined: !policy?.requestedAt && policy?.requestDeclinedAt ? { at: policy.requestDeclinedAt.toISOString(), note: policy.requestDeclineNote ?? null, byYou: policy.requestedByUserId === ctx.userId } : null,
    };
  });
  const custom = rows.filter((r) => !r.catalogId).map((r): CustomServerView => {
    const key = connectorPolicyKey(r), mode = policyMode(byKey.get(key), defaultModeFor(r));
    let host = ""; try { host = new URL(r.remoteUrl).host; } catch { /* stored URLs are validated on write */ }
    return { id: r.id, key, title: r.title, host, state: rowState(r, mode), mode, toolCount: r.toolNames.length, readOnlyToolCount: r.readOnlyTools.length, authKind: r.authKind, lastCheck: lastCheck(r), tools: toolViews(r), activity: activity.get(r.registryName) ?? null };
  });
  return { connectors, custom };
}

export type ConnectResult =
  | { ok: true; status: "connected"; serverId: string; tools: number; readOnlyTools: number }
  | { ok: true; status: "sign_in"; serverId: string; authorizationUrl: string }
  | { ok: true; status: "token_required"; serverId: string | null; detail: string }
  | { ok: false; error: string; detail?: string };

async function modeFor(repo: ConnectorRepo, organizationId: string, key: string): Promise<ConnectorMode> {
  return policyMode((await repo.workspaceConnectorPolicy.findFirst({ where: { organizationId, connectorKey: key } })) ?? undefined);
}

/** Saves a check result. A passing check enables the server and approves its listed tools, except ones an admin switched off. */
async function storeCheck(repo: ConnectorRepo, ctx: ActorContext, row: ServerRow, result: McpCheckResult, credential: StoredCredential | null, authKind: string) {
  const ok = result.outcome === "ok";
  await repo.workspaceMcpServer.updateMany({
    where: { id: row.id, organizationId: ctx.organizationId },
    data: {
      lastCheckAt: new Date(), lastCheckOutcome: result.outcome, lastCheckDetail: result.detail.slice(0, 300), toolNames: result.tools,
      readOnlyTools: result.readOnlyTools ?? [], enabled: ok, authKind,
      ...(ok ? { allowedTools: approvedAfterCheck(row, result.tools), askTools: (row.askTools ?? []).filter((t) => result.tools.includes(t)) } : {}),
      ...(credential ? { credentialCiphertext: await sealCredential(ctx.organizationId, row.id, credential), credentialSetAt: new Date() } : {}),
      oauthStateHash: null,
    },
  });
}

/**
 * Checks a server again with the sign-in already saved for it (refreshing an OAuth token that is about to
 * expire) and stores the result, keeping the admin's per-tool rules. Used by "Check again" and by the
 * scheduled re-check. Returns null when the server has no saved sign-in to check with.
 */
export async function recheckServer(repo: ConnectorRepo, organizationId: string, row: ServerRow, deps: Pick<ServiceDeps, "check" | "refreshOAuth" | "redirectUrl">): Promise<McpCheckResult | null> {
  const check = deps.check ?? checkMcpServer;
  const ctx: ActorContext = { organizationId, userId: "system", canManage: true };
  let credential = await openCredential(organizationId, row.id, row.credentialCiphertext);
  if (row.credentialCiphertext && !credential) return null;
  if (credential && oauthNeedsRefresh(credential)) {
    const refreshed = await (deps.refreshOAuth ?? refreshConnectorOAuth)({ serverUrl: row.remoteUrl, redirectUrl: deps.redirectUrl ?? connectorOAuthRedirectUrl(), credential });
    if (!refreshed) {
      const expired: McpCheckResult = { outcome: "needs_credentials", detail: "The sign-in expired and couldn't be renewed.", serverName: null, tools: row.toolNames };
      await repo.workspaceMcpServer.updateMany({ where: { id: row.id, organizationId }, data: { lastCheckAt: new Date(), lastCheckOutcome: expired.outcome, lastCheckDetail: expired.detail, enabled: false } });
      return expired;
    }
    credential = refreshed;
  }
  const authorization = credential ? authorizationHeader(credential) : null;
  if (credential && !authorization) return null;
  const result = await check(row.remoteUrl, authorization ? { authorization } : {});
  if (result.outcome === "ok") await storeCheck(repo, ctx, row, result, credential, row.authKind);
  else await repo.workspaceMcpServer.updateMany({ where: { id: row.id, organizationId }, data: { lastCheckAt: new Date(), lastCheckOutcome: result.outcome, lastCheckDetail: result.detail.slice(0, 300), enabled: false } });
  return result;
}

/**
 * Connects one server. `needsCredential` is set for catalog services that sign in with an account: some
 * of them list their tools to anyone but refuse every call without one, so a check that passes without
 * a credential must not count as connected for them.
 */
async function connectRow(repo: ConnectorRepo, ctx: ActorContext, row: ServerRow, tokenInput: unknown, deps: ServiceDeps, auditRef: Record<string, unknown>, needsCredential = false): Promise<ConnectResult> {
  const check = deps.check ?? checkMcpServer;
  if (tokenInput !== undefined && tokenInput !== null && tokenInput !== "") {
    const token = normalizeToken(tokenInput);
    if (!token) return { ok: false, error: "token_invalid" };
    const credential: StoredCredential = { kind: "token", token };
    const result = await check(row.remoteUrl, { authorization: authorizationHeader(credential) ?? undefined });
    if (result.outcome !== "ok") {
      await deps.audit("connector.connect", `workspace_mcp_server:${row.id}`, { ...auditRef, method: "token", outcome: result.outcome }, "failure");
      return { ok: false, error: result.outcome === "needs_credentials" ? "token_refused" : `check_${result.outcome}`, detail: result.detail };
    }
    await storeCheck(repo, ctx, row, result, credential, "token");
    await deps.audit("connector.connect", `workspace_mcp_server:${row.id}`, { ...auditRef, method: "token", tools: result.tools.length });
    return { ok: true, status: "connected", serverId: row.id, tools: result.tools.length, readOnlyTools: result.readOnlyTools?.length ?? 0 };
  }
  // "Check again" on a server with a saved sign-in: check with it before asking for a new one.
  if (row.credentialCiphertext && row.lastCheckOutcome !== "pending_sign_in") {
    const again = await recheckServer(repo, ctx.organizationId, row, deps);
    if (again?.outcome === "ok") {
      await deps.audit("connector.connect", `workspace_mcp_server:${row.id}`, { ...auditRef, method: "saved_sign_in", tools: again.tools.length });
      return { ok: true, status: "connected", serverId: row.id, tools: again.tools.length, readOnlyTools: again.readOnlyTools?.length ?? 0 };
    }
    // Refresh the row so the steps below see the stored outcome, then fall through to a new sign-in.
    row = (await repo.workspaceMcpServer.findFirst({ where: { id: row.id, organizationId: ctx.organizationId }, select: serverSelect })) ?? row;
  }
  const first = await check(row.remoteUrl);
  if (first.outcome === "ok" && !needsCredential) {
    await storeCheck(repo, ctx, row, first, null, "none");
    await repo.workspaceMcpServer.updateMany({ where: { id: row.id, organizationId: ctx.organizationId }, data: { credentialCiphertext: null, credentialSetAt: null } });
    await deps.audit("connector.connect", `workspace_mcp_server:${row.id}`, { ...auditRef, method: "none", tools: first.tools.length });
    return { ok: true, status: "connected", serverId: row.id, tools: first.tools.length, readOnlyTools: first.readOnlyTools?.length ?? 0 };
  }
  if (first.outcome !== "needs_credentials" && first.outcome !== "ok") {
    await storeCheck(repo, ctx, row, first, null, row.authKind);
    return { ok: false, error: `check_${first.outcome}`, detail: first.detail };
  }
  const previous = await openCredential(ctx.organizationId, row.id, row.credentialCiphertext);
  const started = await (deps.startOAuth ?? startConnectorOAuth)({ serverUrl: row.remoteUrl, redirectUrl: deps.redirectUrl ?? connectorOAuthRedirectUrl(), previous });
  if (!started.ok) {
    await repo.workspaceMcpServer.updateMany({ where: { id: row.id, organizationId: ctx.organizationId }, data: { lastCheckAt: new Date(), lastCheckOutcome: "needs_credentials", lastCheckDetail: "This server needs an API token.", enabled: false } });
    return { ok: true, status: "token_required", serverId: row.id, detail: "This server doesn't offer sign-in through V19. Paste an API token from the service to connect." };
  }
  await repo.workspaceMcpServer.updateMany({
    where: { id: row.id, organizationId: ctx.organizationId },
    data: { oauthStateHash: started.stateHash, credentialCiphertext: await sealCredential(ctx.organizationId, row.id, started.credential), lastCheckAt: new Date(), lastCheckOutcome: "pending_sign_in", lastCheckDetail: "Waiting for sign-in in the browser.", enabled: false, authKind: "oauth" },
  });
  await deps.audit("connector.connect", `workspace_mcp_server:${row.id}`, { ...auditRef, method: "oauth", step: "sign_in_started", host: new URL(started.authorizationUrl).host });
  return { ok: true, status: "sign_in", serverId: row.id, authorizationUrl: started.authorizationUrl };
}

/** Connects a catalog connector (creates the workspace row on first use). Admins only. */
export async function connectCatalogConnector(repo: ConnectorRepo, ctx: ActorContext, input: { connectorId: string; token?: unknown }, deps: ServiceDeps): Promise<ConnectResult> {
  if (!ctx.canManage) return { ok: false, error: "workspace_admin_required" };
  const entry = findConnector(input.connectorId);
  if (!entry) return { ok: false, error: "connector_unknown" };
  if (entry.connection.kind !== "remote") return { ok: false, error: entry.connection.kind === "via" ? "connect_via_other" : entry.connection.kind === "native" ? "connect_in_v19" : "runs_on_your_computer" };
  if ((await modeFor(repo, ctx.organizationId, entry.id)) === "blocked") return { ok: false, error: "connector_blocked" };
  let row = await repo.workspaceMcpServer.findFirst({ where: { organizationId: ctx.organizationId, catalogId: entry.id }, select: serverSelect });
  if (!row) {
    if ((await repo.workspaceMcpServer.count({ where: { organizationId: ctx.organizationId } })) >= MAX_CONNECTED_SERVERS) return { ok: false, error: "connector_limit_reached" };
    row = await repo.workspaceMcpServer.create({ data: { organizationId: ctx.organizationId, registryName: `catalog/${entry.id}`, title: entry.name, version: null, remoteUrl: entry.connection.url, transport: "streamable-http", enabled: false, catalogId: entry.id, authKind: entry.auth, addedByUserId: ctx.userId }, select: serverSelect });
  }
  const result = await connectRow(repo, ctx, row, input.token, deps, { connector: entry.id }, entry.auth !== "none");
  if (result.ok && result.status === "connected") await fulfilRequest(repo, ctx.organizationId, entry, deps).catch(() => {});
  return result;
}

function customRegistryName(url: URL): string {
  const path = url.pathname.replace(/\/+$/, "");
  return `custom/${url.host}${path}`.replace(/[^A-Za-z0-9._/-]/g, "-").slice(0, 200);
}

/** Adds any hosted MCP server by its https address (and token, if it needs one). Admins only. */
export async function connectCustomServer(repo: ConnectorRepo, ctx: ActorContext, input: { url: unknown; title?: unknown; token?: unknown }, deps: ServiceDeps): Promise<ConnectResult> {
  if (!ctx.canManage) return { ok: false, error: "workspace_admin_required" };
  let url: URL;
  try { url = new URL(String(input.url ?? "").trim()); } catch { return { ok: false, error: "url_invalid" }; }
  if (url.protocol !== "https:" || url.username || url.password || url.hash || String(input.url).length > 2048 || url.href.includes("{")) return { ok: false, error: "url_invalid" };
  const registryName = customRegistryName(url);
  if ((await modeFor(repo, ctx.organizationId, `mcp:${registryName}`)) === "blocked") return { ok: false, error: "connector_blocked" };
  const title = typeof input.title === "string" && input.title.trim() ? input.title.trim().replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 120) : url.host;
  let row = await repo.workspaceMcpServer.findFirst({ where: { organizationId: ctx.organizationId, registryName }, select: serverSelect });
  if (!row) {
    if ((await repo.workspaceMcpServer.count({ where: { organizationId: ctx.organizationId } })) >= MAX_CONNECTED_SERVERS) return { ok: false, error: "connector_limit_reached" };
    row = await repo.workspaceMcpServer.create({ data: { organizationId: ctx.organizationId, registryName, title, version: null, remoteUrl: url.toString(), transport: "streamable-http", enabled: false, catalogId: null, authKind: "none", addedByUserId: ctx.userId }, select: serverSelect });
  }
  return connectRow(repo, ctx, row, input.token, deps, { custom: url.host });
}

/** Removes a connection and its stored sign-in. Admins only. */
export async function disconnectServer(repo: ConnectorRepo, ctx: ActorContext, serverId: string, deps: ServiceDeps): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!ctx.canManage) return { ok: false, error: "workspace_admin_required" };
  const r = await repo.workspaceMcpServer.deleteMany({ where: { id: serverId, organizationId: ctx.organizationId } });
  if (r.count !== 1) return { ok: false, error: "connector_not_found" };
  await deps.audit("connector.disconnect", `workspace_mcp_server:${serverId}`, {});
  return { ok: true };
}

/** Sets what the Agent may do with a connector. "blocked" also switches off an existing connection. */
export async function setConnectorMode(repo: ConnectorRepo, ctx: ActorContext, input: { key: string; mode: unknown }, deps: ServiceDeps): Promise<{ ok: true; mode: ConnectorMode } | { ok: false; error: string }> {
  if (!ctx.canManage) return { ok: false, error: "workspace_admin_required" };
  if (!isConnectorMode(input.mode)) return { ok: false, error: "mode_invalid" };
  const key = input.key;
  const catalog = findConnector(key);
  if (!catalog && !/^mcp:[A-Za-z0-9._/-]{1,200}$/.test(key)) return { ok: false, error: "connector_unknown" };
  const mode = input.mode;
  await repo.workspaceConnectorPolicy.upsert({
    where: { organizationId_connectorKey: { organizationId: ctx.organizationId, connectorKey: key } },
    create: { organizationId: ctx.organizationId, connectorKey: key, mode, updatedByUserId: ctx.userId },
    update: { mode, updatedByUserId: ctx.userId, ...(mode === "blocked" ? { requestedAt: null, requestedByUserId: null, requestNote: null } : {}) },
  });
  if (mode === "blocked") {
    const where = catalog ? { organizationId: ctx.organizationId, catalogId: key } : { organizationId: ctx.organizationId, registryName: key.slice(4), catalogId: null };
    await repo.workspaceMcpServer.updateMany({ where, data: { enabled: false } });
  }
  await deps.audit("connector.policy_update", `connector:${key}`, { mode });
  return { ok: true, mode };
}

/**
 * Sets one tool's rule on a connected server: "on" follows the connector's mode, "ask" makes every call
 * wait for a person, "off" stops the Agent calling it. Owners and admins only; audited.
 */
export async function setToolRule(repo: ConnectorRepo, ctx: ActorContext, input: { serverId: string; tool: unknown; rule: unknown }, deps: ServiceDeps): Promise<{ ok: true; tool: string; rule: ToolRule } | { ok: false; error: string }> {
  if (!ctx.canManage) return { ok: false, error: "workspace_admin_required" };
  if (!isToolRule(input.rule)) return { ok: false, error: "rule_invalid" };
  if (typeof input.tool !== "string" || !input.tool || input.tool.length > 120) return { ok: false, error: "tool_unknown" };
  const row = await repo.workspaceMcpServer.findFirst({ where: { id: input.serverId, organizationId: ctx.organizationId }, select: serverSelect });
  if (!row) return { ok: false, error: "connector_not_found" };
  const tool = input.tool, rule = input.rule;
  if (!row.toolNames.includes(tool)) return { ok: false, error: "tool_unknown" };
  // Keep the order of tools that don't change; a tool switched back on goes at the end.
  const withTool = (list: string[], include: boolean) => (include ? (list.includes(tool) ? list : [...list, tool]) : list.filter((t) => t !== tool));
  const allowed = withTool(row.allowedTools, rule !== "off"), ask = withTool(row.askTools ?? [], rule === "ask");
  await repo.workspaceMcpServer.updateMany({ where: { id: row.id, organizationId: ctx.organizationId }, data: { allowedTools: allowed, askTools: ask } });
  await deps.audit("connector.policy_update", `workspace_mcp_server:${row.id}`, { tool, rule });
  return { ok: true, tool, rule };
}

/** A member asks an admin to add a connector. Recorded once per connector until handled. */
export async function requestConnector(repo: ConnectorRepo, ctx: ActorContext, input: { connectorId: string; note?: unknown }, deps: ServiceDeps): Promise<{ ok: true } | { ok: false; error: string }> {
  const entry = findConnector(input.connectorId);
  if (!entry) return { ok: false, error: "connector_unknown" };
  const existing = await repo.workspaceConnectorPolicy.findFirst({ where: { organizationId: ctx.organizationId, connectorKey: entry.id } });
  if (existing?.mode === "blocked") return { ok: false, error: "connector_blocked" };
  const note = typeof input.note === "string" ? input.note.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 280) || null : null;
  await repo.workspaceConnectorPolicy.upsert({
    where: { organizationId_connectorKey: { organizationId: ctx.organizationId, connectorKey: entry.id } },
    create: { organizationId: ctx.organizationId, connectorKey: entry.id, mode: DEFAULT_CONNECTOR_MODE, requestedByUserId: ctx.userId, requestedAt: new Date(), requestNote: note },
    update: { requestedByUserId: ctx.userId, requestedAt: new Date(), requestNote: note, requestDeclinedAt: null, requestDeclineNote: null },
  });
  await deps.audit("connector.request", `connector:${entry.id}`, { connector: entry.id, hasNote: note !== null });
  return { ok: true };
}

const cleanNote = (value: unknown) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 280) || null : null);

/** An owner or admin declines a member's open request, with an optional note the requester sees and gets by email. */
export async function declineRequest(repo: ConnectorRepo, ctx: ActorContext, input: { connectorId: string; note?: unknown }, deps: ServiceDeps): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!ctx.canManage) return { ok: false, error: "workspace_admin_required" };
  const entry = findConnector(input.connectorId);
  if (!entry) return { ok: false, error: "connector_unknown" };
  const policy = await repo.workspaceConnectorPolicy.findFirst({ where: { organizationId: ctx.organizationId, connectorKey: entry.id } });
  if (!policy?.requestedAt) return { ok: false, error: "request_not_found" };
  const note = cleanNote(input.note);
  await repo.workspaceConnectorPolicy.upsert({
    where: { organizationId_connectorKey: { organizationId: ctx.organizationId, connectorKey: entry.id } },
    create: { organizationId: ctx.organizationId, connectorKey: entry.id, mode: policy.mode },
    update: { requestedAt: null, requestNote: null, requestDeclinedAt: new Date(), requestDeclineNote: note, updatedByUserId: ctx.userId },
  });
  await deps.audit("connector.request", `connector:${entry.id}`, { connector: entry.id, decision: "declined", hasNote: note !== null });
  if (policy.requestedByUserId && deps.notify) {
    await deps.notify(ctx.organizationId, policy.requestedByUserId, `Your request for ${entry.name} was declined`, `An owner or admin declined your request to connect ${entry.name} for the V19 Agent.${note ? `\n\nTheir note: ${note}` : ""}\n\nYou can ask again from Apps & Skills → Connectors.`).catch(() => {});
  }
  return { ok: true };
}

/** After an admin connects a requested connector: close the request and tell the person who asked. */
async function fulfilRequest(repo: ConnectorRepo, organizationId: string, entry: ConnectorCatalogEntry, deps: Pick<ServiceDeps, "audit" | "notify">): Promise<void> {
  const policy = await repo.workspaceConnectorPolicy.findFirst({ where: { organizationId, connectorKey: entry.id } });
  if (!policy?.requestedAt) return;
  await repo.workspaceConnectorPolicy.upsert({
    where: { organizationId_connectorKey: { organizationId, connectorKey: entry.id } },
    create: { organizationId, connectorKey: entry.id, mode: policy.mode },
    update: { requestedAt: null, requestNote: null, requestDeclinedAt: null, requestDeclineNote: null },
  });
  await deps.audit("connector.request", `connector:${entry.id}`, { connector: entry.id, decision: "connected" });
  if (policy.requestedByUserId && deps.notify) {
    await deps.notify(organizationId, policy.requestedByUserId, `${entry.name} is connected`, `An owner or admin connected ${entry.name}, which you asked for. The V19 Agent can use it within the rule they set.`).catch(() => {});
  }
}

/** Completes a browser sign-in. Found only by the hash of its unguessable state; expires after 10 minutes. */
export async function completeOAuthCallback(repo: ConnectorRepo, input: { state: string; code: string }, deps: Omit<ServiceDeps, "audit"> & { audit: (organizationId: string, serverId: string, detail: Record<string, unknown>, outcome: "success" | "failure") => Promise<void> }): Promise<{ ok: true; title: string } | { ok: false; error: string }> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(input.state)) return { ok: false, error: "oauth_state_invalid" };
  const row = await repo.workspaceMcpServer.findFirst({ where: { oauthStateHash: hashState(input.state) }, select: serverSelect });
  if (!row?.organizationId) return { ok: false, error: "oauth_state_unknown" };
  const ctx: ActorContext = { organizationId: row.organizationId, userId: "oauth-callback", canManage: true };
  // One use only: clear the state before anything else can fail.
  await repo.workspaceMcpServer.updateMany({ where: { id: row.id, organizationId: row.organizationId }, data: { oauthStateHash: null } });
  const redirectUrl = deps.redirectUrl ?? connectorOAuthRedirectUrl();
  const finished = await (deps.finishOAuth ?? finishConnectorOAuth)({ serverUrl: row.remoteUrl, redirectUrl, code: input.code, credential: await openCredential(row.organizationId, row.id, row.credentialCiphertext) });
  if (!finished.ok) {
    await repo.workspaceMcpServer.updateMany({ where: { id: row.id, organizationId: row.organizationId }, data: { lastCheckAt: new Date(), lastCheckOutcome: "needs_credentials", lastCheckDetail: "Sign-in didn't finish. Connect again.", enabled: false } });
    await deps.audit(row.organizationId, row.id, { step: "sign_in_finished", error: finished.error }, "failure");
    return { ok: false, error: finished.error };
  }
  const result = await (deps.check ?? checkMcpServer)(row.remoteUrl, { authorization: authorizationHeader(finished.credential) ?? undefined });
  await storeCheck(repo, ctx, row, result, finished.credential, "oauth");
  await deps.audit(row.organizationId, row.id, { step: "sign_in_finished", outcome: result.outcome, tools: result.tools.length }, result.outcome === "ok" ? "success" : "failure");
  const entry = row.catalogId ? findConnector(row.catalogId) : undefined, orgId = row.organizationId;
  if (result.outcome === "ok" && entry) {
    await fulfilRequest(repo, orgId, entry, { notify: deps.notify, audit: async (_kind, _ref, detail) => deps.audit(orgId, row.id, { step: "request_closed", ...detail }, "success") }).catch(() => {});
  }
  return result.outcome === "ok" ? { ok: true, title: row.title } : { ok: false, error: `check_${result.outcome}` };
}
