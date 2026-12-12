// @vitest-environment node
import { beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/security/customerKeyServer", async () => {
  const vault = await import("@/lib/security/credentialVault");
  return { encryptSecretValue: async (_o: string, v: string, c: string) => vault.encryptScopedCredential(v, c), decryptSecretValue: async (_o: string, v: string, c: string) => vault.decryptScopedCredential(v, c) };
});
vi.mock("server-only", () => ({}));
import { authorizationHeader, finishConnectorOAuth, hashState, normalizeToken, oauthNeedsRefresh, openCredential, sealCredential, startConnectorOAuth } from "../connectorCredentials";
import { completeOAuthCallback, connectCatalogConnector, connectCustomServer, disconnectServer, listWorkspaceConnectors, recheckServer, requestConnector, declineRequest, setConnectorMode, setToolRule, type ConnectorRepo, type PolicyRow, type ServerRow } from "../connectorService";
import { findConnectorForAgent } from "../agentConnectorFinder";
import type { McpCheckResult } from "@/lib/integrations/mcp/mcpConnectionCheck";

beforeAll(() => { process.env.CREDENTIAL_ENCRYPTION_KEY = "test-connector-key-0123456789abcdef0123456789"; });

function memoryRepo() {
  const servers: ServerRow[] = []; const policies: Array<PolicyRow & { organizationId: string }> = [];
  const match = (row: Record<string, unknown>, where: Record<string, unknown>) => Object.entries(where).every(([k, v]) => row[k] === v);
  const repo: ConnectorRepo = {
    workspaceMcpServer: {
      findMany: async ({ where }) => servers.filter((r) => match(r as never, where)),
      findFirst: async ({ where }) => servers.find((r) => match(r as never, where)) ?? null,
      count: async ({ where }) => servers.filter((r) => match(r as never, where)).length,
      create: async ({ data }) => { const row = { id: `srv_${servers.length + 1}`, credentialCiphertext: null, credentialSetAt: null, lastCheckAt: null, lastCheckOutcome: null, lastCheckDetail: null, toolNames: [], allowedTools: [], readOnlyTools: [], createdAt: new Date(), ...data } as ServerRow; servers.push(row); return row; },
      updateMany: async ({ where, data }) => { const rows = servers.filter((r) => match(r as never, where)); rows.forEach((r) => Object.assign(r, data)); return { count: rows.length }; },
      deleteMany: async ({ where }) => { const before = servers.length; for (let i = servers.length - 1; i >= 0; i--) if (match(servers[i] as never, where)) servers.splice(i, 1); return { count: before - servers.length }; },
    },
    workspaceConnectorPolicy: {
      findMany: async ({ where }) => policies.filter((p) => p.organizationId === where.organizationId),
      findFirst: async ({ where }) => policies.find((p) => p.organizationId === where.organizationId && p.connectorKey === where.connectorKey) ?? null,
      upsert: async ({ where, create, update }) => {
        const k = where.organizationId_connectorKey; const found = policies.find((p) => p.organizationId === k.organizationId && p.connectorKey === k.connectorKey);
        if (found) { Object.assign(found, update); return found; }
        const row = { requestedByUserId: null, requestedAt: null, requestNote: null, ...create }; policies.push(row); return row;
      },
    },
  };
  return { repo, servers, policies };
}
const admin = { organizationId: "org_1", userId: "u_admin", canManage: true };
const member = { organizationId: "org_1", userId: "u_member", canManage: false };
const ok = (tools = ["list_issues", "create_issue"]): McpCheckResult => ({ outcome: "ok", detail: "ok", serverName: "S", tools, readOnlyTools: ["list_issues"] });
const needsCreds: McpCheckResult = { outcome: "needs_credentials", detail: "auth", serverName: null, tools: [] };

describe("connector credentials", () => {
  it("seals to one workspace and server only, and never opens elsewhere", async () => {
    const sealed = await sealCredential("org_1", "srv_1", { kind: "token", token: "abcdefghijk" });
    expect(sealed).not.toContain("abcdefghijk");
    expect(await openCredential("org_1", "srv_1", sealed)).toEqual({ kind: "token", token: "abcdefghijk" });
    expect(await openCredential("org_2", "srv_1", sealed)).toBeNull();
    expect(await openCredential("org_1", "srv_2", sealed)).toBeNull();
  });
  it("normalizes pasted tokens and builds the header", () => {
    expect(normalizeToken("  Bearer lin_api_123456789 ")).toBe("lin_api_123456789");
    expect(normalizeToken("short")).toBeNull();
    expect(normalizeToken("has\nnewline-123456")).toBeNull();
    expect(authorizationHeader({ kind: "token", token: "abc12345" })).toBe("Bearer abc12345");
    expect(authorizationHeader({ kind: "oauth" })).toBeNull();
    expect(oauthNeedsRefresh({ kind: "oauth", tokens: { access_token: "a", token_type: "bearer", expires_in: 30, refresh_token: "r", obtainedAt: Date.now() } })).toBe(true);
    expect(oauthNeedsRefresh({ kind: "oauth", tokens: { access_token: "a", token_type: "bearer", expires_in: 3600, obtainedAt: Date.now() } })).toBe(false);
  });
  it("starts OAuth with a hashed one-use state and finishes only while it's pending", async () => {
    const auth = vi.fn(async (provider: Parameters<typeof startConnectorOAuth>[1] extends infer D ? D extends { auth?: infer A } ? A extends (...a: infer P) => unknown ? P[0] : never : never : never) => {
      await provider.saveCodeVerifier("verifier-1");
      await provider.redirectToAuthorization(new URL(`https://auth.example.com/authorize?state=${await provider.state!()}`));
      return "REDIRECT" as const;
    });
    const started = await startConnectorOAuth({ serverUrl: "https://mcp.example.com/mcp", redirectUrl: "https://visionxixlabs.com/api/connectors/oauth/callback" }, { auth: auth as never });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const state = new URL(started.authorizationUrl).searchParams.get("state")!;
    expect(state.length).toBeGreaterThanOrEqual(40);
    expect(started.stateHash).toBe(hashState(state));
    const finishAuth = vi.fn(async (provider: { saveTokens(t: unknown): Promise<void> }) => { await provider.saveTokens({ access_token: "at", token_type: "bearer", expires_in: 3600 }); return "AUTHORIZED" as const; });
    const done = await finishConnectorOAuth({ serverUrl: "https://mcp.example.com/mcp", redirectUrl: "https://x/cb", code: "c", credential: started.credential }, { auth: finishAuth as never });
    expect(done.ok && authorizationHeader(done.credential)).toBe("Bearer at");
    expect(done.ok && "verifier" in done.credential && done.credential.verifier).toBeFalsy();
    const late = await finishConnectorOAuth({ serverUrl: "https://mcp.example.com/mcp", redirectUrl: "https://x/cb", code: "c", credential: started.credential }, { auth: finishAuth as never, now: Date.now() + 11 * 60_000 });
    expect(late.ok).toBe(false);
  });
});

describe("connector service", () => {
  it("only admins connect; members can ask, once noted", async () => {
    const { repo, policies } = memoryRepo(); const audit = vi.fn(async () => {});
    expect(await connectCatalogConnector(repo, member, { connectorId: "linear" }, { audit })).toEqual({ ok: false, error: "workspace_admin_required" });
    expect(await requestConnector(repo, member, { connectorId: "linear", note: "for triage\u0000" }, { audit })).toEqual({ ok: true });
    expect(policies[0]).toMatchObject({ connectorKey: "linear", mode: "reads", requestedByUserId: "u_member", requestNote: "for triage" });
    expect(audit).toHaveBeenCalledWith("connector.request", "connector:linear", expect.anything());
  });
  it("admins decline a request with a note and the person is told; connecting closes a request", async () => {
    const { repo, policies } = memoryRepo(); const audit = vi.fn(async () => {}); const notify = vi.fn(async () => {});
    expect(await declineRequest(repo, admin, { connectorId: "linear" }, { audit, notify })).toEqual({ ok: false, error: "request_not_found" });
    await requestConnector(repo, member, { connectorId: "linear" }, { audit });
    expect(await declineRequest(repo, member, { connectorId: "linear" }, { audit, notify })).toEqual({ ok: false, error: "workspace_admin_required" });
    expect(await declineRequest(repo, admin, { connectorId: "linear", note: "use Jira" }, { audit, notify })).toEqual({ ok: true });
    expect(policies[0]).toMatchObject({ requestedAt: null, requestDeclineNote: "use Jira" });
    expect(notify).toHaveBeenCalledWith(expect.any(String), "u_member", expect.stringContaining("declined"), expect.stringContaining("use Jira"));
    await requestConnector(repo, member, { connectorId: "linear" }, { audit });
    expect(policies[0]).toMatchObject({ requestDeclinedAt: null, requestDeclineNote: null });
    await connectCatalogConnector(repo, admin, { connectorId: "linear", token: "lin_api_1234567890" }, { audit, notify, check: async () => ok() });
    expect(policies[0].requestedAt).toBeNull();
    expect(notify).toHaveBeenLastCalledWith(expect.any(String), "u_member", "Linear is connected", expect.any(String));
  });
  it("connects with a token, approves the listed tools and stores the token encrypted", async () => {
    const { repo, servers } = memoryRepo(); const check = vi.fn(async () => ok());
    const r = await connectCatalogConnector(repo, admin, { connectorId: "linear", token: "lin_api_1234567890" }, { audit: async () => {}, check });
    expect(r).toMatchObject({ ok: true, status: "connected", tools: 2, readOnlyTools: 1 });
    expect(check).toHaveBeenCalledWith("https://mcp.linear.app/mcp", { authorization: "Bearer lin_api_1234567890" });
    expect(servers[0]).toMatchObject({ catalogId: "linear", enabled: true, allowedTools: ["list_issues", "create_issue"], authKind: "token" });
    expect(servers[0].credentialCiphertext).not.toContain("lin_api");
    const list = await listWorkspaceConnectors(repo, admin);
    expect(list.connectors.find((c) => c.id === "linear")).toMatchObject({ state: "connected", mode: "reads", toolCount: 2 });
    expect(JSON.stringify(list)).not.toContain("credential");
  });
  it("per-tool rules: admins switch a tool off or make it ask, and a re-check keeps both", async () => {
    const { repo, servers } = memoryRepo(); const audit = vi.fn(async () => {});
    await connectCatalogConnector(repo, admin, { connectorId: "linear", token: "lin_api_1234567890" }, { audit, check: async () => ok() });
    const serverId = servers[0].id;
    expect(await setToolRule(repo, member, { serverId, tool: "create_issue", rule: "off" }, { audit })).toEqual({ ok: false, error: "workspace_admin_required" });
    expect(await setToolRule(repo, admin, { serverId, tool: "nope", rule: "off" }, { audit })).toEqual({ ok: false, error: "tool_unknown" });
    expect(await setToolRule(repo, admin, { serverId, tool: "create_issue", rule: "maybe" }, { audit })).toEqual({ ok: false, error: "rule_invalid" });
    expect(await setToolRule(repo, admin, { serverId: "srv_other", tool: "create_issue", rule: "off" }, { audit })).toEqual({ ok: false, error: "connector_not_found" });
    expect(await setToolRule(repo, admin, { serverId, tool: "create_issue", rule: "off" }, { audit })).toEqual({ ok: true, tool: "create_issue", rule: "off" });
    expect(await setToolRule(repo, admin, { serverId, tool: "list_issues", rule: "ask" }, { audit })).toMatchObject({ ok: true });
    expect(servers[0]).toMatchObject({ allowedTools: ["list_issues"], askTools: ["list_issues"] });
    expect(audit).toHaveBeenCalledWith("connector.policy_update", `workspace_mcp_server:${serverId}`, { tool: "create_issue", rule: "off" });
    const view = (await listWorkspaceConnectors(repo, admin)).connectors.find((c) => c.id === "linear");
    expect(view?.tools).toEqual([{ name: "list_issues", readOnly: true, rule: "ask" }, { name: "create_issue", readOnly: false, rule: "off" }]);
    // The server now lists a new tool: it starts on; the switched-off one stays off and Ask stays.
    await connectCatalogConnector(repo, admin, { connectorId: "linear", token: "lin_api_1234567890" }, { audit, check: async () => ok(["list_issues", "create_issue", "delete_issue"]) });
    expect(servers[0]).toMatchObject({ allowedTools: ["list_issues", "delete_issue"], askTools: ["list_issues"] });
    // Back on: it follows the connector's rule again.
    await setToolRule(repo, admin, { serverId, tool: "create_issue", rule: "on" }, { audit });
    await setToolRule(repo, admin, { serverId, tool: "list_issues", rule: "on" }, { audit });
    expect(servers[0]).toMatchObject({ allowedTools: ["list_issues", "delete_issue", "create_issue"], askTools: [] });
  });
  it("Check again and the scheduled check use the saved sign-in, and a failing check switches the server off", async () => {
    const { repo, servers } = memoryRepo(); const audit = vi.fn(async () => {});
    await connectCatalogConnector(repo, admin, { connectorId: "linear", token: "lin_api_1234567890" }, { audit, check: async () => ok() });
    const check = vi.fn(async () => ok());
    const startOAuth = vi.fn();
    expect(await connectCatalogConnector(repo, admin, { connectorId: "linear" }, { audit, check, startOAuth: startOAuth as never })).toMatchObject({ ok: true, status: "connected" });
    expect(check).toHaveBeenCalledWith("https://mcp.linear.app/mcp", { authorization: "Bearer lin_api_1234567890" });
    expect(startOAuth).not.toHaveBeenCalled();
    const unreachable: McpCheckResult = { outcome: "unreachable", detail: "timeout", serverName: null, tools: [] };
    expect(await recheckServer(repo, "org_1", servers[0], { check: async () => unreachable })).toMatchObject({ outcome: "unreachable" });
    expect(servers[0]).toMatchObject({ enabled: false, lastCheckOutcome: "unreachable", allowedTools: ["list_issues", "create_issue"] });
    expect(await recheckServer(repo, "org_1", servers[0], { check: async () => ok() })).toMatchObject({ outcome: "ok" });
    expect(servers[0]).toMatchObject({ enabled: true, lastCheckOutcome: "ok" });
    // A sign-in that can't be opened (wrong workspace) is never checked.
    expect(await recheckServer(repo, "org_2", servers[0], { check })).toBeNull();
  });
  it("starts a browser sign-in when the server asks for it, then finishes from the callback", async () => {
    const { repo, servers } = memoryRepo(); const check = vi.fn(async (_u: string, d?: { authorization?: string }) => (d?.authorization ? ok() : needsCreds));
    const startOAuth = vi.fn(async () => ({ ok: true as const, authorizationUrl: "https://auth.linear.app/authorize?state=s", stateHash: hashState("s".repeat(43)), credential: { kind: "oauth" as const, verifier: "v", pendingExpiresAt: Date.now() + 60_000 } }));
    const r = await connectCatalogConnector(repo, admin, { connectorId: "linear" }, { audit: async () => {}, check, startOAuth });
    expect(r).toMatchObject({ ok: true, status: "sign_in" });
    expect(servers[0]).toMatchObject({ enabled: false, lastCheckOutcome: "pending_sign_in" });
    const finishOAuth = vi.fn(async () => ({ ok: true as const, credential: { kind: "oauth" as const, tokens: { access_token: "tok", token_type: "bearer", obtainedAt: Date.now() } } }));
    const audit = vi.fn(async () => {});
    expect(await completeOAuthCallback(repo, { state: "s".repeat(43), code: "code" }, { check, finishOAuth, audit })).toEqual({ ok: true, title: "Linear" });
    expect(servers[0]).toMatchObject({ enabled: true, oauthStateHash: null, authKind: "oauth" });
    // One use only.
    expect(await completeOAuthCallback(repo, { state: "s".repeat(43), code: "code" }, { check, finishOAuth, audit })).toEqual({ ok: false, error: "oauth_state_unknown" });
  });
  it("never calls an account service connected when it only lists its tools without an account", async () => {
    // Found by the live check: some hosted servers (Google Cloud, Clerk, Hugging Face) list tools to
    // anyone but refuse every call without sign-in.
    const { repo, servers } = memoryRepo(); const check = vi.fn(async () => ok());
    const startOAuth = vi.fn(async () => ({ ok: false as const, error: "oauth_not_offered" }));
    const r = await connectCatalogConnector(repo, admin, { connectorId: "linear" }, { audit: async () => {}, check, startOAuth });
    expect(r).toMatchObject({ ok: true, status: "token_required" });
    expect(servers[0]).toMatchObject({ enabled: false, lastCheckOutcome: "needs_credentials" });
    expect(startOAuth).toHaveBeenCalledOnce();
    // A keyless service still connects straight away.
    const keyless = await connectCatalogConnector(repo, admin, { connectorId: "context7" }, { audit: async () => {}, check, startOAuth });
    expect(keyless).toMatchObject({ ok: true, status: "connected" });
    expect(startOAuth).toHaveBeenCalledOnce();
  });
  it("blocked connectors can't be connected and switch off an existing connection", async () => {
    const { repo, servers } = memoryRepo(); const audit = vi.fn(async () => {});
    await connectCatalogConnector(repo, admin, { connectorId: "linear", token: "lin_api_1234567890" }, { audit, check: async () => ok() });
    expect(servers[0].enabled).toBe(true);
    expect(await setConnectorMode(repo, member, { key: "linear", mode: "blocked" }, { audit })).toEqual({ ok: false, error: "workspace_admin_required" });
    expect(await setConnectorMode(repo, admin, { key: "linear", mode: "blocked" }, { audit })).toEqual({ ok: true, mode: "blocked" });
    expect(servers[0].enabled).toBe(false);
    expect(await connectCatalogConnector(repo, admin, { connectorId: "linear" }, { audit, check: async () => ok() })).toEqual({ ok: false, error: "connector_blocked" });
    expect(await requestConnector(repo, member, { connectorId: "linear" }, { audit })).toEqual({ ok: false, error: "connector_blocked" });
    expect(await setConnectorMode(repo, admin, { key: "linear", mode: "whatever" }, { audit })).toEqual({ ok: false, error: "mode_invalid" });
  });
  it("routes non-remote connectors to the right place and accepts only https custom servers", async () => {
    const { repo } = memoryRepo(); const deps = { audit: async () => {}, check: async () => ok() };
    expect(await connectCatalogConnector(repo, admin, { connectorId: "gmail" }, deps)).toEqual({ ok: false, error: "connect_via_other" });
    expect(await connectCatalogConnector(repo, admin, { connectorId: "filesystem" }, deps)).toEqual({ ok: false, error: "runs_on_your_computer" });
    expect(await connectCatalogConnector(repo, admin, { connectorId: "github" }, deps)).toEqual({ ok: false, error: "connect_in_v19" });
    expect(await connectCustomServer(repo, admin, { url: "http://mcp.example.com/mcp" }, deps)).toEqual({ ok: false, error: "url_invalid" });
    expect(await connectCustomServer(repo, admin, { url: "https://u:p@mcp.example.com/mcp" }, deps)).toEqual({ ok: false, error: "url_invalid" });
    const custom = await connectCustomServer(repo, admin, { url: "https://mcp.example.com/mcp", title: "Internal tools" }, deps);
    expect(custom).toMatchObject({ ok: true, status: "connected" });
    const list = await listWorkspaceConnectors(repo, admin);
    expect(list.custom[0]).toMatchObject({ title: "Internal tools", host: "mcp.example.com", key: "mcp:custom/mcp.example.com/mcp", mode: "reads" });
    expect(await disconnectServer(repo, member, list.custom[0].id, deps)).toEqual({ ok: false, error: "workspace_admin_required" });
    expect(await disconnectServer(repo, admin, list.custom[0].id, deps)).toEqual({ ok: true });
  });
  it("the Agent finder reports state and where to connect, never claiming a connection that isn't there", async () => {
    const { repo } = memoryRepo();
    const r1 = await findConnectorForAgent(repo as never, "org_1", { query: "jira ticket" });
    expect(r1.ok && r1.result.connectors[0]).toMatchObject({ id: "atlassian", state: "not_connected", whereToConnect: expect.stringContaining("Apps & Skills") });
    await connectCatalogConnector(repo, admin, { connectorId: "atlassian", token: "atl_token_1234567890" }, { audit: async () => {}, check: async () => ok() });
    const r2 = await findConnectorForAgent(repo as never, "org_1", { query: "jira" });
    expect(r2.ok && r2.result.connectors[0]).toMatchObject({ id: "atlassian", state: "connected", server: "catalog/atlassian" });
    expect(await findConnectorForAgent(repo as never, "org_1", { query: "" })).toEqual({ ok: false, error: "invalid_connector_query" });
  });
});
