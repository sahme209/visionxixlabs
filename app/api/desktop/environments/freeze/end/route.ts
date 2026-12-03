/**
 * POST /api/desktop/environments/freeze/end — end an active deployment freeze from the desktop app.
 * Body: { freezeReason: string, why: string }
 *
 * freezeReason names the freeze (the reason it was started with, as shown in its change window);
 * every environment frozen with exactly that reason is released. `why` is the person's explanation for
 * ending it early and is required: at least 10 characters and not a repeat of the freeze's reason
 * (lib/releaseops/freezeEndJustification, the same rule as the cockpit). Same authority as the cockpit: owners and admins (policy:manage);
 * a freeze longer than 24 hours (for example a peak-season freeze) needs an owner. Who ended it and why
 * are written to both audit logs.
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { prisma } from "@/lib/db";
import { applyDeploymentFreeze } from "@/lib/releaseops/deploymentFreezeStore";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { checkFreezeEndJustification } from "@/lib/releaseops/freezeEndJustification";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ ok: false, error, ...extra }, { status, headers: noStore });
const bodySchema = z.object({ freezeReason: z.string().trim().min(1).max(200), why: z.string().max(4_000) }).strict();

export async function POST(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "POST /api/desktop/environments/freeze/end", allowApiKey: false, requiredCapability: "policy:manage", requireWorkspaceAdmin: true });
  if (!session || session.credentialKind !== "desktop_session") return fail("desktop_session_required", 401);
  const raw = await request.text().catch(() => "");
  if (raw.length > 4_096) return fail("invalid_payload", 400);
  let json: unknown = null;
  try { json = JSON.parse(raw); } catch { /* invalid below */ }
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) return fail("invalid_payload", 400);
  const { freezeReason } = parsed.data;
  // Same rule as the cockpit: a fresh reason of at least 10 characters, not the freeze's own reason.
  const justification = checkFreezeEndJustification(parsed.data.why, freezeReason);
  if (!justification.ok) return fail(justification.error, 400, { message: justification.message });
  const why = justification.why;
  const organizationId = String(session.organizationId);
  const userId = String(session.userId);
  let out: Awaited<ReturnType<typeof applyDeploymentFreeze>>;
  try {
    out = await applyDeploymentFreeze(organizationId, { action: "end", reason: freezeReason, longFreezeEndAllowed: session.role === "owner" });
  } catch {
    return fail("freezes_unavailable", 503);
  }
  if (!out.ok) return fail(out.error, out.error === "owner_required_to_end_long_freeze" ? 403 : out.error === "no_matching_freeze" ? 404 : 409);
  try {
    await auditRecord({ organizationId: organizationId as OrganizationId, actorUserId: userId as UserId, action: "governance.update", outcome: "success", entityRef: "deployment_freeze", correlationId: randomUUID() as CorrelationId, detail: { kind: "deployment_freeze.end", reason: freezeReason, endedBecause: why, environments: out.environments, source: "desktop" } });
  } catch { /* best-effort; the release audit event below is the customer-visible record */ }
  try {
    await appendAuditEvent(prisma as unknown as AuditEventRepo, { organizationId, kind: "environment.freeze_end", subjectKind: "environment", subjectId: `freeze:${randomUUID()}`, summary: `Ended freeze "${freezeReason}" on ${out.environments.join(", ")} early: ${why}`, actorUserId: userId, detailJson: { source: "desktop", reason: freezeReason, endedBecause: why, environments: out.environments } });
  } catch {
    // The freeze is already lifted; say so rather than hide that the record failed.
    return NextResponse.json({ ok: true, data: { environments: out.environments, auditRecorded: false } }, { headers: noStore });
  }
  return NextResponse.json({ ok: true, data: { environments: out.environments, auditRecorded: true } }, { headers: noStore });
}
