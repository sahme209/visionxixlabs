/**
 * GET /api/connectors/oauth/callback?state=…&code=…
 *
 * Where a connector's sign-in page sends the browser back. The state is a one-use, 10-minute
 * value whose hash was stored when an admin pressed Connect, so this page needs no V19 session:
 * only the browser that started the sign-in holds it. Shows a short page; the desktop app picks
 * up the new state on its own.
 */
import { NextResponse, type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { consumeToken } from "@/lib/api/rateLimiter";
import { emailConnectorMember } from "@/lib/integrations/connectorMarketplace/connectorEmail.server";
import { recordRequiredAudit } from "@/lib/audit/requiredAudit";
import { id } from "@/lib/domain/ids";
import { completeOAuthCallback, type ConnectorRepo } from "@/lib/integrations/connectorMarketplace/connectorService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

function page(title: string, body: string, status: number) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escape(title)} · V19</title>
<style>:root{color-scheme:dark}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0908;color:#f4f1ec;font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif}main{max-width:420px;padding:32px;border:1px solid #2a2724;border-radius:14px;background:#141210}h1{font-size:20px;margin:0 0 8px;font-weight:600}p{margin:0;color:#b8b2aa}</style></head>
<body><main><h1>${escape(title)}</h1><p>${escape(body)}</p></main></body></html>`;
  return new NextResponse(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" } });
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const state = params.get("state") ?? "", code = params.get("code") ?? "";
  if (params.get("error")) return page("Sign-in was cancelled", "Nothing was connected. You can close this tab and press Connect again in V19.", 400);
  if (!state || !code || code.length > 4096) return page("Sign-in link is incomplete", "Nothing was connected. Close this tab and press Connect again in V19.", 400);
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!consumeToken(`connector-oauth:${ip}`, { capacity: 10, tokensPerSecond: 1 / 6 }).allowed) return page("Too many attempts", "Wait a minute, then press Connect again in V19.", 429);
  try {
    const result = await completeOAuthCallback(prisma as unknown as ConnectorRepo, { state, code }, {
      audit: (organizationId, serverId, detail, outcome) => recordRequiredAudit({
        organizationId: id.organization(organizationId), actorKind: "external", action: "connector.connect", outcome,
        entityRef: `workspace_mcp_server:${serverId}`, correlationId: id.correlation(`conn_${randomUUID()}`), source: "live", detail: { method: "oauth", ...detail },
      }),
      notify: emailConnectorMember,
    });
    if (result.ok) return page(`${result.title} is connected`, "You can close this tab and go back to V19. The Agent can use it within the rules your admin set.", 200);
    if (result.error === "oauth_state_unknown" || result.error === "oauth_state_invalid") return page("This sign-in link has expired", "Sign-in links work once, for 10 minutes. Press Connect again in V19.", 400);
    return page("Sign-in didn't finish", "The service didn't accept the sign-in, so nothing was connected. Press Connect again in V19.", 400);
  } catch { return page("Sign-in didn't finish", "V19 couldn't save the connection right now. Try Connect again in a minute.", 503); }
}
