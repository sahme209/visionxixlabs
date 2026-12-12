/**
 * The desktop app's API keys screen (Settings → API keys). Owners and admins only, from a paired
 * desktop session (never an API key: a key can't mint keys).
 *   GET  — this workspace's keys, never their secrets.
 *   POST — mint a key under the same self-service policy as the cockpit; the secret is returned once.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { mintApiKeyRecord } from "@/lib/security/mintApiKeyRecord";
import { decideSelfServiceMint } from "@/lib/security/selfServiceApiKeyPolicy";
import { workspaceUnenrolled } from "@/lib/governance/intelligence/enrolledRefusal";
import { parseAllowedCidrs } from "@/lib/security/ipAllowlist";
import { checkKeyAgainstPolicy, policyDefaultDays } from "@/lib/security/apiKeyWorkspacePolicy";
import { readApiKeyWorkspacePolicy } from "@/lib/security/apiKeyWorkspacePolicyServer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { headers: { "Cache-Control": "no-store" } } as const;

function admin(request: NextRequest, route: string) {
  return resolveRequestDesktopSession(request, { requiredScope: "release_gate:read", route, allowApiKey: false, requireWorkspaceAdmin: true });
}

export async function GET(request: NextRequest): Promise<Response> {
  const principal = await admin(request, "GET /api/desktop/api-keys");
  if (!principal) return NextResponse.json({ ok: false, error: "owner_or_admin_required" }, { status: 403, ...noStore });
  try {
    const rows = await prisma.apiKey.findMany({ where: { organizationId: principal.organizationId }, orderBy: { createdAt: "desc" }, take: 100,
      select: { id: true, name: true, prefix: true, env: true, scopes: true, createdBy: true, lastUsedAt: true, expiresAt: true, revokedAt: true, rotatedAt: true, createdAt: true, allowedCidrs: true } });
    // The workspace's own key policy, so the form offers only what the server would accept (null = unread; the server still checks).
    const policy = await readApiKeyWorkspacePolicy(principal.organizationId);
    return NextResponse.json({ ok: true, data: { apiKeys: rows, policy } }, noStore);
  } catch {
    return NextResponse.json({ ok: false, error: "api_keys_unavailable" }, { status: 503, ...noStore });
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const principal = await admin(request, "POST /api/desktop/api-keys");
  if (!principal) return NextResponse.json({ ok: false, error: "owner_or_admin_required" }, { status: 403, ...noStore });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const now = new Date();
  try {
    const user = await prisma.user.findFirst({ where: { id: principal.userId }, select: { email: true } });
    if (!user?.email) return NextResponse.json({ ok: false, error: "owner_or_admin_required" }, { status: 403, ...noStore });
    const activeKeys = await prisma.apiKey.count({ where: { organizationId: principal.organizationId, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } });
    // The workspace's own policy can only tighten V19's rules; an unread policy makes no key.
    const policy = await readApiKeyWorkspacePolicy(principal.organizationId);
    if (!policy) return NextResponse.json({ ok: false, error: "api_key_policy_unavailable" }, { status: 503, ...noStore });
    const expiresInDays = body?.expiresInDays === undefined ? policyDefaultDays(policy) : body.expiresInDays;
    const decision = decideSelfServiceMint({ name: body?.name, scopes: body?.scopes, expiresInDays, env: body?.env, activeKeys }, now);
    if (!decision.ok) return NextResponse.json(decision, { status: decision.error === "too_many_keys" ? 409 : 400, ...noStore });
    const cidrs = parseAllowedCidrs(body?.allowedIps);
    if (!cidrs.ok) return NextResponse.json(cidrs, { status: 400, ...noStore });
    const allowed = checkKeyAgainstPolicy(policy, { days: Math.round((decision.expiresAt.getTime() - now.getTime()) / 86_400_000), env: decision.env, cidrs: cidrs.cidrs });
    if (!allowed.ok) return NextResponse.json(allowed, { status: 400, ...noStore });
    // Governance M04: a new credential is an increase, so it waits while the workspace is enrolled.
    if (!await workspaceUnenrolled(principal.organizationId)) return NextResponse.json({ ok: false, error: "governance_enrolled_credential_increase" }, { status: 409, ...noStore });
    const result = await mintApiKeyRecord({ organizationId: principal.organizationId, name: decision.name, scopes: decision.scopes, env: decision.env, createdBy: user.email, expiresAt: decision.expiresAt, allowedCidrs: cidrs.cidrs, correlationId: `desktop_apikey_${now.getTime().toString(36)}` });
    return NextResponse.json({ ok: true, data: { apiKey: { id: result.apiKeyId, prefix: result.prefix, env: result.env, scopes: result.scopes, expiresAt: result.expiresAt, plaintext: result.plaintext, allowedCidrs: cidrs.cidrs } } }, { status: 201, ...noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "api_keys_unavailable" }, { status: 503, ...noStore });
  }
}
