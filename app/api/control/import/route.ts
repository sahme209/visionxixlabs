import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { record as recordAudit } from "@/lib/audit/secureAudit";
import { id as idFactory } from "@/lib/domain/ids";
import { IMPORT_SOURCES, MAX_IMPORT_BYTES, planImport, type ImportSource } from "@/lib/import/importPlan";
import { applyImport } from "@/lib/import/applyImport";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ERRORS: Record<string, number> = { import_empty: 400, import_too_large: 413, import_unreadable: 422 };

/**
 * Import from Harness or Octopus Deploy. mode "preview" parses only. mode "apply" creates
 * the listed environments and records the import (owners and admins). The pasted file is
 * parsed in memory and never stored.
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return NextResponse.json({ ok: false, error: "invalid_request_origin" }, { status: 403 });
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.userId) return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401 });
  if (!isAdminOrOwner({ email: ctx.email, roles: ctx.roles })) return NextResponse.json({ ok: false, error: "workspace_owner_required" }, { status: 403 });
  const raw = await request.text();
  if (raw.length > MAX_IMPORT_BYTES * 2) return NextResponse.json({ ok: false, error: "import_too_large" }, { status: 413 });
  let body: { source?: unknown; text?: unknown; mode?: unknown } | null = null;
  try { body = JSON.parse(raw); } catch { /* handled below */ }
  const source = body?.source;
  if (!(IMPORT_SOURCES as readonly unknown[]).includes(source)) return NextResponse.json({ ok: false, error: "source_invalid" }, { status: 400 });
  if (typeof body?.text !== "string") return NextResponse.json({ ok: false, error: "import_empty" }, { status: 400 });
  const text = body.text;
  try {
    if (body.mode !== "apply") return NextResponse.json({ ok: true, data: { plan: planImport(source as ImportSource, text) } });
    const result = await applyImport({ organizationId: ctx.organizationId, actorId: ctx.userId, source: source as ImportSource, text });
    await recordAudit({
      organizationId: idFactory.organization(ctx.organizationId),
      actorUserId: idFactory.user(ctx.userId),
      actorKind: "user",
      action: "environment.imported",
      outcome: "success",
      entityRef: `platform_import:${source}`,
      correlationId: idFactory.correlation(`import_${Date.now().toString(36)}`),
      source: "live",
      detail: { source, name: result.plan.name, created: result.created, existing: result.existing, failed: result.failed, graceUntil: result.graceUntil },
    }).catch(() => undefined);
    return NextResponse.json({ ok: true, data: result });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (code in ERRORS) return NextResponse.json({ ok: false, error: code }, { status: ERRORS[code] });
    return NextResponse.json({ ok: false, error: "import_unavailable" }, { status: 503 });
  }
}
