/**
 * Service accounts (owners/admins). Session auth; the workspace comes from the session.
 *   GET    — active service accounts with their role and live key count.
 *   POST   — { name, role } make one (operator, security reviewer, finance viewer or read only).
 *   DELETE — ?id= switch one off: its membership ends and every key it owns is revoked.
 * Audited service_account.created (a security alert) and service_account.disabled.
 */
import { NextResponse, type NextRequest } from "next/server";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { currentContext } from "@/lib/auth/currentContext";
import { prisma } from "@/lib/db";
import { authorizedForOrganization } from "@/lib/axiom/workspaceAuthority";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { createServiceAccount, disableServiceAccount, listServiceAccounts } from "@/lib/iam/serviceAccountsServer";
import { workspaceUnenrolled } from "@/lib/governance/intelligence/enrolledRefusal";

export const dynamic = "force-dynamic";
const noStore = { headers: { "Cache-Control": "no-store" } } as const;

async function admin(): Promise<{ organizationId: string; email: string; userId: string } | NextResponse> {
  const ctx = await currentContext();
  if (!ctx.isAuthenticated || !ctx.organizationId || !ctx.sessionUserId || !ctx.email) return NextResponse.json({ ok: false, error: "sign_in_required" }, { status: 401, ...noStore });
  const organizationId = String(ctx.organizationId);
  if (!await authorizedForOrganization(String(ctx.sessionUserId), organizationId, true)) return NextResponse.json({ ok: false, error: "owner_or_admin_required" }, { status: 403, ...noStore });
  return { organizationId, email: ctx.email, userId: String(ctx.sessionUserId) };
}

export async function GET() {
  const who = await admin();
  if (who instanceof NextResponse) return who;
  const accounts = await listServiceAccounts(who.organizationId);
  if (!accounts) return NextResponse.json({ ok: false, error: "service_accounts_unavailable" }, { status: 503, ...noStore });
  return NextResponse.json({ ok: true, serviceAccounts: accounts }, noStore);
}

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403 });
  const who = await admin();
  if (who instanceof NextResponse) return who;
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  // A new identity that can own credentials is an increase, so it waits while Governance is enrolled.
  if (!await workspaceUnenrolled(who.organizationId)) return NextResponse.json({ ok: false, error: "governance_enrolled_credential_increase" }, { status: 409, ...noStore });
  let result: Awaited<ReturnType<typeof createServiceAccount>>;
  try { result = await createServiceAccount(who.organizationId, { name: body?.name, role: body?.role }, who.email); }
  catch { return NextResponse.json({ ok: false, error: "service_accounts_unavailable" }, { status: 503, ...noStore }); }
  if (!result.ok) return NextResponse.json(result, { status: result.error === "too_many_service_accounts" || result.error === "name_taken" ? 409 : 400, ...noStore });
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: who.organizationId, kind: "service_account.created", subjectKind: "service_account", subjectId: result.value.id,
    summary: `${who.email} made the service account "${result.value.name}" with role ${result.value.role}.`, actorUserId: who.userId, detailJson: { name: result.value.name, role: result.value.role },
  }).catch(() => undefined);
  return NextResponse.json({ ok: true, serviceAccount: result.value }, { status: 201, ...noStore });
}

export async function DELETE(req: NextRequest) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "cross_origin_refused" }, { status: 403 });
  const who = await admin();
  if (who instanceof NextResponse) return who;
  const id = req.nextUrl.searchParams.get("id") ?? "";
  let result: Awaited<ReturnType<typeof disableServiceAccount>>;
  try { result = await disableServiceAccount(who.organizationId, id); }
  catch { return NextResponse.json({ ok: false, error: "service_accounts_unavailable" }, { status: 503, ...noStore }); }
  if (!result.ok) return NextResponse.json(result, { status: 404, ...noStore });
  await appendAuditEvent(prisma as unknown as AuditEventRepo, {
    organizationId: who.organizationId, kind: "service_account.disabled", subjectKind: "service_account", subjectId: id,
    summary: `${who.email} switched off the service account "${result.name}"; ${result.revokedKeys} key${result.revokedKeys === 1 ? " was" : "s were"} revoked.`, actorUserId: who.userId, detailJson: { revokedKeys: result.revokedKeys },
  }).catch(() => undefined);
  return NextResponse.json({ ok: true, revokedKeys: result.revokedKeys }, noStore);
}
