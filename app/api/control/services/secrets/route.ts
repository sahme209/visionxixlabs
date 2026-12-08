import { NextResponse, type NextRequest } from "next/server";
import { publicUrl } from "@/lib/http/publicUrl";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner } from "@/lib/auth/platformAdmin";
import { isSameOriginRequest } from "@/lib/auth/requestOrigin";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { MAX_RELEASE_SECRETS, normalizeSecretName, secretContext, validateSecretInput } from "@/lib/releaseops/releaseSecrets";
import { encryptSecretValue } from "@/lib/security/customerKeyServer";
import { secretsEnabled } from "@/lib/secrets/secretsKernel";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST (form) — the built-in secrets store. Owners and admins only. Fields: action=set, name, environmentId
 * ("" = every environment), value — or action=delete, id. Setting an existing name replaces its value.
 * Values are encrypted and never returned; the audit log records names only. Redirects back to Services.
 * While V19 Secrets is on (the default), changes go through the Secrets page instead, so they are versioned
 * and pass the environment's approvals: this form then changes nothing and says so. It works as before only
 * with V19_SECRETS=off.
 */
export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ ok: false, error: "invalid_request_origin" }, { status: 403 });
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId) return NextResponse.json({ ok: false, error: "auth_required" }, { status: 401 });
  if (!isAdminOrOwner({ email: c.email, roles: c.roles })) return NextResponse.json({ ok: false, error: "workspace_admin_required" }, { status: 403 });
  const organizationId = String(c.organizationId), userId = String(c.userId);
  const back = (result: string) => {
    const url = publicUrl("/control/services", req);
    url.searchParams.set("secret", result);
    url.hash = "secrets";
    return NextResponse.redirect(url, 303);
  };
  if (secretsEnabled()) return back("moved");
  let form: FormData;
  try { form = await req.formData(); } catch { return back("invalid"); }
  const field = (name: string) => { const v = form.get(name); return typeof v === "string" ? v : ""; };
  const audit = (kind: "release.secret_set" | "release.secret_deleted", name: string, environmentId: string, summary: string) =>
    appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind, subjectKind: "secret", subjectId: name, outcome: "ok", actorUserId: userId, summary, detailJson: { name, environmentId } }).catch(() => undefined);
  try {
    if (field("action") === "delete") {
      const id = field("id").trim();
      if (!/^[a-z0-9]{1,40}$/.test(id)) return back("invalid");
      const row = await prisma.releaseSecret.findFirst({ where: { id, organizationId }, select: { id: true, name: true, environmentId: true } });
      if (!row) return back("not_found");
      await prisma.releaseSecret.deleteMany({ where: { id: row.id, organizationId } });
      await audit("release.secret_deleted", row.name, row.environmentId, `Deleted V19 secret ${row.name}${row.environmentId ? ` for environment ${row.environmentId}` : ""}`);
      return back("deleted");
    }
    const name = normalizeSecretName(field("name")), environmentId = field("environmentId").trim(), value = field("value");
    const invalid = validateSecretInput(name, value);
    if (invalid) return back(invalid);
    if (environmentId && !(await prisma.environment.findFirst({ where: { id: environmentId, organizationId }, select: { id: true } }))) return back("not_found");
    const where = { organizationId_name_environmentId: { organizationId, name, environmentId } };
    const existing = await prisma.releaseSecret.findUnique({ where, select: { id: true } });
    if (!existing && await prisma.releaseSecret.count({ where: { organizationId } }) >= MAX_RELEASE_SECRETS) return back("limit");
    const ciphertext = await encryptSecretValue(organizationId, value, secretContext(organizationId, name, environmentId));
    await prisma.releaseSecret.upsert({ where, create: { organizationId, name, environmentId, ciphertext, createdByUserId: userId }, update: { ciphertext, createdByUserId: userId } });
    await audit("release.secret_set", name, environmentId, `${existing ? "Replaced" : "Saved"} V19 secret ${name}${environmentId ? ` for environment ${environmentId}` : " for every environment"} (value not recorded)`);
    return back(existing ? "replaced" : "saved");
  } catch {
    return back("unavailable");
  }
}
