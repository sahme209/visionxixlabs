import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { currentContext } from "@/lib/auth/currentContext";
import { record as auditRecord } from "@/lib/audit/secureAudit";
import type { CorrelationId, OrganizationId, UserId } from "@/lib/domain/ids";
import { assembleReleaseEvidence, EVIDENCE_REPO, EVIDENCE_SHA, releaseEvidenceZip } from "@/lib/releaseops/releaseEvidenceService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: noStore });

/**
 * GET /api/control/releases/evidence-pack?repository=owner/name&commit=<40-hex>[&format=zip|json]
 * Downloads the release evidence pack for one commit: approvals, deployments, checks (including SBOM,
 * provenance and signing checks), artifact digests, change tickets, audit events, one timeline, the audit
 * seal covering them, V19's signature and verification steps. `zip` (default) adds CSV views, VERIFY.md
 * and an offline verifier. Workspace members can export; the export itself is audited (best-effort).
 * Read-only: nothing is changed.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const c = await currentContext();
  if (!c.isAuthenticated || !c.organizationId || !c.userId || !c.roles.length) return fail("workspace_membership_required", 403);
  const organizationId = String(c.organizationId);
  const repositoryFullName = request.nextUrl.searchParams.get("repository")?.trim() ?? "";
  const commit = request.nextUrl.searchParams.get("commit")?.trim() ?? "";
  const format = request.nextUrl.searchParams.get("format") ?? "zip";
  if (!EVIDENCE_REPO.test(repositoryFullName) || !EVIDENCE_SHA.test(commit)) return fail("repository_and_full_commit_required", 400);
  if (format !== "zip" && format !== "json") return fail("format_must_be_zip_or_json", 400);
  try {
    const evidence = await assembleReleaseEvidence(organizationId, repositoryFullName, commit);
    try {
      await auditRecord({ organizationId: organizationId as OrganizationId, actorUserId: String(c.userId) as UserId, action: "audit.export", outcome: "success", entityRef: `release_evidence:${repositoryFullName}@${evidence.pack.subject.commitSha}`, correlationId: randomUUID() as CorrelationId, detail: { digest: evidence.digest, deployments: evidence.pack.summary.deployments, signed: Boolean(evidence.signature), format } });
    } catch { /* best-effort */ }
    const headers = { ...noStore, "X-V19-Evidence-Digest": evidence.digest };
    if (format === "json") return new NextResponse(evidence.json, { status: 200, headers: { ...headers, "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="${evidence.fileBase}.json"` } });
    const zip = await releaseEvidenceZip(evidence);
    return new NextResponse(new Uint8Array(zip), { status: 200, headers: { ...headers, "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${evidence.fileBase}.zip"` } });
  } catch {
    return fail("evidence_unavailable", 503);
  }
}
