/**
 * Lets a workspace's agents use tools on hosted MCP servers the workspace added and approved
 * (plugins at scale, layer 3). Rules, all enforced here at call time:
 * - the server must belong to the workspace, be enabled, and use streamable HTTP;
 * - the tool must be one an owner or admin approved for agents (allowedTools);
 * - arguments are a JSON object of at most 4 KB with no secrets or credentials in them;
 * - the call goes only to the stored https address, after the host resolves to public addresses,
 *   with no cookies or credentials, no redirects, 20 seconds and 1 MB at most;
 * - only text content comes back, truncated to 8,000 characters and labelled untrusted;
 * - the connector's admin mode, and any per-tool "Ask" rule, decides whether the call runs now, needs a person's approval first
 *   (request_connector_action), or is blocked (connectorPolicy.ts);
 * - a connector's saved sign-in (token or OAuth, refreshed when it expires) is sent only to its own
 *   stored address, and every call is written to the audit log before it is made.
 */
import "server-only";
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { isNonPublicAddress } from "./mcpConnectionCheck";
import { decideToolCall, defaultModeFor, connectorPolicyKey, isConnectorMode, CONNECTOR_MODE_LABELS, type ConnectorMode } from "@/lib/integrations/connectorMarketplace/connectorPolicy";
import { authorizationHeader, connectorOAuthRedirectUrl, oauthNeedsRefresh, openCredential, refreshConnectorOAuth, sealCredential } from "@/lib/integrations/connectorMarketplace/connectorCredentials";

const MAX_ARGS_BYTES = 4_096;
const MAX_RESPONSE_BYTES = 1_048_576;
const MAX_TEXT = 8_000;
const DEADLINE_MS = 20_000;
const SECRET = /(?:-----BEGIN|authorization\s*:|bearer\s+|(?:sk|rk|pk)_(?:live|test)_|gh[pousr]_[A-Za-z0-9]|github_pat_|AKIA[A-Z0-9]{8}|xox[baprs]-|password\s*["']?\s*[=:]|client_secret|api[_-]?key\s*["']?\s*[=:])/i;

export interface McpServerRow {
  id?: string; registryName: string; title: string; remoteUrl: string; transport: string; enabled: boolean; toolNames: string[]; allowedTools: string[];
  catalogId?: string | null; authKind?: string; credentialCiphertext?: string | null; readOnlyTools?: string[]; askTools?: string[];
}
export interface WorkspaceMcpRepo {
  workspaceMcpServer: {
    findMany(args: { where: { organizationId: string; enabled?: boolean }; select: Record<string, true>; take: number }): Promise<McpServerRow[]>;
    updateMany?(args: { where: { id: string; organizationId: string }; data: Record<string, unknown> }): Promise<{ count: number }>;
  };
  workspaceConnectorPolicy?: { findMany(args: { where: { organizationId: string }; select: { connectorKey: true; mode: true }; take: number }): Promise<Array<{ connectorKey: string; mode: string }>> };
}
export type McpCallResult = { ok: true; result: { kind: "third_party_tool_output"; untrusted: true; server: string; tool: string; text: string; truncated: boolean } } | { ok: false; error: string };

const select = { id: true, registryName: true, title: true, remoteUrl: true, transport: true, enabled: true, toolNames: true, allowedTools: true, catalogId: true, authKind: true, credentialCiphertext: true, readOnlyTools: true, askTools: true } as const;

async function modesFor(repo: WorkspaceMcpRepo, organizationId: string): Promise<Map<string, ConnectorMode>> {
  if (!repo.workspaceConnectorPolicy) return new Map();
  const rows = await repo.workspaceConnectorPolicy.findMany({ where: { organizationId }, select: { connectorKey: true, mode: true }, take: 500 });
  return new Map(rows.flatMap((r) => (isConnectorMode(r.mode) ? [[r.connectorKey, r.mode] as const] : [])));
}
const modeOf = (modes: Map<string, ConnectorMode>, row: McpServerRow): ConnectorMode => modes.get(connectorPolicyKey(row)) ?? defaultModeFor(row);

/** Enabled servers, the tools agents may call on each, and whether each call runs now or needs approval. */
export async function listAgentMcpTools(repo: WorkspaceMcpRepo, organizationId: string): Promise<{ ok: true; result: { servers: Array<{ server: string; title: string; mode: string; tools: string[]; needsApproval: string[] }> } } | { ok: false; error: string }> {
  try {
    const [rows, modes] = await Promise.all([repo.workspaceMcpServer.findMany({ where: { organizationId, enabled: true }, select, take: 50 }), modesFor(repo, organizationId)]);
    return { ok: true, result: { servers: rows.flatMap((r) => {
      const mode = modeOf(modes, r);
      if (mode === "blocked") return [];
      const tools = r.allowedTools.filter((t) => r.toolNames.includes(t));
      const needsApproval = tools.filter((tool) => decideToolCall({ mode, tool, readOnlyTools: r.readOnlyTools ?? [], askTools: r.askTools }) === "needs_approval");
      return tools.length ? [{ server: r.registryName, title: r.title, mode: CONNECTOR_MODE_LABELS[mode].label, tools, needsApproval }] : [];
    }) } };
  } catch { return { ok: false, error: "mcp_servers_unavailable" }; }
}

/** Validates arguments: a plain object, small, and free of anything that looks like a secret. */
export function validMcpArguments(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  let text: string; try { text = JSON.stringify(value); } catch { return false; }
  return Buffer.byteLength(text) <= MAX_ARGS_BYTES && !SECRET.test(text);
}

type Lookup = (host: string) => Promise<Array<{ address: string }>>;
export interface CallDeps {
  lookup?: Lookup;
  connect?: (url: URL, fetchImpl: typeof fetch) => Promise<{ callTool: (name: string, args: Record<string, unknown>) => Promise<unknown>; close: () => Promise<void> }>;
  /** True only when a person approved this exact call (executeApprovedAction). */
  approved?: boolean;
  /** Writes the audit record. Called before the call (a failure refuses the call) and after it. */
  audit?: (phase: "attempt" | "result", detail: Record<string, unknown>, outcome: "success" | "failure") => Promise<void>;
  refreshOAuth?: typeof refreshConnectorOAuth;
}

async function defaultConnect(url: URL, fetchImpl: typeof fetch) {
  const client = new Client({ name: "v19-workspace-agent", version: "1.0.0" }, { capabilities: {} });
  const transport = new StreamableHTTPClientTransport(url, { requestInit: { redirect: "error", credentials: "omit", cache: "no-store" }, reconnectionOptions: { maxRetries: 0, maxReconnectionDelay: 1000, initialReconnectionDelay: 1000, reconnectionDelayGrowFactor: 1 }, fetch: fetchImpl });
  await client.connect(transport, { timeout: DEADLINE_MS });
  return { callTool: (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args }, undefined, { timeout: DEADLINE_MS, maxTotalTimeout: DEADLINE_MS }), close: () => client.close() };
}

/** A fetch that only reaches the one stored address, sends only the connector's own sign-in and bounds the body. */
function guardedFetch(endpoint: string, deadline: AbortSignal, authorization: string | null = null): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const target = String(input instanceof Request ? input.url : input);
    if (new URL(target).origin !== new URL(endpoint).origin) throw new Error("mcp_endpoint_changed");
    const headers = new Headers(init?.headers); headers.delete("authorization"); headers.delete("cookie");
    if (authorization) headers.set("authorization", authorization);
    const res = await fetch(target, { ...init, headers, redirect: "error", credentials: "omit", cache: "no-store", signal: AbortSignal.any([deadline, ...(init?.signal ? [init.signal] : [])]) });
    if (!res.body) return res;
    const reader = res.body.getReader(); let bytes = 0;
    return new Response(new ReadableStream({
      async pull(c) { const chunk = await reader.read(); if (chunk.done) { c.close(); return; } bytes += chunk.value.byteLength; if (bytes > MAX_RESPONSE_BYTES) { await reader.cancel(); c.error(new Error("mcp_response_too_large")); return; } c.enqueue(chunk.value); },
      cancel(reason) { return reader.cancel(reason); },
    }), { status: res.status, statusText: res.statusText, headers: res.headers });
  }) as typeof fetch;
}

export async function callWorkspaceMcpTool(repo: WorkspaceMcpRepo, organizationId: string, args: unknown, deps: CallDeps = {}): Promise<McpCallResult> {
  if (!args || typeof args !== "object" || Array.isArray(args)) return { ok: false, error: "invalid_mcp_call" };
  const { server, tool, arguments: toolArgs = {} } = args as { server?: unknown; tool?: unknown; arguments?: unknown };
  if (Object.keys(args).some((k) => !["server", "tool", "arguments"].includes(k)) || typeof server !== "string" || typeof tool !== "string" || server.length > 200 || tool.length > 120) return { ok: false, error: "invalid_mcp_call" };
  if (!validMcpArguments(toolArgs)) return { ok: false, error: "mcp_arguments_refused" };
  let row: McpServerRow | undefined; let modes: Map<string, ConnectorMode>;
  try {
    [row, modes] = await Promise.all([repo.workspaceMcpServer.findMany({ where: { organizationId }, select, take: 50 }).then((rows) => rows.find((r) => r.registryName === server)), modesFor(repo, organizationId)]);
  } catch { return { ok: false, error: "mcp_servers_unavailable" }; }
  if (!row || !row.enabled) return { ok: false, error: "mcp_server_not_enabled" };
  if (!row.allowedTools.includes(tool) || !row.toolNames.includes(tool)) return { ok: false, error: "mcp_tool_not_approved" };
  const decision = decideToolCall({ mode: modeOf(modes, row), tool, readOnlyTools: row.readOnlyTools ?? [], askTools: row.askTools });
  if (decision === "blocked") return { ok: false, error: "connector_blocked_by_admin" };
  if (decision === "needs_approval" && !deps.approved) return { ok: false, error: "connector_call_needs_approval: call request_connector_action with the same server, tool and arguments so a person can approve it" };
  if (row.transport !== "streamable-http") return { ok: false, error: "mcp_transport_unsupported" };
  let url: URL; try { url = new URL(row.remoteUrl); } catch { return { ok: false, error: "mcp_server_not_enabled" }; }
  if (url.protocol !== "https:" || url.username || url.password) return { ok: false, error: "mcp_server_not_enabled" };
  try {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const addrs = isIP(host) ? [{ address: host }] : await (deps.lookup ?? ((h: string) => dnsLookup(h, { all: true, verbatim: true })))(host);
    if (!addrs.length || addrs.some((a) => isNonPublicAddress(a.address))) return { ok: false, error: "mcp_server_address_refused" };
  } catch { return { ok: false, error: "mcp_server_unreachable" }; }
  let authorization: string | null = null;
  if (row.credentialCiphertext && row.id) {
    let credential = await openCredential(organizationId, row.id, row.credentialCiphertext);
    if (oauthNeedsRefresh(credential) && credential) {
      credential = await (deps.refreshOAuth ?? refreshConnectorOAuth)({ serverUrl: row.remoteUrl, redirectUrl: connectorOAuthRedirectUrl(), credential });
      if (!credential) return { ok: false, error: "connector_sign_in_expired: an admin needs to connect it again in Apps & Skills → Connectors" };
      try { await repo.workspaceMcpServer.updateMany?.({ where: { id: row.id, organizationId }, data: { credentialCiphertext: await sealCredential(organizationId, row.id, credential), credentialSetAt: new Date() } }); } catch { /* the refreshed token still works for this call */ }
    }
    authorization = authorizationHeader(credential);
    if (!authorization) return { ok: false, error: "connector_sign_in_expired: an admin needs to connect it again in Apps & Skills → Connectors" };
  }
  const auditDetail = { server: row.registryName, connector: row.catalogId ?? null, tool, approvedByPerson: deps.approved === true, argumentBytes: Buffer.byteLength(JSON.stringify(toolArgs)) };
  if (deps.audit) { try { await deps.audit("attempt", auditDetail, "success"); } catch { return { ok: false, error: "connector_audit_unavailable" }; } }
  const result = await runCall(row, url, tool, toolArgs as Record<string, unknown>, authorization, deps);
  if (deps.audit) { try { await deps.audit("result", { ...auditDetail, ...(result.ok ? { truncated: result.result.truncated } : { error: result.error }) }, result.ok ? "success" : "failure"); } catch { /* best-effort: the attempt is already recorded */ } }
  return result;
}

async function runCall(row: McpServerRow, url: URL, tool: string, toolArgs: Record<string, unknown>, authorization: string | null, deps: CallDeps): Promise<McpCallResult> {
  const deadline = AbortSignal.timeout(DEADLINE_MS);
  let session: Awaited<ReturnType<NonNullable<CallDeps["connect"]>>> | null = null;
  try {
    session = await (deps.connect ?? defaultConnect)(url, guardedFetch(url.toString(), deadline, authorization));
    const out = await session.callTool(tool, toolArgs) as { isError?: boolean; content?: Array<{ type?: string; text?: unknown }> };
    if (out?.isError) return { ok: false, error: "mcp_tool_failed" };
    const text = (Array.isArray(out?.content) ? out.content : []).filter((c) => c?.type === "text" && typeof c.text === "string").map((c) => c.text as string).join("\n");
    return { ok: true, result: { kind: "third_party_tool_output", untrusted: true, server: row.registryName, tool, text: text.slice(0, MAX_TEXT), truncated: text.length > MAX_TEXT } };
  } catch { return { ok: false, error: "mcp_server_unreachable" }; }
  finally { await session?.close().catch(() => undefined); }
}
