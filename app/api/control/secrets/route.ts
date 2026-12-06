/**
 * V19 Secrets (cockpit). Same rules as lib/secrets/secretsHttp.ts.
 *   GET   every secret's scope, version, fingerprint, rotation and which workloads use which version (members)
 *   POST  { action: "request" | "cancel" | "policy", ... } (owners and admins); every change of a value passes the
 *         environment's freezes, change window and approvals as a `secret` change. Values are never returned.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { canManageSecrets, readSecretsHttp, writeSecretsHttp, type SecretsHttpOut } from "@/lib/secrets/secretsHttp";
import type { SecretsCaller } from "@/lib/secrets/secretsStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const send = (o: SecretsHttpOut) => NextResponse.json(o.body, { status: o.status, headers: noStore });
const fail = (error: string, status: number) => send({ status, body: { ok: false, error } });

async function member(): Promise<SecretsCaller | null> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), canManage: canManageSecrets(c.roles) };
}

export async function GET(): Promise<NextResponse> {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  return send(await readSecretsHttp(ctx));
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(req)) return fail("cross_origin_forbidden", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  return send(await writeSecretsHttp(ctx, body && typeof body === "object" && !Array.isArray(body) ? body : null));
}
