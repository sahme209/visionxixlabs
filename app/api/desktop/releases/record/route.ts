/**
 * GET /api/desktop/releases/record?repository=owner/name&commit=<40-hex>
 *
 * The desktop app's "See the record": the parts of the release evidence pack the Custody thread picture
 * reads (approvals, deployments, checks, artifact digests, the audit seal and the listed gaps), plus the
 * pack digest. Any accepted workspace member can read it; reading it is audited like an export. Read-only.
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { custodyRecordOf } from "@/lib/releaseops/custodyThread";
import { assembleReleaseEvidence, EVIDENCE_REPO, EVIDENCE_SHA } from "@/lib/releaseops/releaseEvidenceService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, { requiredScope: "pipeline:read", route: "GET /api/desktop/releases/record", allowApiKey: false });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401, headers: noStore });
  const repositoryFullName = request.nextUrl.searchParams.get("repository")?.trim() ?? "";
  const commit = request.nextUrl.searchParams.get("commit")?.trim() ?? "";
  if (!EVIDENCE_REPO.test(repositoryFullName) || !EVIDENCE_SHA.test(commit)) return NextResponse.json({ ok: false, error: "repository_and_full_commit_required" }, { status: 400, headers: noStore });
  const organizationId = String(session.organizationId);
  try {
    const evidence = await assembleReleaseEvidence(organizationId, repositoryFullName, commit);
    try {
      await auditRecord({ organizationId: organizationId as OrganizationId, actorUserId: String(session.userId) as UserId, action: "audit.export", outcome: "success", entityRef: `release_evidence:${repositoryFullName}@${evidence.pack.subject.commitSha}`, correlationId: randomUUID() as CorrelationId, detail: { digest: evidence.digest, deployments: evidence.pack.summary.deployments, signed: Boolean(evidence.signature), format: "record", surface: "desktop" } });
    } catch { /* best-effort */ }
    return NextResponse.json({ ok: true, data: { record: custodyRecordOf(evidence.pack), digest: evidence.digest, signed: Boolean(evidence.signature) } }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, error: "evidence_unavailable" }, { status: 503, headers: noStore });
  }
}
