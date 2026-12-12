/**
 * The workspace's own API key policy (cockpit API keys → Key policy). Owners and admins only.
 *   GET — the policy, its sentence, and working keys that don't follow it.
 *   PUT — save { maxDays: 1–90 | null, requireCidrsLive: boolean }. Audited; loosening raises a security alert.
 */
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { prisma } from "@/lib/db";
import { authorizedForOrganization } from "@/lib/axiom/workspaceAuthority";
import { keysOutsidePolicy, outsidePolicyLine, parsePolicyInput, policySentence } from "@/lib/security/apiKeyWorkspacePolicy";
import { readApiKeyWorkspacePolicy, saveApiKeyWorkspacePolicy } from "@/lib/security/apiKeyWorkspacePolicyServer";

export const dynamic = "force-dynamic";
const noStore = { headers: { "Cache-Control": "no-store" } } as const;

async function admin(): Promise<{ organizationId: string; email: string; userId: string } | NextResponse> {
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.sessionUserId || !ctx.email) return NextResponse.json({ ok: false, error: "sign_in_required" }, { status: 401, ...noStore });
  const organizationId = String(ctx.organizationId);
  if (!await authorizedForOrganization(String(ctx.sessionUserId), organizationId, true)) return NextResponse.json({ ok: false, error: "owner_or_admin_required" }, { status: 403, ...noStore });
  return { organizationId, email: ctx.email, userId: String(ctx.sessionUserId) };
}

async function view(organizationId: string) {
  const policy = await readApiKeyWorkspacePolicy(organizationId);
  if (!policy) return null;
  // Keys outside the policy are a hint only: an unread list is said as unknown, never as "all follow it".
  const keys = await prisma.apiKey.findMany({ where: { organizationId, revokedAt: null }, take: 200, select: { id: true, name: true, env: true, createdAt: true, expiresAt: true, revokedAt: true, allowedCidrs: true } }).catch(() => null);
  const outside = keys ? keysOutsidePolicy(policy, keys, new Date()) : null;
  return { policy, sentence: policySentence(policy), outside, outsideLine: outside ? outsidePolicyLine(outside) : null };
}

export async function GET() {
  const who = await admin();
  if (who instanceof NextResponse) return who;
  const v = await view(who.organizationId);
  if (!v) return NextResponse.json({ ok: false, error: "api_key_policy_unavailable" }, { status: 503, ...noStore });
  return NextResponse.json({ ok: true, ...v }, noStore);
}

export async function PUT(req: NextRequest) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403, ...noStore });
  const who = await admin();
  if (who instanceof NextResponse) return who;
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const parsed = parsePolicyInput(body);
  if (!parsed.ok) return NextResponse.json(parsed, { status: 400, ...noStore });
  const saved = await saveApiKeyWorkspacePolicy({ organizationId: who.organizationId, policy: parsed.policy, actorUserId: who.userId, actorEmail: who.email });
  if (!saved.ok) return NextResponse.json(saved, { status: 503, ...noStore });
  const v = await view(who.organizationId);
  return NextResponse.json({ ok: true, changed: saved.changed, ...(v ?? { policy: saved.policy, sentence: policySentence(saved.policy), outside: null, outsideLine: null }) }, noStore);
}
