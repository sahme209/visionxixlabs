/**
 * Certificate library: the TLS certificates a workspace depends on, with expiry tracking.
 *
 * GET    /api/v1/certificates[?environment=prod]  — list (scope cert:read), soonest expiry first, with
 *        each certificate's level (ok, expiring, expired) and days left.
 * PUT    /api/v1/certificates                     — add or refresh a certificate by name.
 *        Body: { name, pem? | host? + port?, environment?, warnDays? }. A PEM is the public chain, leaf
 *        first; input containing a private key is refused. A host is checked now and then every day.
 * DELETE /api/v1/certificates?name=…              — archive one (kept for the record, no longer tracked).
 *
 * Writes need `cert:manage` and a key owned by a current owner or admin, and are audited: certificates
 * feed the cert-gate:on deployment gate.
 */
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { resolveApiKeyOwner } from "@/lib/security/apiKeyOwner";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { DEFAULT_WARN_DAYS, MAX_CERTIFICATES, expiryStatus, parsePemChain, type CertificateFacts } from "@/lib/certificates/certificateInventory";
import { probeEndpointCertificate } from "@/lib/certificates/certificateProbe";

export const dynamic = "force-dynamic";

const NAME = z.string().trim().min(1).max(80).regex(/^[A-Za-z0-9 _.*-]+$/, "letters, digits, space, _ . * -");
const SLUG = z.string().trim().min(1).max(60).regex(/^[a-z0-9][a-z0-9_-]*$/, "an environment slug");
const bodySchema = z.object({
  name: NAME,
  pem: z.string().min(1).max(64 * 1024).optional(),
  host: z.string().trim().toLowerCase().min(1).max(253).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  environment: SLUG.nullable().optional(),
  warnDays: z.number().int().min(1).max(365).optional(),
}).strict()
  .refine((b) => Boolean(b.pem) !== Boolean(b.host), { message: "send either a pem or a host", path: ["pem"] })
  .refine((b) => b.port === undefined || Boolean(b.host), { message: "port goes with host", path: ["port"] });

const SELECT = { name: true, source: true, host: true, port: true, environment: true, warnDays: true, subject: true, issuer: true, sans: true, serialNumber: true, fingerprint256: true, notBefore: true, notAfter: true, chainLength: true, chainComplete: true, trusted: true, lastCheckedAt: true, lastError: true, archivedAt: true, createdBy: true, updatedAt: true } as const;
type Row = { name: string; source: string; host: string | null; port: number | null; environment: string | null; warnDays: number; subject: string; issuer: string; sans: string[]; serialNumber: string; fingerprint256: string; notBefore: Date; notAfter: Date; chainLength: number; chainComplete: boolean; trusted: boolean | null; lastCheckedAt: Date | null; lastError: string | null; archivedAt: Date | null; createdBy: string; updatedAt: Date };
const view = (r: Row, now = new Date()) => ({
  ...r, ...expiryStatus(r.notAfter, now, r.warnDays),
  notBefore: r.notBefore.toISOString(), notAfter: r.notAfter.toISOString(),
  lastCheckedAt: r.lastCheckedAt?.toISOString() ?? null, archivedAt: r.archivedAt?.toISOString() ?? null, updatedAt: r.updatedAt.toISOString(),
});

const bad = (error: string, detail?: string, status = 422) => NextResponse.json({ ok: false, error, ...(detail ? { detail } : {}) }, { status, headers: noStore });

export async function GET(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "cert:read", "GET /api/v1/certificates");
  if (auth instanceof NextResponse) return auth;
  const environment = new URL(req.url).searchParams.get("environment");
  const rows = await prisma.certificate.findMany({ where: { organizationId: auth.organizationId, archivedAt: null, ...(environment ? { environment } : {}) }, orderBy: { notAfter: "asc" }, take: MAX_CERTIFICATES, select: SELECT }).catch(() => undefined);
  if (rows === undefined) return NextResponse.json({ ok: false, error: "certificates_unavailable" }, { status: 503, headers: noStore });
  return NextResponse.json({ ok: true, data: rows.map((r) => view(r)) }, { headers: noStore });
}

async function adminWriter(req: NextRequest, route: string) {
  const auth = await changeApiAuth(req, "cert:manage", route);
  if (auth instanceof NextResponse) return auth;
  const owner = await resolveApiKeyOwner(auth.organizationId, auth.apiKeyId);
  if (owner === undefined) return NextResponse.json({ ok: false, error: "api_key_owner_unavailable" }, { status: 503, headers: noStore });
  if (!owner || !["owner", "admin"].includes(owner.role)) return NextResponse.json({ ok: false, error: "certificates_admin_only", detail: "Only a key owned by a workspace owner or admin can change the certificate library." }, { status: 403, headers: noStore });
  return { organizationId: auth.organizationId, apiKeyId: auth.apiKeyId, userId: owner.userId };
}

type Writer = { organizationId: string; apiKeyId: string; userId: string };
const audit = (w: Writer, kind: string, name: string, summary: string, detail: Record<string, unknown>) =>
  appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: w.organizationId, kind, subjectKind: "certificate", subjectId: name, outcome: "ok", summary, actorUserId: w.userId, detailJson: { apiKeyId: w.apiKeyId, ...detail } }).catch(() => false);

export async function PUT(req: NextRequest): Promise<NextResponse> {
  const writer = await adminWriter(req, "PUT /api/v1/certificates");
  if (writer instanceof NextResponse) return writer;
  const body = await readJson(req, 80 * 1024);
  if (body instanceof NextResponse) return body;
  // Checked before validation, so a pasted private key is never echoed back in an error.
  if (typeof body.value === "object" && body.value !== null && typeof (body.value as { pem?: unknown }).pem === "string" && /PRIVATE KEY/.test((body.value as { pem: string }).pem)) {
    return bad("private_key_refused", "Send only the public certificate chain. V19 never stores private keys.");
  }
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_payload", issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 422, headers: noStore });
  const b = parsed.data;
  const now = new Date();
  let facts: CertificateFacts;
  let trusted: boolean | null = null;
  if (b.pem) {
    const chain = parsePemChain(b.pem);
    if (!chain.ok) return bad(chain.error);
    facts = chain.facts;
  } else {
    const probe = await probeEndpointCertificate(b.host!, b.port ?? 443);
    if (!probe.ok) return bad("endpoint_check_failed", probe.error);
    facts = probe.facts;
    trusted = probe.trusted;
  }
  try {
    const where = { organizationId_name: { organizationId: writer.organizationId, name: b.name } };
    const previous = await prisma.certificate.findUnique({ where, select: SELECT });
    const data = {
      source: b.pem ? "uploaded" : "endpoint", host: b.host ?? null, port: b.host ? b.port ?? 443 : null,
      environment: b.environment === undefined ? previous?.environment ?? null : b.environment,
      warnDays: b.warnDays ?? previous?.warnDays ?? DEFAULT_WARN_DAYS,
      ...facts, trusted, lastCheckedAt: now, lastError: null, archivedAt: null,
      // A new certificate (different fingerprint) starts its expiry announcements again.
      ...(previous?.fingerprint256 !== facts.fingerprint256 ? { alertLevel: "ok" } : {}),
    };
    let row: Row;
    if (previous) {
      row = await prisma.certificate.update({ where, data, select: SELECT });
    } else {
      const count = await prisma.certificate.count({ where: { organizationId: writer.organizationId, archivedAt: null } });
      if (count >= MAX_CERTIFICATES) return bad("certificate_limit", `At most ${MAX_CERTIFICATES} certificates per workspace.`, 409);
      row = await prisma.certificate.create({ data: { organizationId: writer.organizationId, name: b.name, createdBy: writer.userId, ...data }, select: SELECT });
    }
    const kind = previous ? "certificate.updated" : "certificate.added";
    await audit(writer, kind, b.name, `${previous ? "Updated" : "Added"} the certificate ${b.name} (${facts.subject}, expires ${facts.notAfter.toISOString().slice(0, 10)})`, { source: data.source, environment: data.environment, fingerprint256: facts.fingerprint256, previousFingerprint256: previous?.fingerprint256 ?? null, notAfter: facts.notAfter.toISOString() });
    return NextResponse.json({ ok: true, data: view(row, now) }, { status: previous ? 200 : 201, headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "certificates_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  const writer = await adminWriter(req, "DELETE /api/v1/certificates");
  if (writer instanceof NextResponse) return writer;
  const name = NAME.safeParse(new URL(req.url).searchParams.get("name") ?? "");
  if (!name.success) return bad("invalid_name");
  try {
    const where = { organizationId_name: { organizationId: writer.organizationId, name: name.data } };
    const previous = await prisma.certificate.findUnique({ where, select: SELECT });
    if (!previous || previous.archivedAt) return bad("certificate_not_found", undefined, 404);
    await prisma.certificate.update({ where, data: { archivedAt: new Date() } });
    await audit(writer, "certificate.archived", name.data, `Archived the certificate ${name.data}`, { fingerprint256: previous.fingerprint256, environment: previous.environment, notAfter: previous.notAfter.toISOString() });
    return NextResponse.json({ ok: true, data: { archived: name.data } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "certificates_unavailable" }, { status: 503, headers: noStore });
  }
}
