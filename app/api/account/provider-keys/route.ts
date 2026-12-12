import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { record as recordAudit } from "@/lib/audit/secureAudit";
import { id as idFactory } from "@/lib/domain/ids";
import { deleteWorkspaceProviderKey, listWorkspaceProviderKeys, saveWorkspaceProviderKey } from "@/lib/ai/workspaceByok";
import { BYOK, isByokProvider, validByokKey } from "@/lib/ai/workspaceByokPolicy";
import { readAnthropicByokHealthFacts } from "@/lib/ai/workspaceByokHealth";
import { byokKeyHealth } from "@/lib/ai/byokKeyHealthKernel";
import { checkProviderKey } from "@/lib/ai/byokKeyCheck";

export const dynamic = "force-dynamic";

/**
 * Bring your own key. Owners and admins store an Anthropic or OpenAI key for the
 * workspace. The key is encrypted, never returned (only its last four characters),
 * never written to the audit log, and used only on that workspace's AI Gateway calls.
 */
async function ownerContext(): Promise<{ organizationId: string; userId: string } | null> {
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.userId || !isAdminOrOwner({ email: ctx.email, roles: ctx.roles })) return null;
  return { organizationId: ctx.organizationId, userId: ctx.userId };
}

async function audit(ctx: { organizationId: string; userId: string }, action: "ai.provider_key_stored" | "ai.provider_key_removed", provider: string) {
  await recordAudit({
    organizationId: idFactory.organization(ctx.organizationId),
    actorUserId: idFactory.user(ctx.userId),
    actorKind: "user",
    action,
    outcome: "success",
    entityRef: `workspace_provider_key:${provider}`,
    correlationId: idFactory.correlation(`byok_${Date.now().toString(36)}`),
    source: "live",
    detail: { provider, feeRate: BYOK.feeRate },
  });
}

export async function GET(): Promise<NextResponse> {
  const ctx = await ownerContext();
  if (!ctx) return NextResponse.json({ ok: false, error: "workspace_owner_required" }, { status: 403 });
  try {
    const keys = await listWorkspaceProviderKeys(ctx.organizationId);
    const anthropic = keys.find((k) => k.provider === "anthropic");
    // Health is extra: if it can't be read, the keys still show and the card says so.
    const health = anthropic
      ? await Promise.resolve().then(() => readAnthropicByokHealthFacts(ctx.organizationId, anthropic.updatedAt))
        .then((facts) => ({ anthropic: { ...byokKeyHealth(facts), steps30d: facts.steps30d, providerListCents30d: facts.providerListCents30d, v19FeeCents30d: facts.v19FeeCents30d } }))
        .catch(() => ({ anthropic: null }))
      : {};
    return NextResponse.json({ ok: true, data: { keys, health, providers: BYOK.providers, feeRate: BYOK.feeRate } }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "provider_keys_unavailable" }, { status: 503 });
  }
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "invalid_request_origin" }, { status: 403 });
  const ctx = await ownerContext();
  if (!ctx) return NextResponse.json({ ok: false, error: "workspace_owner_required" }, { status: 403 });
  const body = await request.json().catch(() => null) as { provider?: unknown; key?: unknown } | null;
  const provider = body?.provider;
  if (!isByokProvider(provider)) return NextResponse.json({ ok: false, error: "provider_not_supported" }, { status: 422 });
  if (!validByokKey(provider, body?.key)) return NextResponse.json({ ok: false, error: "key_format_invalid" }, { status: 422 });
  // Ask the provider first (free call), so a mistyped or revoked key is caught here, not on the first Agent step.
  const check = await checkProviderKey(provider, body!.key as string).catch(() => "unknown" as const);
  if (check === "rejected") return NextResponse.json({ ok: false, error: "key_rejected_by_provider" }, { status: 422 });
  try {
    const saved = await saveWorkspaceProviderKey({ organizationId: ctx.organizationId, provider, key: body!.key as string, actorId: ctx.userId });
    await audit(ctx, "ai.provider_key_stored", provider);
    return NextResponse.json({ ok: true, data: { ...saved, check } });
  } catch (error) {
    // Log only a safe code (never the key or a raw message that could echo it).
    const code = error instanceof Error && /^[a-z][a-z0-9_]{0,63}$/.test(error.message) ? error.message : error instanceof Error ? error.name : "unknown";
    console.error("provider_key_save_failed", { provider, code });
    return NextResponse.json({ ok: false, error: "provider_keys_unavailable" }, { status: 503 });
  }
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "invalid_request_origin" }, { status: 403 });
  const ctx = await ownerContext();
  if (!ctx) return NextResponse.json({ ok: false, error: "workspace_owner_required" }, { status: 403 });
  const provider = request.nextUrl.searchParams.get("provider");
  if (!isByokProvider(provider)) return NextResponse.json({ ok: false, error: "provider_not_supported" }, { status: 422 });
  try {
    const removed = await deleteWorkspaceProviderKey(ctx.organizationId, provider);
    if (removed) await audit(ctx, "ai.provider_key_removed", provider);
    return NextResponse.json({ ok: true, data: { removed } });
  } catch {
    return NextResponse.json({ ok: false, error: "provider_keys_unavailable" }, { status: 503 });
  }
}
