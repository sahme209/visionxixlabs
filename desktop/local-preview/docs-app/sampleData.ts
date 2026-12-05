// Northwind Bank sample data for documentation captures. People and systems are the product's own examples.
const ago = (min: number) => new Date(Date.UTC(2026, 11, 5, 14, 0) - min * 60_000).toISOString();
const grant = (o: Record<string, unknown>) => ({ decidedByUserId: null, decisionNote: null, expiresAt: null, minutesLeft: 0, endReason: null, reviewedAt: null, reviewNote: null, needsReview: false, breakGlass: false, ticket: null, ...o });
const calls = [
  ["release_risk", "anthropic/claude-sonnet-5.5", "ok", 2140, 3120, 410, 3], ["agent_chat", "anthropic/claude-sonnet-5.5", "ok", 3890, 5210, 880, 9],
  ["incident_triage", "openai/gpt-5.5", "timeout", 30000, 4100, null, 24], ["agent_chat", "anthropic/claude-sonnet-5.5", "ok", 1760, 2400, 300, 41],
  ["release_notes", "google/gemini-3-pro", "ok", 2980, 6100, 1200, 120], ["release_risk", "anthropic/claude-sonnet-5.5", "ok", 1890, 2950, 380, 185],
] as const;
const stats = (ok: number, err: number, to: number, p50: number, p95: number, pt: number, ct: number) => ({ windowSize: ok + err + to, okCount: ok, errorCount: err, timeoutCount: to, shortCircuitCount: 0, latencyP50Ms: p50, latencyP95Ms: p95, promptTokensTotal: pt, completionTokensTotal: ct, successRate: ok / (ok + err + to) });
const env = (id: string, name: string, tier: string, order: number) => ({ id, slug: id.slice(4), name, tier, displayOrder: order, hasApprovalPolicy: tier === "prod", createdAtIso: ago(60 * 24 * 30) });
const exec = (id: string, envId: string, repo: string, ref: string, status: string, conclusion: string | null, min: number) => ({ id, environmentId: envId, repositoryFullName: repo, sourceRef: ref, sourceKind: "tag", sourceCommitSha: "4f1c2b9e8d7a6c5b4a3f2e1d0c9b8a7f6e5d4c3b", branchPolicyId: null, pullRequestUrl: null, workflowRunId: String(9000 + min), workflowUrl: null, source: "desktop", status, conclusion, rollbackStatus: "none", lastObservedAt: ago(min), completedAt: status === "in_progress" ? null : ago(min - 6), createdAt: ago(min + 8), updatedAt: ago(min) });
export const DATA: Record<string, unknown> = {
  getAuditRetention: {
    policy: { retentionDays: 2555, pendingRetentionDays: null, pendingEffectiveAt: null, requireStreamed: true, updatedAt: ago(60 * 24 * 20), lastRunAt: ago(38), lastRunPurged: 0, lastRunStoppedBy: "not_old_enough" },
    holds: [{ id: "h1", name: "SEC inquiry 2026-17", reason: "Preserve all release and access records for the SEC request received Nov 20.", matter: "LEGAL-0417", fromDate: "2025-01-01T00:00:00Z", toDate: null, createdByUserId: "u_priya", createdAt: ago(60 * 24 * 15), releasedAt: null, releasedByUserId: null, releaseNote: null, active: true }],
    activeHoldCount: 1, seals: { total: 8136, purged: 0, oldestKeptFrom: "2025-12-05T00:00:00Z" },
    next: { cutoff: "2019-12-05T00:00:00Z", windows: 0, held: 0, stoppedBy: "not_old_enough" }, signingKeyConfigured: true, streams: { enabled: 1 }, checkedAt: ago(0),
  },
  listEvidenceSchedules: {
    schedules: [
      { id: "s1", name: "DORA quarterly pack for the regulator", framework: "dora", cadence: "quarterly", destinationStream: "compliance-s3", enabled: true, nextRunAt: "2027-01-01T01:00:00Z", lastRunAt: "2026-10-01T01:00:00Z", lastStatus: "delivered", lastError: null, createdByUserId: "u_priya", createdAt: ago(60 * 24 * 70) },
      { id: "s2", name: "SOX ITGC monthly", framework: "sox", cadence: "monthly", destinationStream: null, enabled: true, nextRunAt: "2027-01-01T01:00:00Z", lastRunAt: "2026-12-01T01:00:00Z", lastStatus: "stored", lastError: null, createdByUserId: "u_alex", createdAt: ago(60 * 24 * 40) },
    ],
    deliveries: [
      { id: "d1", scheduleId: "s2", scheduleName: "SOX ITGC monthly", framework: "sox", period: "November 2026", from: "2026-11-01T00:00:00Z", to: "2026-12-01T00:00:00Z", digest: "sha256:7c1e9a04d2b3f5a6c8e0d1f2a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6", signed: true, status: "stored", objectKey: null, error: null, trigger: "schedule", createdAt: "2026-12-01T01:00:12Z" },
      { id: "d2", scheduleId: "s1", scheduleName: "DORA quarterly pack for the regulator", framework: "dora", period: "Q3 2026", from: "2026-07-01T00:00:00Z", to: "2026-10-01T00:00:00Z", digest: "sha256:2a9f4c1b8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1f0e9d8c7b6a5f4e3d2c1b", signed: true, status: "delivered", objectKey: "evidence/dora/2026-Q3.json", error: null, trigger: "schedule", createdAt: "2026-10-01T01:00:09Z" },
    ],
    destinations: ["compliance-s3"],
  },
  acknowledgeProductionChange: () => new Promise(r => setTimeout(() => r({ ok: true, data: {} }), 500)),
  listEnvironments: { environments: [env("env-dev", "Development", "dev", 1), env("env-stg", "Staging", "staging", 2), env("env-prod", "Production", "prod", 3)] },
  listDeploymentExecutions: { executions: [
    exec("x1", "env-prod", "northwind-bank/payments-api", "v2.14.0", "completed", "success", 18),
    exec("x2", "env-stg", "northwind-bank/ledger-sync", "v1.9.2", "completed", "failure", 52),
    exec("x3", "env-stg", "northwind-bank/payments-api", "v2.14.0", "completed", "success", 95),
    exec("x4", "env-dev", "northwind-bank/card-portal", "main", "in_progress", null, 3),
  ] },
  getProductionChanges: {
    canAcknowledge: true, workspaceId: "ws_northwind",
    counts: { unexplained30d: 2, observed30d: 41, halted30d: 1, blocked30d: 3, watchedEnvironments: 2 },
    watches: [
      { environmentId: "env-prod", environment: "Production", accounts: ["aws:418229117045"], lastSeenAt: ago(4), state: "receiving" },
      { environmentId: "env-stg", environment: "Staging", accounts: ["aws:602118553412"], lastSeenAt: ago(95), state: "quiet" },
    ],
    changes: [
      { id: "gc1", environment: "Production", kind: "feature_flag", target: "payments.instant-refunds", summary: "Turn on instant refunds for 10% of merchants", blastRadiusPercent: 10, risk: "medium", status: "applied", blockedReason: null, emergency: false, agentId: null, createdAt: ago(130), appliedAt: ago(118) },
      { id: "gc2", environment: "Production", kind: "config", target: "ledger-sync.batch_size", summary: "Raise ledger sync batch size from 500 to 2,000", blastRadiusPercent: 100, risk: "high", status: "blocked", blockedReason: "Change freeze until Dec 8, 09:00 UTC", emergency: false, agentId: "v19-agent", createdAt: ago(300), appliedAt: null },
    ],
    observed: [
      { id: "ob1", provider: "aws", environment: "Production", actor: "arn:aws:iam::418229117045:user/jordan.lee", action: "ModifyDBInstance", resource: "rds:payments-prod", occurredAt: ago(22), explained: false, explainedBy: null, reason: "No V19 deploy or governed change covers this database change.", acknowledgedNote: null, acknowledgedAt: null },
      { id: "ob2", provider: "aws", environment: "Production", actor: "arn:aws:iam::418229117045:role/console-admin", action: "PutBucketPolicy", resource: "s3:northwind-statements", occurredAt: ago(180), explained: false, explainedBy: null, reason: "Changed outside V19.", acknowledgedNote: null, acknowledgedAt: null },
      { id: "ob3", provider: "aws", environment: "Production", actor: "arn:aws:iam::418229117045:role/v19-deploy", action: "UpdateService", resource: "ecs:payments-prod/payments-api", occurredAt: ago(240), explained: true, explainedBy: "Deploy v2.14.0 approved by Priya Shah", reason: "Matches a V19 deployment.", acknowledgedNote: null, acknowledgedAt: null },
    ],
  },
  aiCallLog: {
    generatedAt: ago(0),
    calls: calls.map(([engineName, model, outcome, latencyMs, promptTokens, completionTokens, m], i) => ({ id: `c${i}`, organizationId: "ws_northwind", engineName, model, outcome, errorMessage: outcome === "timeout" ? "Provider did not answer within 30 s" : null, latencyMs, promptTokens, completionTokens, totalTokens: completionTokens == null ? promptTokens : promptTokens + completionTokens, startedAtIso: ago(m) })),
    engines: [
      { engineName: "release_risk", state: "closed", stats: stats(2, 0, 0, 1890, 2140, 6070, 790) },
      { engineName: "agent_chat", state: "closed", stats: stats(2, 0, 0, 1760, 3890, 7610, 1180) },
      { engineName: "incident_triage", state: "closed", stats: stats(0, 0, 1, 30000, 30000, 4100, 0) },
      { engineName: "release_notes", state: "closed", stats: stats(1, 0, 0, 2980, 2980, 6100, 1200) },
    ],
    summary: { total: 6, ok: 5, error: 0, timeout: 1, shortCircuit: 0, totalLatencyMs: 42660, totalPromptTokens: 23880, totalCompletionTokens: 3170 },
  },
  getPrivilegedAccess: {
    policy: { enabled: true, maxMinutes: 240, allowedRoles: ["admin", "operator"], breakGlass: true, requireTicket: true },
    mine: [grant({ id: "g9", userId: "u_alex", userLabel: "Alex Rivera", role: "admin", reason: "Add the new auditor to the security reviewer group", ticket: "CHG-2280", minutes: 30, status: "ended", requestedAt: ago(2900), decidedByUserId: "u_priya", decisionNote: "OK", endReason: "expired" })],
    active: null,
    grants: [
      grant({ id: "g1", userId: "u_sam", userLabel: "Sam Okafor", role: "admin", reason: "Rotate the payments-api database credentials after the vendor notice", ticket: "CHG-2291", minutes: 60, status: "pending", requestedAt: ago(6) }),
      grant({ id: "g2", userId: "u_jordan", userLabel: "Jordan Lee", role: "operator", reason: "Re-run the failed ledger-sync deploy in staging", ticket: "CHG-2287", minutes: 120, status: "active", requestedAt: ago(40), decidedByUserId: "u_priya", decisionNote: "Approved for the staging retry only", expiresAt: ago(-85), minutesLeft: 85 }),
      grant({ id: "g3", userId: "u_sam", userLabel: "Sam Okafor", role: "admin", reason: "Production incident INC-114: card authorizations failing", ticket: "INC-114", minutes: 30, status: "ended", breakGlass: true, requestedAt: ago(1440), endReason: "ended_by_requester", needsReview: true }),
    ],
    counts: { pending: 1, active: 1, needsReview: 1 }, me: { userId: "u_alex", isAdmin: true },
  },
  listAccessReviews: { campaigns: [{ id: "ar1", name: "Q4 2026 access review", status: "open", dueAt: ago(-60 * 24 * 10), overdue: false, unusedDays: 60, createdAt: ago(60 * 24 * 3), completedAt: null, digest: null, signed: false, progress: { total: 12, decided: 7, pending: 5, keep: 5, revoke: 1, change: 1, percent: 58 } }] },
};
