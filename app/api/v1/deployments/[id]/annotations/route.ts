/**
 * Deployment tags and notes.
 *
 * GET  /api/v1/deployments/{id}/annotations — the deployment's tags and notes, oldest note first.
 * POST /api/v1/deployments/{id}/annotations — body { addTags?: string[], removeTags?: string[],
 *      note?: { text, kind?: "note" | "incident" | "verification" | "rollback_reason", url? } }.
 *      Tags are labels to find deployments by (GET /api/v1/deployments?tag=...). Notes are append-only;
 *      text or links that look like a credential are refused. At most 20 tags and 100 notes.
 *
 * Auth: Bearer API key with `deploy:annotate`. Works on any deployment, finished or not.
 *
 * POST takes an optional Idempotency-Key header: a CI step that times out and sends the same note again
 * gets the first answer back instead of a second copy of the note.
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { idempotentRequest } from "@/lib/security/idempotentRequest";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { applyAnnotationChange, parseAnnotationChange, readNotes, readTags } from "@/lib/releaseops/deploymentAnnotations";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ID = /^[A-Za-z0-9_-]{1,100}$/;
const SELECT = { id: true, environmentId: true, tags: true, annotations: true, updatedAt: true } as const;
const notFound = () => NextResponse.json({ ok: false, error: "deployment_execution_not_found" }, { status: 404, headers: noStore });
const unavailable = () => NextResponse.json({ ok: false, error: "deployments_unavailable" }, { status: 503, headers: noStore });

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:annotate", "GET /api/v1/deployments/{id}/annotations");
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  if (!ID.test(id)) return notFound();
  try {
    const row = await prisma.deploymentExecution.findFirst({ where: { id, organizationId: auth.organizationId }, select: SELECT });
    if (!row) return notFound();
    return NextResponse.json({ ok: true, data: { id: row.id, environmentId: row.environmentId, tags: readTags(row.tags), notes: readNotes(row.annotations) } }, { headers: noStore });
  } catch {
    return unavailable();
  }
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "deploy:annotate", "POST /api/v1/deployments/{id}/annotations");
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  if (!ID.test(id)) return notFound();
  const body = await readJson(req, 16 * 1024);
  if (body instanceof NextResponse) return body;
  const change = parseAnnotationChange(body.value);
  if (!change.ok) return NextResponse.json(change, { status: 422, headers: noStore });
  return idempotentRequest(req, { organizationId: auth.organizationId, routePath: "POST /api/v1/deployments/{id}/annotations", body: { id, change: change.value }, headers: noStore, keepSuccessOnly: true }, async () => {
  const noteId = randomUUID();
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const row = await prisma.deploymentExecution.findFirst({ where: { id, organizationId: auth.organizationId }, select: SELECT });
      if (!row) return { status: 404, body: { ok: false, error: "deployment_execution_not_found" } };
      const next = applyAnnotationChange(row, change.value, { id: noteId, at: new Date(), apiKeyId: auth.apiKeyId, userId: null });
      if (!next.ok) return { status: 422, body: next as unknown as Record<string, unknown> };
      // Only write over the version read, so a note added at the same moment isn't lost.
      const written = await prisma.deploymentExecution.updateMany({ where: { id, organizationId: auth.organizationId, updatedAt: row.updatedAt }, data: { tags: next.value.tags, annotations: next.value.notes as unknown as object } });
      if (written.count === 1) {
        const { addTags, removeTags, note } = change.value;
        const parts = [addTags.length ? `tagged ${addTags.join(", ")}` : "", removeTags.length ? `untagged ${removeTags.join(", ")}` : "", note ? `added a ${note.kind.replace("_", " ")} note` : ""].filter(Boolean);
        await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: auth.organizationId, kind: "deployment.annotated", subjectKind: "deployment_execution", subjectId: id, outcome: "ok", summary: `Deployment ${parts.join("; ")}`.slice(0, 500), actorUserId: null, detailJson: { apiKeyId: auth.apiKeyId, addTags, removeTags, noteId: note ? noteId : null, noteKind: note?.kind ?? null } }).catch(() => false);
        return { status: 200, body: { ok: true, data: { id, tags: next.value.tags, notes: next.value.notes } } };
      }
    }
    return { status: 409, body: { ok: false, error: "annotations_conflict", detail: "Another change to this deployment's tags or notes landed at the same time. Retry." } };
  } catch {
    return { status: 503, body: { ok: false, error: "deployments_unavailable" } };
  }
  });
}
