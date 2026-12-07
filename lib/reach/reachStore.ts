import "server-only";
/**
 * Records the Reach of a change with each decision on it (approve or reject), so the approval carries
 * what the change touched at that moment, and whether the person deciding opened the picture. Called by
 * the four decision routes after the decision is saved; best-effort, so a records outage never blocks a
 * decision that already happened. Audit entry reach.recorded carries the digest, never secret values
 * (V19 records secret names and versions only).
 */
import { after } from "next/server";
import { prisma } from "@/lib/db";
import { appendAuditEvent, type AuditEventRepo } from "@/lib/releaseops/auditEventResponder";
import { readReach, type ReachSubjectRef } from "./reachRead";

const DIGEST = /^[a-f0-9]{64}$/;

export interface ReachRecordView { subjectKind: string; subjectId: string; userId: string; decision: string; digest: string; seen: "same" | "changed" | "not_opened"; recordedAt: string }

export async function recordReachDecision(input: { organizationId: string; userId: string; subject: ReachSubjectRef; decision: "approve" | "reject"; seenDigest?: unknown }): Promise<ReachRecordView | null> {
  try {
    const data = await readReach(input.organizationId, input.subject);
    if (!data) return null;
    const seenDigest = typeof input.seenDigest === "string" && DIGEST.test(input.seenDigest) ? input.seenDigest : null;
    const seen = seenDigest === null ? "not_opened" : seenDigest === data.digest ? "same" : "changed";
    const subjectKind = input.subject.kind === "approval" ? "deploy_approval" : "gateway_request";
    const row = await prisma.approvalReach.create({ data: { organizationId: input.organizationId, subjectKind, subjectId: input.subject.id, userId: input.userId, decision: input.decision, digest: data.digest, seenDigest, seen, snapshot: data as unknown as object } });
    const counts = `${data.apps.length} apps, ${data.customers.length} customer labels, ${data.secrets.length} secrets, ${data.flags.length} live flags, ${data.history.filter((h) => ["incident", "rolled_back", "failed", "health_failed"].includes(h.outcome)).length} of the last ${data.history.length} releases went wrong`;
    await appendAuditEvent(prisma as unknown as AuditEventRepo, {
      organizationId: input.organizationId, actorUserId: input.userId, correlationId: `reach_${row.id}`, kind: "reach.recorded",
      subjectKind: data.environment ? "environment" : "workspace", subjectId: data.environment?.id ?? input.organizationId,
      summary: `Reach recorded with ${input.decision === "approve" ? "an approval" : "a rejection"} (${seen === "same" ? "the picture the approver saw" : seen === "changed" ? "it changed after they looked" : "they did not open it"}): ${counts}.`.slice(0, 400),
      detailJson: { reachId: row.id, subjectKind, subjectId: input.subject.id, digest: data.digest, seenDigest, seen, codeAreas: data.code.areas.map((a) => a.area), secrets: data.secrets.map((s) => `${s.name}@v${s.version}`) },
    }).catch(() => undefined);
    return { subjectKind, subjectId: input.subject.id, userId: input.userId, decision: input.decision, digest: data.digest, seen, recordedAt: row.createdAt.toISOString() };
  } catch {
    return null;
  }
}

/** The reach recorded on these subjects, newest first, for the approvals lists and evidence. */
export async function listReachRecords(organizationId: string, subjectIds: readonly string[]): Promise<ReachRecordView[]> {
  if (subjectIds.length === 0) return [];
  const rows = await prisma.approvalReach.findMany({ where: { organizationId, subjectId: { in: [...subjectIds].slice(0, 100) } }, orderBy: { createdAt: "desc" }, take: 200, select: { subjectKind: true, subjectId: true, userId: true, decision: true, digest: true, seen: true, createdAt: true } }).catch(() => []);
  return rows.map((r) => ({ ...r, seen: r.seen === "same" || r.seen === "changed" ? r.seen : "not_opened", recordedAt: r.createdAt.toISOString() }));
}

/** Records the reach once the decision's response has been sent, so the decision never waits on GitHub. */
export function recordReachAfterDecision(input: Parameters<typeof recordReachDecision>[0]): void {
  const run = () => recordReachDecision(input).then(() => undefined);
  try { after(run); } catch { void run(); }
}
