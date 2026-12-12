import "server-only";

import { BATCH_JOB_SUBJECT } from "./batchActions";

/**
 * One evidence row per batch action: who asked, why, on which job, and what
 * happened. Built from the audit records batch actions write (requested +
 * outcome, linked by correlation id) plus Airflow DAG triggers, newest first.
 */
export type BatchEvidenceEntry = {
  id: string;
  at: string;
  provider: string;
  providerLabel: string;
  jobId: string;
  action: "trigger" | "pause" | "resume" | "cancel";
  reason: string | null;
  actor: string | null;
  status: "requested" | "completed" | "failed" | "refused" | "unknown";
  runId: string | null;
  errorCode: string | null;
};

type Row = { id: string; kind: string; subjectKind: string; subjectId: string; outcome: string; detailJson: unknown; actorUserId: string | null; correlationId: string | null; createdAt: Date };
export interface BatchEvidenceRepo {
  auditEvent: { findMany(args: { where: { organizationId: string; subjectKind: { in: string[] } }; orderBy: { createdAt: "desc" }; take: number }): Promise<Row[]> };
  user: { findMany(args: { where: { id: { in: string[] } }; select: { id: true; name: true; email: true } }): Promise<Array<{ id: string; name: string | null; email: string | null }>> };
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});
const text = (v: unknown, max = 300) => (typeof v === "string" && v ? v.slice(0, max) : null);

export async function readBatchEvidence(repo: BatchEvidenceRepo, organizationId: string): Promise<BatchEvidenceEntry[]> {
  const rows = await repo.auditEvent.findMany({ where: { organizationId, subjectKind: { in: [BATCH_JOB_SUBJECT, "airflow_dag_run"] } }, orderBy: { createdAt: "desc" }, take: 200 });
  const byCorrelation = new Map<string, Row[]>();
  const entries: BatchEvidenceEntry[] = [];
  for (const row of rows) {
    if (row.subjectKind === "airflow_dag_run") {
      if (row.kind !== "airflow.dag.triggered") continue;
      entries.push({ id: row.id, at: row.createdAt.toISOString(), provider: "airflow", providerLabel: "Airflow", jobId: text(row.subjectId) ?? "", action: "trigger", reason: null, actor: row.actorUserId, status: "completed", runId: text(row.subjectId), errorCode: null });
      continue;
    }
    const key = row.correlationId ?? row.id;
    byCorrelation.set(key, [...(byCorrelation.get(key) ?? []), row]);
  }
  for (const [key, group] of byCorrelation) {
    // Rows are newest first, so group[0] is the latest step of this action.
    const latest = group[0]; const requested = group.find((r) => r.kind.endsWith(".requested")) ?? group[group.length - 1];
    const d = { ...obj(requested.detailJson), ...obj(latest.detailJson) };
    const action = d.action === "pause" || d.action === "resume" || d.action === "cancel" ? d.action : "trigger";
    const step = latest.kind.split(".").pop();
    const status: BatchEvidenceEntry["status"] = step === "completed" ? "completed" : step === "refused" ? "refused" : step === "failed" ? (d.outcomeUnknown === true ? "unknown" : "failed") : "requested";
    entries.push({ id: key, at: requested.createdAt.toISOString(), provider: text(d.provider, 40) ?? "", providerLabel: text(d.providerLabel, 60) ?? "", jobId: text(d.jobId) ?? "", action, reason: text(d.reason, 500), actor: requested.actorUserId, status, runId: text(d.runId, 120), errorCode: text(d.errorCode, 80) });
  }
  entries.sort((a, b) => b.at.localeCompare(a.at));
  const top = entries.slice(0, 50);
  const ids = [...new Set(top.map((e) => e.actor).filter((v): v is string => Boolean(v)))];
  const users = ids.length ? await repo.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }) : [];
  const names = new Map(users.map((u) => [u.id, u.name || u.email || null]));
  return top.map((e) => ({ ...e, actor: e.actor ? names.get(e.actor) ?? "Workspace member" : null }));
}
