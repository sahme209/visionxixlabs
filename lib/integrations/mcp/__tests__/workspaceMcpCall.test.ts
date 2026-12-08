// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/security/customerKeyServer", async () => {
  const vault = await import("@/lib/security/credentialVault");
  return { encryptSecretValue: async (_o: string, v: string, c: string) => vault.encryptScopedCredential(v, c), decryptSecretValue: async (_o: string, v: string, c: string) => vault.decryptScopedCredential(v, c) };
});
vi.mock("server-only", () => ({}));
import { callWorkspaceMcpTool, listAgentMcpTools, validMcpArguments, type McpServerRow } from "../workspaceMcpCall";

const row = (over: Partial<McpServerRow> = {}): McpServerRow => ({ registryName: "com.microsoft/microsoft-learn-mcp", title: "Microsoft Learn MCP", remoteUrl: "https://learn.microsoft.com/api/mcp", transport: "streamable-http", enabled: true, toolNames: ["microsoft_docs_search", "microsoft_docs_fetch"], allowedTools: ["microsoft_docs_search"], ...over });
const repo = (rows: McpServerRow[]) => ({ workspaceMcpServer: { findMany: vi.fn(async (a: { where: { enabled?: boolean } }) => rows.filter((r) => a.where.enabled === undefined || r.enabled === a.where.enabled)) } });
const publicDns = async () => [{ address: "13.107.246.40" }];
type Connect = (url: URL, f: typeof fetch) => Promise<{ callTool: (name: string, args: Record<string, unknown>) => Promise<unknown>; close: () => Promise<void> }>;
const okConnect = () => vi.fn<Connect>(async () => ({ callTool: async () => ({ content: [{ type: "text", text: "result text" }, { type: "image", data: "x" }] }), close: async () => {} }));
const call = (rows: McpServerRow[], args: unknown, connect = okConnect()) => ({ connect, run: callWorkspaceMcpTool(repo(rows), "org_1", args, { lookup: publicDns, connect }) });

describe("workspace MCP tool calls", () => {
  it("lists only approved tools on enabled servers", async () => {
    const r = await listAgentMcpTools(repo([row(), row({ registryName: "x/off", enabled: false }), row({ registryName: "x/none", allowedTools: [] })]), "org_1");
    expect(r).toEqual({ ok: true, result: { servers: [{ server: "com.microsoft/microsoft-learn-mcp", title: "Microsoft Learn MCP", mode: "Allowed", tools: ["microsoft_docs_search"], needsApproval: [] }] } });
  });
  it("calls an approved tool and returns only text, marked untrusted", async () => {
    const { connect, run } = call([row()], { server: "com.microsoft/microsoft-learn-mcp", tool: "microsoft_docs_search", arguments: { query: "azure app service" } });
    expect(await run).toEqual({ ok: true, result: { kind: "third_party_tool_output", untrusted: true, server: "com.microsoft/microsoft-learn-mcp", tool: "microsoft_docs_search", text: "result text", truncated: false } });
    expect(String(connect.mock.calls[0][0])).toBe("https://learn.microsoft.com/api/mcp");
  });
  it("refuses unapproved tools, disabled or unknown servers, and other workspaces' rows never match", async () => {
    expect(await call([row()], { server: "com.microsoft/microsoft-learn-mcp", tool: "microsoft_docs_fetch", arguments: {} }).run).toEqual({ ok: false, error: "mcp_tool_not_approved" });
    expect(await call([row({ enabled: false })], { server: "com.microsoft/microsoft-learn-mcp", tool: "microsoft_docs_search" }).run).toEqual({ ok: false, error: "mcp_server_not_enabled" });
    expect(await call([row()], { server: "other/server", tool: "microsoft_docs_search" }).run).toEqual({ ok: false, error: "mcp_server_not_enabled" });
    expect(await call([row({ allowedTools: ["ghost"], toolNames: [] })], { server: "com.microsoft/microsoft-learn-mcp", tool: "ghost" }).run).toEqual({ ok: false, error: "mcp_tool_not_approved" });
  });
  it("refuses secrets, oversized or malformed arguments before connecting", async () => {
    for (const a of [{ token: "ghp_abcdef123456" }, { q: "Authorization: Bearer x" }, { q: "x".repeat(5000) }, ["array"], "string"]) {
      const c = call([row()], { server: "com.microsoft/microsoft-learn-mcp", tool: "microsoft_docs_search", arguments: a });
      expect((await c.run).ok).toBe(false);
      expect(c.connect).not.toHaveBeenCalled();
    }
    expect((await call([row()], { server: "com.microsoft/microsoft-learn-mcp", tool: "microsoft_docs_search", extra: 1 }).run)).toEqual({ ok: false, error: "invalid_mcp_call" });
    expect(validMcpArguments({ query: "kubernetes rollout" })).toBe(true);
  });
  it("refuses servers that resolve to private addresses and unsupported transports", async () => {
    const connect = vi.fn<Connect>();
    expect(await callWorkspaceMcpTool(repo([row()]), "org_1", { server: "com.microsoft/microsoft-learn-mcp", tool: "microsoft_docs_search" }, { lookup: async () => [{ address: "10.1.2.3" }], connect })).toEqual({ ok: false, error: "mcp_server_address_refused" });
    expect(await callWorkspaceMcpTool(repo([row({ transport: "sse" })]), "org_1", { server: "com.microsoft/microsoft-learn-mcp", tool: "microsoft_docs_search" }, { lookup: publicDns, connect })).toEqual({ ok: false, error: "mcp_transport_unsupported" });
    expect(connect).not.toHaveBeenCalled();
  });
  it("truncates long output and reports tool errors and failures plainly", async () => {
    const long = vi.fn<Connect>(async () => ({ callTool: async () => ({ content: [{ type: "text", text: "y".repeat(9000) }] }), close: async () => {} }));
    const r = await call([row()], { server: "com.microsoft/microsoft-learn-mcp", tool: "microsoft_docs_search" }, long).run;
    expect(r.ok && r.result.text.length).toBe(8000);
    expect(r.ok && r.result.truncated).toBe(true);
    const err = vi.fn<Connect>(async () => ({ callTool: async () => ({ isError: true }), close: async () => {} }));
    expect(await call([row()], { server: "com.microsoft/microsoft-learn-mcp", tool: "microsoft_docs_search" }, err).run).toEqual({ ok: false, error: "mcp_tool_failed" });
    const down = vi.fn<Connect>(async () => { throw new Error("connect"); });
    expect(await call([row()], { server: "com.microsoft/microsoft-learn-mcp", tool: "microsoft_docs_search" }, down).run).toEqual({ ok: false, error: "mcp_server_unreachable" });
  });

  describe("connector rules and sign-in", () => {
    const catalogRow = (over: Partial<McpServerRow> = {}) => row({ id: "srv_1", registryName: "catalog/linear", catalogId: "linear", title: "Linear", toolNames: ["list_issues", "create_issue"], allowedTools: ["list_issues", "create_issue"], readOnlyTools: ["list_issues"], ...over });
    const withPolicy = (rows: McpServerRow[], mode?: string) => ({ ...repo(rows), workspaceConnectorPolicy: { findMany: vi.fn(async () => (mode ? [{ connectorKey: "linear", mode }] : [])) } });
    it("marketplace connectors default to reads only: reads run, changes need a person", async () => {
      const r = await listAgentMcpTools(withPolicy([catalogRow()]), "org_1");
      expect(r.ok && r.result.servers[0]).toMatchObject({ mode: "Reads only", needsApproval: ["create_issue"] });
      const connect = okConnect();
      expect(await callWorkspaceMcpTool(withPolicy([catalogRow()]), "org_1", { server: "catalog/linear", tool: "create_issue", arguments: {} }, { lookup: publicDns, connect })).toMatchObject({ ok: false, error: expect.stringMatching(/^connector_call_needs_approval/) });
      expect(connect).not.toHaveBeenCalled();
      expect((await callWorkspaceMcpTool(withPolicy([catalogRow()]), "org_1", { server: "catalog/linear", tool: "list_issues", arguments: {} }, { lookup: publicDns, connect })).ok).toBe(true);
      expect((await callWorkspaceMcpTool(withPolicy([catalogRow()]), "org_1", { server: "catalog/linear", tool: "create_issue", arguments: {} }, { lookup: publicDns, connect, approved: true })).ok).toBe(true);
    });
    it("blocked connectors are hidden from the Agent and refused even when approved", async () => {
      const r = await listAgentMcpTools(withPolicy([catalogRow()], "blocked"), "org_1");
      expect(r.ok && r.result.servers).toEqual([]);
      const connect = okConnect();
      expect(await callWorkspaceMcpTool(withPolicy([catalogRow()], "blocked"), "org_1", { server: "catalog/linear", tool: "list_issues" }, { lookup: publicDns, connect, approved: true })).toEqual({ ok: false, error: "connector_blocked_by_admin" });
      expect(connect).not.toHaveBeenCalled();
    });
    it("ask every time needs approval for reads too", async () => {
      expect(await callWorkspaceMcpTool(withPolicy([catalogRow()], "ask"), "org_1", { server: "catalog/linear", tool: "list_issues" }, { lookup: publicDns, connect: okConnect() })).toMatchObject({ ok: false });
    });
    it("writes the attempt to the audit log before calling, and refuses when it can't", async () => {
      const connect = okConnect();
      const audit = vi.fn(async () => {});
      await callWorkspaceMcpTool(withPolicy([catalogRow()]), "org_1", { server: "catalog/linear", tool: "list_issues", arguments: { q: "bug" } }, { lookup: publicDns, connect, audit });
      expect(audit.mock.calls.map((c) => (c as unknown[])[0])).toEqual(["attempt", "result"]);
      expect(JSON.stringify(audit.mock.calls)).not.toContain("bug");
      const failing = vi.fn(async () => { throw new Error("down"); });
      const c2 = okConnect();
      expect(await callWorkspaceMcpTool(withPolicy([catalogRow()]), "org_1", { server: "catalog/linear", tool: "list_issues" }, { lookup: publicDns, connect: c2, audit: failing })).toEqual({ ok: false, error: "connector_audit_unavailable" });
      expect(c2).not.toHaveBeenCalled();
    });
    it("refuses with a reconnect message when the saved sign-in can't be read", async () => {
      const connect = okConnect();
      const r = await callWorkspaceMcpTool(withPolicy([catalogRow({ credentialCiphertext: "not-a-real-ciphertext", authKind: "token" })]), "org_1", { server: "catalog/linear", tool: "list_issues" }, { lookup: publicDns, connect });
      expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/^connector_sign_in_expired/) });
      expect(connect).not.toHaveBeenCalled();
    });
  });
});
