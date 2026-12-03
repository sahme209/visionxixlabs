/**
 * The one workspace record the sample first deploy leaves: an audit note that a member finished
 * the walkthrough, with the sample receipt's head hash. It says plainly that it was sample data
 * and nothing was deployed, so it can never be read as a real deployment. Recorded once per
 * workspace; later runs are not recorded again. Shared by the web cockpit and the desktop app.
 */
import { appendAuditEvent, type AuditEventRepo } from "../releaseops/auditEventResponder";
import { HEAD_HASH } from "./firstDeployTour";

export const SAMPLE_DEPLOY_EVENT = "onboarding.sample_deploy_completed";

export type SampleDeployRecordResult = { ok: true; recorded: boolean } | { ok: false; status: number; error: string };

/** True when this workspace already has the record; null when it could not be read. */
export async function sampleDeployDone(repo: AuditEventRepo, organizationId: string): Promise<boolean | null> {
  try {
    const rows = await repo.auditEvent.findMany({ where: { organizationId, kind: SAMPLE_DEPLOY_EVENT }, orderBy: { createdAt: "desc" }, take: 1 });
    return rows.length > 0;
  } catch {
    return null;
  }
}

export async function recordSampleDeploy(repo: AuditEventRepo, input: { organizationId: string; userId: string; headHash: unknown; via: "web" | "desktop" }): Promise<SampleDeployRecordResult> {
  if (typeof input.headHash !== "string" || !HEAD_HASH.test(input.headHash)) return { ok: false, status: 400, error: "invalid_head_hash" };
  const done = await sampleDeployDone(repo, input.organizationId);
  if (done === null) return { ok: false, status: 503, error: "audit_unavailable" };
  if (done) return { ok: true, recorded: false };
  const ok = await appendAuditEvent(repo, {
    organizationId: input.organizationId, kind: SAMPLE_DEPLOY_EVENT, subjectKind: "workspace", subjectId: input.organizationId,
    summary: `Finished the sample first deploy in the ${input.via === "web" ? "web cockpit" : "desktop app"}. Sample data only; nothing was deployed.`,
    actorUserId: input.userId, detailJson: { sample: true, via: input.via, receiptHeadHash: input.headHash },
  });
  return ok ? { ok: true, recorded: true } : { ok: false, status: 503, error: "audit_unavailable" };
}
