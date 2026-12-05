import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { isSignalProvider, type SignalProvider } from "@/lib/integrations/signals/signalProviders";
import { SignalConnectionChanged, disconnectSignalConnection, readSignalConnection, saveSignalConnection, type SignalConnectionCaller } from "@/lib/integrations/signals/signalConnectionHttp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Read-only signal connections (every provider in SIGNAL_PROVIDERS: GitOps, incidents, errors, monitors, flags, CI).
 * GET: workspace readers see safe connection state (never the credential).
 * PUT: connection managers validate with one bounded read, then save an encrypted credential.
 * DELETE: connection managers revoke. Connecting grants observation only; nothing here can act in the provider.
 * The cockpit offers the same through /api/control/signals/[provider]/connection; both use signalConnectionHttp.
 */
type Ctx = { params: Promise<{ provider: string }> };
const route = (method: string, provider: string) => `${method} /api/desktop/signals/${provider}/connection`;
const noStore = { "Cache-Control": "no-store" };
const send = (r: { status: number; body: unknown }) => NextResponse.json(r.body, r.status === 200 ? { headers: noStore } : { status: r.status });

async function resolveProvider(ctx: Ctx): Promise<SignalProvider | null> {
  const { provider } = await ctx.params;
  return isSignalProvider(provider) ? provider : null;
}
async function manager(request: NextRequest, method: string, provider: SignalProvider) {
  return resolveRequestDesktopSession(request, { requiredScope: "pipeline:trigger", requiredCapability: "connections:manage", route: route(method, provider), allowApiKey: false });
}
/** The same desktop session must still manage connections right before each write. */
function caller(request: NextRequest, method: string, provider: SignalProvider, initial: { id: string; organizationId: unknown; userId: unknown }): SignalConnectionCaller {
  return {
    organizationId: String(initial.organizationId), userId: String(initial.userId),
    assertCurrent: async () => {
      request.signal.throwIfAborted();
      const current = await manager(request, method, provider);
      if (!current || current.credentialKind !== "desktop_session" || current.id !== initial.id || current.organizationId !== initial.organizationId || current.userId !== initial.userId) throw new SignalConnectionChanged();
    },
  };
}

export async function GET(request: NextRequest, ctx: Ctx): Promise<Response> {
  const provider = await resolveProvider(ctx);
  if (!provider) return NextResponse.json({ ok: false, error: "unknown_provider" }, { status: 404 });
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", requiredCapability: "workspace:read", route: route("GET", provider), allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  return send(await readSignalConnection(String(session.organizationId), provider));
}

export async function PUT(request: NextRequest, ctx: Ctx): Promise<Response> {
  const provider = await resolveProvider(ctx);
  if (!provider) return NextResponse.json({ ok: false, error: "unknown_provider" }, { status: 404 });
  const session = await manager(request, "PUT", provider);
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  const body = await request.json().catch(() => null);
  return send(await saveSignalConnection(caller(request, "PUT", provider, session), provider, body, "desktop"));
}

export async function DELETE(request: NextRequest, ctx: Ctx): Promise<Response> {
  const provider = await resolveProvider(ctx);
  if (!provider) return NextResponse.json({ ok: false, error: "unknown_provider" }, { status: 404 });
  const session = await manager(request, "DELETE", provider);
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });
  return send(await disconnectSignalConnection(caller(request, "DELETE", provider, session), provider, "desktop"));
}
