/**
 * Read-only release-signal connections in the cockpit (Integrations → Release signals). Same validation,
 * encryption, audit and Governance rules as the desktop app's Settings → Release signals, through
 * lib/integrations/signals/signalConnectionHttp.ts.
 *   GET     safe connection state (members; never the credential)
 *   PUT     validate with one bounded read, then save (owners and admins)
 *   DELETE  revoke (owners and admins)
 * The caller must still be an owner or admin of the same workspace right before each write.
 */
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { isSignalProvider, type SignalProvider } from "@/lib/integrations/signals/signalProviders";
import { SignalConnectionChanged, disconnectSignalConnection, readSignalConnection, saveSignalConnection, type SignalConnectionCaller } from "@/lib/integrations/signals/signalConnectionHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
type Ctx = { params: Promise<{ provider: string }> };
const noStore = { "Cache-Control": "private, no-store" };
const send = (r: { status: number; body: unknown }) => NextResponse.json(r.body, { status: r.status, headers: noStore });
const fail = (error: string, status: number) => send({ status, body: { ok: false, error } });

async function member() {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return null;
  return { organizationId: String(c.organizationId), userId: String(c.userId), isAdmin: c.roles.includes("owner") || c.roles.includes("admin") };
}
async function provider(ctx: Ctx): Promise<SignalProvider | null> {
  const { provider } = await ctx.params;
  return isSignalProvider(provider) ? provider : null;
}
/** Owners and admins only, re-checked right before each write. */
async function admin(request: NextRequest): Promise<SignalConnectionCaller | NextResponse> {
  if (!isSameOriginRequest(request)) return fail("cross_origin_refused", 403);
  const m = await member();
  if (!m) return fail("workspace_membership_required", 403);
  if (!m.isAdmin) return fail("workspace_admin_required", 403);
  return {
    organizationId: m.organizationId, userId: m.userId,
    assertCurrent: async () => {
      request.signal.throwIfAborted();
      const now = await member();
      if (!now || !now.isAdmin || now.organizationId !== m.organizationId || now.userId !== m.userId) throw new SignalConnectionChanged();
    },
  };
}

export async function GET(_request: NextRequest, ctx: Ctx): Promise<NextResponse> {
  const p = await provider(ctx);
  if (!p) return fail("unknown_provider", 404);
  const m = await member();
  if (!m) return fail("workspace_membership_required", 403);
  try {
    const r = await readSignalConnection(m.organizationId, p);
    return send({ status: r.status, body: { ...(r.body as object), canManage: m.isAdmin } });
  } catch {
    return fail("signal_connection_unavailable", 503);
  }
}

export async function PUT(request: NextRequest, ctx: Ctx): Promise<NextResponse> {
  const p = await provider(ctx);
  if (!p) return fail("unknown_provider", 404);
  const caller = await admin(request);
  if (caller instanceof NextResponse) return caller;
  const body = await request.json().catch(() => null);
  return send(await saveSignalConnection(caller, p, body, "cockpit"));
}

export async function DELETE(request: NextRequest, ctx: Ctx): Promise<NextResponse> {
  const p = await provider(ctx);
  if (!p) return fail("unknown_provider", 404);
  const caller = await admin(request);
  if (caller instanceof NextResponse) return caller;
  return send(await disconnectSignalConnection(caller, p, "cockpit"));
}
