/**
 * Workspace self-service API keys (owners/admins). Session auth; the workspace
 * comes from the session, never the request body.
 *   GET  — list this workspace's keys (never the secret).
 *   POST — mint a key under the self-service policy; the secret is shown once.
 *   Each active key carries `scopeUse` (permissions its calls needed) and `sources` (where it was called from).
 */
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { prisma } from "@/lib/db";
import { authorizedForOrganization } from "@/lib/axiom/workspaceAuthority";
import { mintApiKeyRecord } from "@/lib/security/mintApiKeyRecord";
import { decideSelfServiceMint } from "@/lib/security/selfServiceApiKeyPolicy";
import { workspaceUnenrolled } from "@/lib/governance/intelligence/enrolledRefusal";
import { parseAllowedCidrs } from "@/lib/security/ipAllowlist";
import { checkKeyAgainstPolicy, policyDefaultDays } from "@/lib/security/apiKeyWorkspacePolicy";
import { readApiKeyWorkspacePolicy } from "@/lib/security/apiKeyWorkspacePolicyServer";
import { serviceAccountOwnerEmail } from "@/lib/iam/serviceAccountsServer";
import { keyScopeUse } from "@/lib/security/keyScopeUse";
import { readKeyScopeCalls } from "@/lib/security/keyScopeUseFacts";
import { keySources, keySourcesLine } from "@/lib/security/keySources";
import { readKeySourceCalls } from "@/lib/security/keySourcesFacts";

export const dynamic = "force-dynamic";
const noStore = { headers: { "Cache-Control": "no-store" } } as const;

async function admin(): Promise<{ organizationId: string; email: string } | NextResponse> {
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.sessionUserId || !ctx.email) return NextResponse.json({ ok: false, error: "sign_in_required" }, { status: 401 });
  const organizationId = String(ctx.organizationId);
  if (!await authorizedForOrganization(String(ctx.sessionUserId), organizationId, true)) return NextResponse.json({ ok: false, error: "owner_or_admin_required" }, { status: 403 });
  return { organizationId, email: ctx.email };
}

export async function GET() {
  const who = await admin();
  if (who instanceof NextResponse) return who;
  const rows = await prisma.apiKey.findMany({ where: { organizationId: who.organizationId }, orderBy: { createdAt: "desc" }, take: 100,
    select: { id: true, name: true, prefix: true, env: true, scopes: true, createdBy: true, lastUsedAt: true, useCount: true, expiresAt: true, revokedAt: true, rotatedAt: true, createdAt: true, allowedCidrs: true } });
  // Which permissions each active key's calls needed (90 days). null = couldn't read: nothing is called unused.
  // And where each was called from (30 days). null = couldn't read: no allow list is suggested.
  const [calls, sourceCalls] = await Promise.all([readKeyScopeCalls(who.organizationId), readKeySourceCalls(who.organizationId)]);
  const now = Date.now();
  const apiKeys = rows.map((k) => {
    const active = !k.revokedAt && !(k.expiresAt && k.expiresAt.getTime() <= now);
    const scopeUse = calls && active ? keyScopeUse({ scopes: Array.isArray(k.scopes) ? k.scopes.map(String) : [], createdAt: k.createdAt.toISOString(), calls: calls.get(k.id) ?? [], now }) : null;
    const sources = sourceCalls && active ? keySources({ allowedCidrs: k.allowedCidrs ?? [], calls: sourceCalls.get(k.id) ?? [], now }) : null;
    return { ...k, scopeUse, sources: sources ? { ...sources, line: keySourcesLine(sources) } : null };
  });
  return NextResponse.json({ ok: true, apiKeys, scopeUseKnown: calls !== null, sourcesKnown: sourceCalls !== null }, noStore);
}

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403 });
  const who = await admin();
  if (who instanceof NextResponse) return who;
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const now = new Date();
  const activeKeys = await prisma.apiKey.count({ where: { organizationId: who.organizationId, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } });
  // The workspace's own policy can only tighten V19's rules; an unread policy makes no key.
  const policy = await readApiKeyWorkspacePolicy(who.organizationId);
  if (!policy) return NextResponse.json({ ok: false, error: "api_key_policy_unavailable" }, { status: 503, ...noStore });
  const expiresInDays = body?.expiresInDays === undefined ? policyDefaultDays(policy) : body.expiresInDays;
  const decision = decideSelfServiceMint({ name: body?.name, scopes: body?.scopes, expiresInDays, env: body?.env, activeKeys }, now);
  if (!decision.ok) return NextResponse.json(decision, { status: decision.error === "too_many_keys" ? 409 : 400 });
  const cidrs = parseAllowedCidrs(body?.allowedIps);
  if (!cidrs.ok) return NextResponse.json(cidrs, { status: 400, ...noStore });
  const allowed = checkKeyAgainstPolicy(policy, { days: Math.round((decision.expiresAt.getTime() - now.getTime()) / 86_400_000), env: decision.env, cidrs: cidrs.cidrs });
  if (!allowed.ok) return NextResponse.json(allowed, { status: 400, ...noStore });
  // Governance M04: a new credential is an increase, so it waits while enrolled. Revoking still works.
  if (!await workspaceUnenrolled(who.organizationId)) return NextResponse.json({ ok: false, error: "governance_enrolled_credential_increase" }, { status: 409, ...noStore });
  // A key can belong to a service account instead of the person making it, so it outlives their membership.
  let owner = who.email;
  if (typeof body?.serviceAccountId === "string" && body.serviceAccountId) {
    const svc = await serviceAccountOwnerEmail(who.organizationId, body.serviceAccountId);
    if (svc === undefined) return NextResponse.json({ ok: false, error: "service_accounts_unavailable" }, { status: 503, ...noStore });
    if (!svc) return NextResponse.json({ ok: false, error: "service_account_not_found" }, { status: 404, ...noStore });
    owner = svc;
  }
  const result = await mintApiKeyRecord({ organizationId: who.organizationId, name: decision.name, scopes: decision.scopes, env: decision.env, createdBy: owner, expiresAt: decision.expiresAt, allowedCidrs: cidrs.cidrs, correlationId: `control_apikey_${now.getTime().toString(36)}` });
  return NextResponse.json({ ok: true, apiKey: { id: result.apiKeyId, prefix: result.prefix, env: result.env, scopes: result.scopes, expiresAt: result.expiresAt, plaintext: result.plaintext, allowedCidrs: cidrs.cidrs } }, { status: 201, ...noStore });
}
