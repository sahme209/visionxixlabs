// Live check of the connector catalog against the real servers. Skipped unless CONNECTOR_LIVE=1
// (run by .github/workflows/connector-live-check.yml). Uses no accounts and no secrets:
// - every hosted connector goes through V19's own connection check;
// - servers that need no sign-in also get one real read call through the same code the Agent uses;
// - servers that offer sign-in get a real sign-in start (discovery and client registration), stopping
//   before any person signs in.
// The result goes to CONNECTOR_LIVE_OUT as JSON. Nothing here writes to any vendor beyond registering
// a sign-in client, which is what every first connect does.
import { it, expect } from "vitest";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONNECTOR_CATALOG } from "@/lib/integrations/connectorMarketplace/catalog";
import { checkMcpServer } from "@/lib/integrations/mcp/mcpConnectionCheck";
import { callWorkspaceMcpTool, type McpServerRow } from "@/lib/integrations/mcp/workspaceMcpCall";
import { startConnectorOAuth } from "@/lib/integrations/connectorMarketplace/connectorCredentials";

const REDIRECT = "https://visionxixlabs.com/api/connectors/oauth/callback";

/** Servers not in the catalog yet that need no sign-in; added only if they pass. */
export const CANDIDATES: ReadonlyArray<{ id: string; url: string }> = [
  { id: "deepwiki", url: "https://mcp.deepwiki.com/mcp" },
  { id: "aws-knowledge", url: "https://knowledge-mcp.global.api.aws" },
  { id: "microsoft-learn", url: "https://learn.microsoft.com/api/mcp" },
  { id: "semgrep", url: "https://mcp.semgrep.ai/mcp" },
  { id: "astro-docs", url: "https://mcp.docs.astro.build/mcp" },
  { id: "gitmcp", url: "https://gitmcp.io/docs" },
];

/** A harmless read for each keyless server, tried in order; the first tool the server lists is used. */
const SAMPLE_CALLS: ReadonlyArray<{ tool: string; arguments: Record<string, unknown> }> = [
  { tool: "resolve-library-id", arguments: { libraryName: "next.js", query: "next.js routing" } },
  { tool: "search_cloudflare_documentation", arguments: { query: "Workers KV" } },
  { tool: "read_wiki_structure", arguments: { repoName: "modelcontextprotocol/typescript-sdk" } },
  { tool: "aws___search_documentation", arguments: { search_phrase: "S3 bucket versioning" } },
  { tool: "search_documentation", arguments: { search_phrase: "S3 bucket versioning" } },
  { tool: "microsoft_docs_search", arguments: { query: "Azure Functions triggers" } },
  { tool: "search_astro_docs", arguments: { query: "content collections" } },
  { tool: "fetch_generic_documentation", arguments: {} },
  { tool: "semgrep_rule_schema", arguments: {} },
  { tool: "supported_languages", arguments: {} },
  { tool: "web_search_exa", arguments: { query: "Model Context Protocol", numResults: 1 } },
];

interface LiveResult { id: string; url: string; inCatalog: boolean; check: string; detail: string; tools: number; readOnly: number; oauthAdvertised?: boolean; signInStart?: string; call?: { tool: string; ok: boolean; error?: string; chars?: number } }

async function liveOne(id: string, url: string, inCatalog: boolean): Promise<LiveResult> {
  const check = await checkMcpServer(url);
  const out: LiveResult = { id, url, inCatalog, check: check.outcome, detail: check.detail, tools: check.tools.length, readOnly: check.readOnlyTools?.length ?? 0, oauthAdvertised: check.oauthAdvertised };
  if (check.outcome === "ok") {
    const sample = SAMPLE_CALLS.find((s) => check.tools.includes(s.tool));
    if (sample) {
      const row: McpServerRow = { id: "live", registryName: id, title: id, remoteUrl: url, transport: "streamable-http", enabled: true, toolNames: check.tools, allowedTools: check.tools, catalogId: inCatalog ? id : null, authKind: "none", credentialCiphertext: null, readOnlyTools: check.readOnlyTools ?? [] };
      const repo = { workspaceMcpServer: { findMany: async () => [row] }, workspaceConnectorPolicy: { findMany: async () => [] } };
      const r = await callWorkspaceMcpTool(repo, "live-test", { server: id, tool: sample.tool, arguments: sample.arguments }, { approved: true });
      out.call = r.ok ? { tool: sample.tool, ok: true, chars: r.result.text.length } : { tool: sample.tool, ok: false, error: r.error };
    }
  } else if (check.outcome === "needs_credentials") {
    const s = await startConnectorOAuth({ serverUrl: url, redirectUrl: REDIRECT });
    out.signInStart = s.ok ? `ok ${new URL(s.authorizationUrl).host}` : s.error;
  }
  return out;
}

it.skipIf(process.env.CONNECTOR_LIVE !== "1")("connector catalog live check", async () => {
  const targets = [
    ...CONNECTOR_CATALOG.flatMap((e) => (e.connection.kind === "remote" ? [{ id: e.id, url: e.connection.url, inCatalog: true }] : [])),
    ...CANDIDATES.map((c) => ({ ...c, inCatalog: false })),
  ];
  const results: LiveResult[] = [];
  for (let i = 0; i < targets.length; i += 6) {
    results.push(...await Promise.all(targets.slice(i, i + 6).map((t) => liveOne(t.id, t.url, t.inCatalog).catch((e) => ({ id: t.id, url: t.url, inCatalog: t.inCatalog, check: "harness_error", detail: String(e).slice(0, 200), tools: 0, readOnly: 0 }) as LiveResult))));
  }
  writeFileSync(process.env.CONNECTOR_LIVE_OUT ?? join(tmpdir(), "connector-live.json"), JSON.stringify({ at: new Date().toISOString(), results }, null, 1));
  expect(results.length).toBe(targets.length);
}, 600_000);
