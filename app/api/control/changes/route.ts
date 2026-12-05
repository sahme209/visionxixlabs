/**
 * Changes (cockpit). Same rules as the desktop app's /api/desktop/changes (lib/changes/changesHttp.ts).
 *   GET   governed non-code changes and changes observed in cloud audit logs, with 30-day counts and
 *         whether each watched account is actually sending its audit log (members)
 *   POST  { observedChangeId, note } acknowledge an unexplained change after review (owners and admins);
 *         it stays unexplained in the record and in the count, with who reviewed it and why
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { acknowledgeChange, readChanges, type ChangesCaller, type ChangesHttpOut } from "@/lib/changes/changesHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const send = (o: ChangesHttpOut) => NextResponse.json(o.body, { status: o.status, headers: noStore });
const fail = (error: string, status: number) => send({ status, body: { ok: false, error } });

async function member(): Promise<ChangesCaller | null> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), isAdmin: c.roles.includes("owner") || c.roles.includes("admin") };
}

export async function GET(): Promise<NextResponse> {
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  return send(await readChanges(ctx));
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(req)) return fail("cross_origin_forbidden", 403);
  const ctx = await member();
  if (!ctx) return fail("workspace_membership_required", 403);
  const body = await req.json().catch(() => null) as { observedChangeId?: unknown; note?: unknown } | null;
  return send(await acknowledgeChange(ctx, body));
}
