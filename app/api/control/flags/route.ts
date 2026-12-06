/**
 * V19 Flags (cockpit). Same rules as lib/flags/v19/flagsHttp.ts.
 *   GET   every flag, what each environment serves, and changes in flight (members)
 *   POST  { action: "create" | "flip" | "cancel", ... } (owners, admins and operators); every flip passes
 *         the environment's freezes, change windows, approvals and staged rollout as a feature_flag change
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { canChangeFlags, readFlagsHttp, writeFlagsHttp, type FlagsHttpOut } from "@/lib/flags/v19/flagsHttp";
import type { FlagsCaller } from "@/lib/flags/v19/flagStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const send = (o: FlagsHttpOut) => NextResponse.json(o.body, { status: o.status, headers: noStore });
const fail = (error: string, status: number) => send({ status, body: { ok: false, error } });

async function member(): Promise<FlagsCaller | null> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), canChange: canChangeFlags(c.roles) };
}

export async function GET(): Promise<NextResponse> {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  return send(await readFlagsHttp(ctx));
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(req)) return fail("cross_origin_forbidden", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  return send(await writeFlagsHttp(ctx, body && typeof body === "object" && !Array.isArray(body) ? body : null));
}
