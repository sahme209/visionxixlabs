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
import { reachGlance, type ReachData } from "./reach";
import { tfPlanCountsWords } from "@/lib/tfPlan/tfPlanRules";
import type { PackReachRecord } from "@/lib/releaseops/releaseEvidencePack";

const DIGEST = /^[a-f0-9]{64}$/;

export interface ReachRecordView { subjectKind: string; subjectId: string; userId: string; decision: string; digest: string; seen: "same" | "changed" | "not_opened"; recordedAt: string; by?: string | null; reached?: string | null }

export async function recordReachDecision(input: { organizationId: string; userId: string; subject: ReachSubjectRef; decision: "approve" | "reject"; seenDigest?: unknown }): Promise<ReachRecordView | null> {
  try {
    const data = await readReach(input.organizationId, input.subject);
    if (!data) return null;
    const seenDigest = typeof input.seenDigest === "string" && DIGEST.test(input.seenDigest) ? input.seenDigest : null;
    const seen = seenDigest === null ? "not_opened" : seenDigest === data.digest ? "same" : "changed";
    const subjectKind = input.subject.kind === "approval" ? "deploy_approval" : input.subject.kind === "release_run" ? "release_pause" : "gateway_request";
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

/** The reach recorded on these subjects, newest first, for the approvals lists and evidence: who decided, and what it reached then. */
export async function listReachRecords(organizationId: string, subjectIds: readonly string[]): Promise<ReachRecordView[]> {
  if (subjectIds.length === 0) return [];
  const rows = await prisma.approvalReach.findMany({ where: { organizationId, subjectId: { in: [...subjectIds].slice(0, 100) } }, orderBy: { createdAt: "desc" }, take: 200, select: { subjectKind: true, subjectId: true, userId: true, decision: true, digest: true, seen: true, createdAt: true, snapshot: true } }).catch(() => []);
  const people = rows.length ? await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { id: true, name: true, email: true } }).catch(() => []) : [];
  return rows.map((r) => {
    const person = people.find((p) => p.id === r.userId);
    return {
      subjectKind: r.subjectKind, subjectId: r.subjectId, userId: r.userId, decision: r.decision, digest: r.digest,
      seen: r.seen === "same" || r.seen === "changed" ? r.seen : "not_opened", recordedAt: r.createdAt.toISOString(),
      by: person?.name ?? person?.email ?? null, reached: reachedFrom(r.snapshot),
    };
  });
}

/** The one-line headline of a recorded snapshot ("Reaches 2 apps and 3 secrets in Production"), or null when it can't be read. */
function reachedFrom(snapshot: unknown): string | null {
  try {
    const data = snapshot as ReachData;
    if (!data || !Array.isArray(data.apps) || !Array.isArray(data.history)) return null;
    return reachGlance(data).headline;
  } catch {
    return null;
  }
}

/**
 * Reach recorded on these deploy approvals, for the release evidence pack: what each decision's change
 * touched at that moment, by name and version (never a secret value), and whether the person deciding had
 * opened the picture.
 */
export async function listReachForEvidence(organizationId: string, approvalIds: readonly string[]): Promise<PackReachRecord[]> {
  if (approvalIds.length === 0) return [];
  const rows = await prisma.approvalReach.findMany({ where: { organizationId, subjectKind: "deploy_approval", subjectId: { in: [...approvalIds].slice(0, 500) } }, orderBy: { createdAt: "asc" }, take: 500, select: { id: true, subjectId: true, userId: true, decision: true, digest: true, seen: true, createdAt: true, snapshot: true } }).catch(() => []);
  const people = rows.length ? await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { id: true, email: true } }).catch(() => []) : [];
  return rows.map((r) => {
    const data = r.snapshot as unknown as Partial<ReachData> | null;
    const history = Array.isArray(data?.history) ? data!.history : [];
    return {
      id: r.id, approvalId: r.subjectId, by: people.find((p) => p.id === r.userId)?.email ?? r.userId, decision: r.decision === "reject" ? "reject" : "approve",
      recordedAt: r.createdAt.toISOString(), digest: r.digest, seen: r.seen === "same" || r.seen === "changed" ? r.seen : "not_opened",
      environment: data?.environment?.name ?? null,
      apps: (data?.apps ?? []).map((a) => a.name).sort(),
      customers: (data?.customers ?? []).map((c) => `${c.key}:${c.value}`).sort(),
      secrets: (data?.secrets ?? []).map((s) => `${s.name}@v${s.version}`).sort(),
      flags: (data?.flags ?? []).map((f) => `${f.key}@${f.rolloutPercent}%`).sort(),
      codeAreas: data?.code?.state === "read" ? data.code.areas.map((a) => a.area).sort() : [],
      lastTimes: history.length, lastTimesWentWrong: history.filter((h) => ["incident", "rolled_back", "failed", "health_failed"].includes(h.outcome)).length,
      kubernetes: kubeLine(data),
      dependencies: depsLine(data),
      workflows: workflowsLine(data),
      dockerfiles: dockerfilesLine(data),
      terraform: terraformLine(data),
      terraformPlan: terraformPlanLine(data),
      commits: commitsLine(data),
    };
  });
}

/** "stop: data-delete, cluster-admin" from a recorded snapshot's Kubernetes change review, or null. */
function kubeLine(data: Partial<ReachData> | null): string | null {
  const kube = data?.code?.state === "read" ? data.code.kube : undefined;
  if (!kube || typeof kube.verdict !== "string") return null;
  const rules = [...new Set((Array.isArray(kube.findings) ? kube.findings : []).map((f) => f.rule))];
  return `${kube.verdict}${rules.length ? `: ${rules.join(", ")}` : ""}`;
}

/** "look: major-bump, install-script (3 new, 12 upgraded)" from a recorded snapshot's dependency change review, or null. */
function depsLine(data: Partial<ReachData> | null): string | null {
  const deps = data?.code?.state === "read" ? data.code.deps : undefined;
  if (!deps || typeof deps.verdict !== "string") return null;
  const rules = [...new Set((Array.isArray(deps.findings) ? deps.findings : []).map((f) => f.rule))];
  const c = deps.counts;
  const moved = c ? [c.added ? `${c.added} new` : null, c.upgraded ? `${c.upgraded} upgraded` : null, c.downgraded ? `${c.downgraded} downgraded` : null, c.removed ? `${c.removed} removed` : null].filter(Boolean).join(", ") : "";
  return `${deps.verdict}${rules.length ? `: ${rules.join(", ")}` : ""}${moved ? ` (${moved})` : ""}`;
}

/** "look: id-token, unpinned-action" from a recorded snapshot's workflow change review, or null. */
function workflowsLine(data: Partial<ReachData> | null): string | null {
  const wf = data?.code?.state === "read" ? data.code.workflows : undefined;
  if (!wf || typeof wf.verdict !== "string") return null;
  const rules = [...new Set((Array.isArray(wf.findings) ? wf.findings : []).map((f) => f.rule))];
  return `${wf.verdict}${rules.length ? `: ${rules.join(", ")}` : ""}`;
}

/** "look: base-unpinned, runs-as-root" from a recorded snapshot's Dockerfile change review, or null. */
function dockerfilesLine(data: Partial<ReachData> | null): string | null {
  const df = data?.code?.state === "read" ? data.code.dockerfiles : undefined;
  if (!df || typeof df.verdict !== "string") return null;
  const rules = [...new Set((Array.isArray(df.findings) ? df.findings : []).map((f) => f.rule))];
  return `${df.verdict}${rules.length ? `: ${rules.join(", ")}` : ""}`;
}

/** "look: open-to-world, module-unpinned" from a recorded snapshot's Terraform change review, or null. */
function terraformLine(data: Partial<ReachData> | null): string | null {
  const tf = data?.code?.state === "read" ? data.code.terraform : undefined;
  if (!tf || typeof tf.verdict !== "string") return null;
  const rules = [...new Set((Array.isArray(tf.findings) ? tf.findings : []).map((f) => f.rule))];
  return `${tf.verdict}${rules.length ? `: ${rules.join(", ")}` : ""}`;
}

/** "look: data-replaced, drift-found (2 to create, 1 to replace)" from a recorded snapshot's Terraform plan review, or null. */
function terraformPlanLine(data: Partial<ReachData> | null): string | null {
  const plan = data?.code?.tfPlan;
  if (!plan || typeof plan.verdict !== "string") return null;
  const rules = [...new Set((Array.isArray(plan.findings) ? plan.findings : []).map((f) => f.rule))];
  return `${plan.verdict}${rules.length ? `: ${rules.join(", ")}` : ""}${plan.counts ? ` (${tfPlanCountsWords(plan.counts)})` : ""}`;
}

/** "4 commits; tickets PAY-12, #88" from a recorded snapshot's commit list, or null when none was listed. */
function commitsLine(data: Partial<ReachData> | null): string | null {
  const c = data?.code?.state === "read" ? data.code.commits : undefined;
  if (!c || typeof c.total !== "number") return null;
  const tickets = Array.isArray(c.tickets) ? c.tickets : [];
  return `${c.total} ${c.total === 1 ? "commit" : "commits"}${tickets.length ? `; tickets ${tickets.join(", ")}` : ""}`;
}

/** Records the reach once the decision's response has been sent, so the decision never waits on GitHub. */
export function recordReachAfterDecision(input: Parameters<typeof recordReachDecision>[0]): void {
  const run = () => recordReachDecision(input).then(() => undefined);
  try { after(run); } catch { void run(); }
}
