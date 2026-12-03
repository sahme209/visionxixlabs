/**
 * Deployment status badges: one public SVG per repository and environment for a README or wiki.
 *
 * GET    /api/v1/badges                     — list active badges with their URLs (scope badge:manage).
 * PUT    /api/v1/badges                     — create a badge, or change its label. Body:
 *        { repository: "owner/repo", environment: "<slug>", label?, rotate? }. `rotate: true` issues a new
 *        URL and stops the old one working.
 * DELETE /api/v1/badges?repository=…&environment=… — revoke the badge; its URL stops working.
 *
 * Writes need `badge:manage` and a key owned by a current owner or admin, and are audited. The badge at
 * /api/badges/{token}.svg needs no sign-in and shows only the label, the version and the result.
 */
import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { changeApiAuth, noStore, readJson } from "@/lib/changes/apiAuth";
import { resolveApiKeyOwner } from "@/lib/security/apiKeyOwner";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { MAX_BADGES, MAX_LABEL, validLabel } from "@/lib/releaseops/deploymentBadge";

export const dynamic = "force-dynamic";

const REPO = z.string().regex(/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/);
const SLUG = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/);
const bodySchema = z.object({ repository: REPO, environment: SLUG, label: z.string().max(MAX_LABEL * 2).optional(), rotate: z.boolean().optional() }).strict();
const bad = (error: string, detail?: string, status = 422) => NextResponse.json({ ok: false, error, ...(detail ? { detail } : {}) }, { status, headers: noStore });
const unavailable = () => NextResponse.json({ ok: false, error: "badges_unavailable" }, { status: 503, headers: noStore });

type Row = { token: string; label: string; repositoryFullName: string; environmentId: string; createdAt: Date };
function view(req: NextRequest, r: Row, slug: string) {
  const url = `${new URL(req.url).origin}/api/badges/${r.token}.svg`;
  return { repository: r.repositoryFullName, environment: slug, label: r.label, url, markdown: `![${r.label}](${url})`, createdAt: r.createdAt.toISOString() };
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const auth = await changeApiAuth(req, "badge:manage", "GET /api/v1/badges");
  if (auth instanceof NextResponse) return auth;
  try {
    const rows = await prisma.deploymentBadge.findMany({ where: { organizationId: auth.organizationId, revokedAt: null }, orderBy: { createdAt: "asc" }, take: MAX_BADGES, select: { token: true, label: true, repositoryFullName: true, environmentId: true, createdAt: true } });
    const envs = await prisma.environment.findMany({ where: { organizationId: auth.organizationId, id: { in: [...new Set(rows.map((r) => r.environmentId))] } }, select: { id: true, slug: true } });
    const slug = new Map(envs.map((e) => [e.id, e.slug]));
    return NextResponse.json({ ok: true, data: rows.map((r) => view(req, r, slug.get(r.environmentId) ?? "")) }, { headers: noStore });
  } catch {
    return unavailable();
  }
}

async function adminWriter(req: NextRequest, route: string) {
  const auth = await changeApiAuth(req, "badge:manage", route);
  if (auth instanceof NextResponse) return auth;
  const owner = await resolveApiKeyOwner(auth.organizationId, auth.apiKeyId);
  if (owner === undefined) return NextResponse.json({ ok: false, error: "api_key_owner_unavailable" }, { status: 503, headers: noStore });
  if (!owner || !["owner", "admin"].includes(owner.role)) return bad("badges_admin_only", "Only a key owned by a workspace owner or admin can publish or revoke a badge.", 403);
  return { organizationId: auth.organizationId, apiKeyId: auth.apiKeyId, userId: owner.userId };
}
type Writer = { organizationId: string; apiKeyId: string; userId: string };
const audit = (w: Writer, kind: string, subject: string, summary: string, detail: Record<string, unknown>) =>
  appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId: w.organizationId, kind, subjectKind: "deployment_badge", subjectId: subject, outcome: "ok", summary, actorUserId: w.userId, detailJson: { apiKeyId: w.apiKeyId, ...detail } }).catch(() => false);

export async function PUT(req: NextRequest): Promise<NextResponse> {
  const writer = await adminWriter(req, "PUT /api/v1/badges");
  if (writer instanceof NextResponse) return writer;
  const body = await readJson(req, 4 * 1024);
  if (body instanceof NextResponse) return body;
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_payload", issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 422, headers: noStore });
  const b = parsed.data;
  const label = b.label === undefined ? null : validLabel(b.label);
  if (b.label !== undefined && !label) return bad("invalid_label", `1–${MAX_LABEL} letters, digits, spaces and . _ : / - ( )`);
  try {
    const env = await prisma.environment.findFirst({ where: { organizationId: writer.organizationId, slug: b.environment }, select: { id: true, name: true } });
    if (!env) return bad("environment_not_found", undefined, 404);
    const key = { organizationId: writer.organizationId, environmentId: env.id, repositoryFullName: b.repository };
    const subject = `${b.repository}@${b.environment}`;
    const current = await prisma.deploymentBadge.findFirst({ where: { ...key, revokedAt: null }, select: { id: true, token: true, label: true, repositoryFullName: true, environmentId: true, createdAt: true } });
    if (current && !b.rotate) {
      if (!label || label === current.label) return NextResponse.json({ ok: true, data: view(req, current, b.environment) }, { headers: noStore });
      const row = await prisma.deploymentBadge.update({ where: { id: current.id }, data: { label }, select: { token: true, label: true, repositoryFullName: true, environmentId: true, createdAt: true } });
      await audit(writer, "deployment_badge.updated", subject, `Relabelled the deployment badge for ${subject} to "${label}"`, { label });
      return NextResponse.json({ ok: true, data: view(req, row, b.environment) }, { headers: noStore });
    }
    if (!current) {
      const count = await prisma.deploymentBadge.count({ where: { organizationId: writer.organizationId, revokedAt: null } });
      if (count >= MAX_BADGES) return bad("badge_limit", `At most ${MAX_BADGES} badges per workspace.`, 409);
    } else {
      await prisma.deploymentBadge.update({ where: { id: current.id }, data: { revokedAt: new Date() } });
    }
    const row = await prisma.deploymentBadge.create({
      data: { ...key, label: label ?? current?.label ?? env.name.slice(0, MAX_LABEL), token: randomBytes(24).toString("base64url"), createdBy: writer.userId },
      select: { token: true, label: true, repositoryFullName: true, environmentId: true, createdAt: true },
    });
    await audit(writer, current ? "deployment_badge.rotated" : "deployment_badge.created", subject, `${current ? "Issued a new URL for" : "Published"} the deployment badge for ${subject}`, { label: row.label });
    return NextResponse.json({ ok: true, data: view(req, row, b.environment) }, { status: current ? 200 : 201, headers: noStore });
  } catch {
    return unavailable();
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  const writer = await adminWriter(req, "DELETE /api/v1/badges");
  if (writer instanceof NextResponse) return writer;
  const params = new URL(req.url).searchParams;
  const repo = REPO.safeParse(params.get("repository") ?? "");
  const slug = SLUG.safeParse(params.get("environment") ?? "");
  if (!repo.success || !slug.success) return bad("invalid_query", "repository=owner/repo&environment=<slug>");
  try {
    const env = await prisma.environment.findFirst({ where: { organizationId: writer.organizationId, slug: slug.data }, select: { id: true } });
    const revoked = env ? await prisma.deploymentBadge.updateMany({ where: { organizationId: writer.organizationId, environmentId: env.id, repositoryFullName: repo.data, revokedAt: null }, data: { revokedAt: new Date() } }) : { count: 0 };
    if (revoked.count === 0) return bad("badge_not_found", undefined, 404);
    const subject = `${repo.data}@${slug.data}`;
    await audit(writer, "deployment_badge.revoked", subject, `Revoked the deployment badge for ${subject}`, {});
    return NextResponse.json({ ok: true, data: { revoked: subject } }, { headers: noStore });
  } catch {
    return unavailable();
  }
}
