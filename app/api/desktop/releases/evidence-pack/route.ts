/**
 * GET /api/desktop/releases/evidence-pack?repository=owner/name&commit=<40-hex>
 *
 * The desktop app's "Download evidence pack": the same signed pack as the cockpit, as a zip (evidence.json,
 * VERIFY.md, CSV views, signature, offline verifier). Any accepted workspace member can export; the export
 * is audited. Answers JSON { filename, contentType, base64, digest, signed, gaps, summary } so the app can
 * save the file however it runs. Read-only.
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { assembleReleaseEvidence, EVIDENCE_REPO, EVIDENCE_SHA, releaseEvidenceZip } from "@/lib/releaseops/releaseEvidenceService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/releases/evidence-pack", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: noStore });
  const repositoryFullName = request.nextUrl.searchParams.get("repository")?.trim() ?? "";
  const commit = request.nextUrl.searchParams.get("commit")?.trim() ?? "";
  if (!EVIDENCE_REPO.test(repositoryFullName) || !EVIDENCE_SHA.test(commit)) return NextResponse.json({ ok: false, error: "repository_and_full_commit_required" }, { status: 400, headers: noStore });
  const organizationId = String(session.organizationId);
  try {
    const evidence = await assembleReleaseEvidence(organizationId, repositoryFullName, commit);
    const zip = await releaseEvidenceZip(evidence);
    try {
      await auditRecord({ organizationId: organizationId as OrganizationId, actorUserId: String(session.userId) as UserId, action: "audit.export", outcome: "success", entityRef: `release_evidence:${repositoryFullName}@${evidence.pack.subject.commitSha}`, correlationId: randomUUID() as CorrelationId, detail: { digest: evidence.digest, deployments: evidence.pack.summary.deployments, signed: Boolean(evidence.signature), format: "zip", surface: "desktop" } });
    } catch { /* best-effort */ }
    return NextResponse.json({ ok: true, data: { filename: `${evidence.fileBase}.zip`, contentType: "application/zip", base64: zip.toString("base64"), digest: evidence.digest, signed: Boolean(evidence.signature), gaps: evidence.pack.gaps, summary: evidence.pack.summary } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "evidence_unavailable" }, { status: 503, headers: noStore });
  }
}
