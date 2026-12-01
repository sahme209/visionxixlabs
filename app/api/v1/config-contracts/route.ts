/**
 * Config contracts: what a change target's content must look like before any stage is allowed.
 *
 * GET    /api/v1/config-contracts                 — list (scope change:submit).
 * PUT    /api/v1/config-contracts                 — create or replace the contract for a target.
 *        Body: { target ("exact" or "prefix/*"), format: json | lines | text, maxBytes?, maxEntries?,
 *                fieldCount?, fieldDelimiter?, requiredKeys?, maxGrowthPercent? }
 * DELETE /api/v1/config-contracts?target=…        — remove one.
 *
 * Writes need `change:contracts` and a key owned by a current owner or admin, and are audited: removing
 * or loosening a contract weakens a safety control, so it is attributable like one.
 */
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { resolveApiKeyOwner } from "@/lib/security/apiKeyOwner";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { CONTRACT_FORMATS } from "@/lib/changes/configContract";

export const dynamic = "force-dynamic";

const TARGET = z.string().trim().min(1).max(300).refine((t) => !t.slice(0, -1).includes("*"), "only a trailing * is allowed");
const bodySchema = z.object({
  target: TARGET,
  format: z.enum(CONTRACT_FORMATS),
  maxBytes: z.number().int().min(1).max(1_048_576).optional(),
  maxEntries: z.number().int().min(1).max(10_000_000).optional(),
  fieldCount: z.number().int().min(1).max(1000).optional(),
  fieldDelimiter: z.string().min(1).max(4).optional(),
  requiredKeys: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
  maxGrowthPercent: z.number().int().min(0).max(10_000).optional(),
}).strict().refine((b) => b.fieldCount === undefined || b.format === "lines", { message: "fieldCount applies to the lines format", path: ["fieldCount"] })
  .refine((b) => !b.requiredKeys?.length || b.format === "json", { message: "requiredKeys applies to the json format", path: ["requiredKeys"] });

const SELECT = { target: true, format: true, maxBytes: true, maxEntries: true, fieldCount: true, fieldDelimiter: true, requiredKeys: true, maxGrowthPercent: true, createdBy: true, updatedAt: true } as const;
const view = (r: { updatedAt: Date } & Record<string, unknown>) => ({ ...r, updatedAt: r.updatedAt.toISOString() });

export async function GET(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "change:submit", "GET /api/v1/config-contracts");
  if (auth instanceof NextResponse) return auth;
  const rows = await prisma.configContract.findMany({ where: { organizationId: auth.organizationId }, orderBy: { target: "asc" }, take: 500, select: SELECT }).catch(() => undefined);
  if (rows === undefined) return NextResponse.json({ ok: false, error: "config_contracts_unavailable" }, { status: 503, headers: noStore });
  return NextResponse.json({ ok: true, data: rows.map(view) }, { headers: noStore });
}

async function adminWriter(req: NextRequest, route: string) {
  const auth = await changeApiAuth(req, "change:contracts", route);
  if (auth instanceof NextResponse) return auth;
  const owner = await resolveApiKeyOwner(auth.organizationId, auth.apiKeyId);
  if (owner === undefined) return NextResponse.json({ ok: false, error: "api_key_owner_unavailable" }, { status: 503, headers: noStore });
  if (!owner || !["owner", "admin"].includes(owner.role)) return NextResponse.json({ ok: false, error: "contracts_admin_only", detail: "Only a key owned by a workspace owner or admin can change config contracts." }, { status: 403, headers: noStore });
  return { organizationId: auth.organizationId, apiKeyId: auth.apiKeyId, userId: owner.userId };
}

const audit = (w: { organizationId: string; apiKeyId: string; userId: string }, kind: string, summary: string, detail: unknown) =>
  appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: w.organizationId, kind, subjectKind: "config_contract", subjectId: String((detail as { target?: string }).target ?? ""), outcome: "ok", summary, actorUserId: w.userId, detailJson: { apiKeyId: w.apiKeyId, ...(detail as object) } }).catch(() => false);

export async function PUT(req: NextRequest): Promise<NextResponse> {
  const writer = await adminWriter(req, "PUT /api/v1/config-contracts");
  if (writer instanceof NextResponse) return writer;
  const body = await readJson(req, 8 * 1024);
  if (body instanceof NextResponse) return body;
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_payload", issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 422, headers: noStore });
  const b = parsed.data;
  const data = { format: b.format, maxBytes: b.maxBytes ?? null, maxEntries: b.maxEntries ?? null, fieldCount: b.fieldCount ?? null, fieldDelimiter: b.fieldDelimiter ?? ",", requiredKeys: b.requiredKeys ?? [], maxGrowthPercent: b.maxGrowthPercent ?? null };
  try {
    const previous = await prisma.configContract.findUnique({ where: { organizationId_target: { organizationId: writer.organizationId, target: b.target } }, select: SELECT });
    const row = await prisma.configContract.upsert({ where: { organizationId_target: { organizationId: writer.organizationId, target: b.target } }, create: { organizationId: writer.organizationId, target: b.target, createdBy: writer.userId, ...data }, update: data, select: SELECT });
    await audit(writer, previous ? "config_contract.updated" : "config_contract.created", `${previous ? "Updated" : "Created"} the config contract for ${b.target}`, { target: b.target, before: previous ? view(previous) : null, after: data });
    return NextResponse.json({ ok: true, data: view(row) }, { status: previous ? 200 : 201, headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "config_contracts_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  const writer = await adminWriter(req, "DELETE /api/v1/config-contracts");
  if (writer instanceof NextResponse) return writer;
  const target = TARGET.safeParse(new URL(req.url).searchParams.get("target") ?? "");
  if (!target.success) return NextResponse.json({ ok: false, error: "invalid_target" }, { status: 422, headers: noStore });
  try {
    const previous = await prisma.configContract.findUnique({ where: { organizationId_target: { organizationId: writer.organizationId, target: target.data } }, select: SELECT });
    if (!previous) return NextResponse.json({ ok: false, error: "config_contract_not_found" }, { status: 404, headers: noStore });
    await prisma.configContract.delete({ where: { organizationId_target: { organizationId: writer.organizationId, target: target.data } } });
    await audit(writer, "config_contract.removed", `Removed the config contract for ${target.data}`, { target: target.data, before: view(previous) });
    return NextResponse.json({ ok: true, data: { removed: target.data } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "config_contracts_unavailable" }, { status: 503, headers: noStore });
  }
}
