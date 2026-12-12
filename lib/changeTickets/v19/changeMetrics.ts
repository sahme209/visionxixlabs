/**
 * How a team's changes went: the numbers Jira Service Management and ServiceNow report for change
 * management (change success rate, emergency share, time to approve), worked out from V19's own
 * tickets, and the CSV an auditor asks for. Pure: no runtime imports, so the desktop can use it.
 */
export interface MetricTicket {
  number: number; state: string; changeType: string; createdAt: Date; closure: { outcome?: unknown } | null;
  approvals: ReadonlyArray<{ userId: string; at: string }>; reviewOverdue: boolean;
}
export interface TicketMetrics {
  days: number; raised: number; open: number; rejected: number; withdrawn: number;
  successful: number; withIssues: number; failed: number; notImplemented: number;
  /** Successful (with or without issues) out of those deployed; null until 3 have been deployed. */
  successRate: number | null;
  emergency: number; standard: number; overdueReviews: number;
  /** Median minutes from raising to the last approval a person gave; null with fewer than 3. */
  medianApprovalMinutes: number | null;
}
export const METRIC_MIN_SAMPLE = 3;

const outcomeOf = (t: MetricTicket) => (t.closure && typeof t.closure.outcome === "string" ? t.closure.outcome : null);

export function ticketMetrics(rows: readonly MetricTicket[], now: Date, days: number): TicketMetrics {
  const since = now.getTime() - days * 86_400_000;
  const inRange = rows.filter((t) => t.createdAt.getTime() >= since);
  const m: TicketMetrics = { days, raised: inRange.length, open: 0, rejected: 0, withdrawn: 0, successful: 0, withIssues: 0, failed: 0, notImplemented: 0, successRate: null, emergency: 0, standard: 0, overdueReviews: 0, medianApprovalMinutes: null };
  const waits: number[] = [];
  for (const t of inRange) {
    if (t.changeType === "emergency") m.emergency += 1;
    if (t.changeType === "standard") m.standard += 1;
    if (t.reviewOverdue) m.overdueReviews += 1;
    const outcome = outcomeOf(t);
    if (outcome === "successful") m.successful += 1;
    else if (outcome === "successful_with_issues") m.withIssues += 1;
    else if (outcome === "failed") m.failed += 1;
    else if (outcome === "not_implemented") m.notImplemented += 1;
    else if (t.state === "rejected") m.rejected += 1;
    else if (t.state === "cancelled") m.withdrawn += 1;
    else m.open += 1;
    const people = t.approvals.filter((a) => !a.userId.startsWith("standard:")).map((a) => Date.parse(a.at)).filter(Number.isFinite);
    if (people.length && (t.state === "approved" || t.state === "closed")) waits.push((Math.max(...people) - t.createdAt.getTime()) / 60_000);
  }
  const deployed = m.successful + m.withIssues + m.failed;
  if (deployed >= METRIC_MIN_SAMPLE) m.successRate = (m.successful + m.withIssues) / deployed;
  if (waits.length >= METRIC_MIN_SAMPLE) {
    const sorted = waits.sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    m.medianApprovalMinutes = Math.round(sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2);
  }
  return m;
}

function duration(minutes: number): string {
  if (minutes < 60) return `${Math.max(1, minutes)} min`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 6) / 10} h`.replace(".0 h", " h");
  return `${Math.round(minutes / 1440)} days`;
}

/** One line for the ticket list: what went out and how it went. Nothing when no ticket was raised. */
export function metricsLine(m: TicketMetrics): { text: string; tone: "neutral" | "red" } | null {
  if (!m.raised) return null;
  const deployed = m.successful + m.withIssues + m.failed;
  const parts = [`${m.raised} change${m.raised === 1 ? "" : "s"} in ${m.days} days`];
  if (m.successRate !== null) parts.push(`${Math.round(m.successRate * 100)}% of ${deployed} deployed went well${m.withIssues ? ` (${m.withIssues} with incidents)` : ""}`);
  else if (deployed) parts.push(`${deployed} deployed so far`);
  if (m.failed) parts.push(`${m.failed} failed`);
  if (m.medianApprovalMinutes !== null) parts.push(`approved in ${duration(m.medianApprovalMinutes)} (median)`);
  if (m.emergency) parts.push(`${m.emergency} emergenc${m.emergency === 1 ? "y" : "ies"}`);
  return { text: parts.join(" · "), tone: m.failed > 0 ? "red" : "neutral" };
}

/** A CSV cell: quoted, and a leading = + - @ made inert so a spreadsheet never runs it as a formula. */
export function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replaceAll('"', '""')}"`;
}

export interface ExportTicket {
  key: string; title: string; environment: string; changeType: string; risk: string; riskReasons: readonly string[];
  requestedBy: string; raisedAt: string; windowStart: string; windowEnd: string; requiredApprovals: number;
  approvals: ReadonlyArray<{ name: string; at: string }>; state: string; decidedBy: string | null; decisionNote: string | null;
  outcome: string | null; closedAt: string | null; deploymentId: string | null; incidentIds: readonly string[];
  emergencyReason: string | null; review: { name: string; at: string; note: string } | null; standardChange: string | null;
  repository: string | null; commit: string | null; rollbackPlan: string | null;
}
export const EXPORT_COLUMNS = [
  "key", "title", "environment", "change_type", "standard_change", "risk", "risk_reasons", "requested_by", "raised_at", "window_start", "window_end",
  "repository", "commit", "rollback_plan", "required_approvals", "approvals", "state", "decided_by", "decision_note", "outcome", "closed_at",
  "deployment_id", "incident_ids", "emergency_reason", "review_by", "review_at", "review_note",
] as const;
export function ticketsCsv(rows: readonly ExportTicket[]): string {
  const line = (t: ExportTicket) => [
    t.key, t.title, t.environment, t.changeType, t.standardChange, t.risk, t.riskReasons.join(" | "), t.requestedBy, t.raisedAt, t.windowStart, t.windowEnd,
    t.repository, t.commit, t.rollbackPlan, t.requiredApprovals, t.approvals.map((a) => `${a.name} at ${a.at}`).join(" | "), t.state, t.decidedBy, t.decisionNote,
    t.outcome, t.closedAt, t.deploymentId, t.incidentIds.join(" "), t.emergencyReason, t.review?.name, t.review?.at, t.review?.note,
  ].map(csvCell).join(",");
  return [EXPORT_COLUMNS.join(","), ...rows.map(line)].join("\r\n") + "\r\n";
}
