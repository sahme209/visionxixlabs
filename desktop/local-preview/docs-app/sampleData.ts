import { CONNECTOR_CATALOG } from "../../../lib/integrations/connectorMarketplace/catalog";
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
const at = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
const request = (id: string, title: string, status: string, target: string, win: [number, number] | null, ready: boolean, blockers: string[] = []) => ({
  id, version: 1, title, status, correlationId: `cr-${id}`, requesterName: "Priya Shah", submittedAt: status === "draft" ? null : at(-300), closedAt: null, updatedAt: at(-60),
  releaseContext: { window: win ? { startUtc: at(win[0]), endUtc: at(win[1]), displayTimeZone: "America/New_York" } : null,
    scope: { applicationCount: 1, repositoryCount: 1, targetEnvironment: target, githubRepositories: ["northwind-bank/payments-api"] },
    approval: { prStatus: "merged", noPrRequired: false },
    readiness: { developmentReady: true, productionReady: ready, validationStepCount: 4, deferredValidation: false, approvalDecision: ready ? "ready_for_human_approval" : "needs_attention", blockers },
    recovery: { rollbackAvailability: "previous_version", backupRequired: false, evidenceCount: 3 }, observation: { status: "not_connected", recordedMonitoringPlan: true } },
  latestPlaybook: null });
export const DATA: Record<string, unknown> = {
  listConnectors: {
    canManage: true,
    custom: [],
    connectors: CONNECTOR_CATALOG.map((c) => {
      const live: Record<string, [string, string, number, number]> = { linear: ["connected", "allowed", 18, 11], notion: ["connected", "reads", 14, 9], "sentry-mcp": ["connected", "reads", 12, 10], "pagerduty-mcp": ["needs_reconnect", "ask", 9, 5] };
      const s = live[c.id];
      return { id: c.id, name: c.name, publisher: c.publisher, category: c.category, status: c.status, auth: c.auth, summary: c.summary, connection: c.connection,
        state: s ? s[0] : "not_connected", mode: s ? s[1] : (c.id === "stripe" ? "blocked" : "reads"), serverId: s ? `srv_${c.id}` : null, toolCount: s ? s[2] : 0, readOnlyToolCount: s ? s[3] : 0,
        lastCheck: s ? { at: ago(35), outcome: s[0] === "connected" ? "ok" : "auth_expired", detail: null } : null,
        request: c.id === "grafana" ? { at: ago(90), note: "For the error-rate watch on payments-api", byYou: false } : null };
    }),
  },
  listGithubPulls: { repositories: [
    { repository: "northwind-bank/payments-api", ok: true, pulls: [
      { number: 412, title: "Add token bucket rate limiting", author: "v19-agent", targetBranch: "main", headSha: "4f1c2b9e8d7a6c5b4a3f2e1d0c9b8a7f6e5d4c3b", draft: false, mergeCheck: "pending" },
      { number: 409, title: "Checkout fix: retry card authorisation once", author: "priya-shah", targetBranch: "main", headSha: "9b3e5d1a2c4f6e8d0b1a3c5e7f9d2b4a6c8e0f1d", draft: false, mergeCheck: "success" },
      { number: 405, title: "Upgrade Postgres driver", author: "sam-okafor", targetBranch: "main", headSha: "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b", draft: true, mergeCheck: "failure" } ] },
    { repository: "northwind-bank/ledger-sync", ok: true, pulls: [
      { number: 88, title: "Nightly batch: skip empty ledgers", author: "jordan-lee", targetBranch: "main", headSha: "5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f", draft: false, mergeCheck: "pending" } ] } ] },
  readGithubPull: { repository: "northwind-bank/payments-api", number: 412, title: "Add token bucket rate limiting", body: "Implements the rate limit spec: 100 requests/sec per API key, burst 200, 429 with Retry-After, /health exempt.", author: "v19-agent", htmlUrl: "https://github.com/northwind-bank/payments-api/pull/412", open: true, merged: false, draft: false, fork: false, headRef: "v19/rate-limit-token-bucket", headSha: "4f1c2b9e8d7a6c5b4a3f2e1d0c9b8a7f6e5d4c3b", targetBranch: "main",
    verdict: { state: "pending", description: "Waiting for 1 approval from someone who didn't write the change", reasons: ["Production needs 1 approval of this commit", "An AI coding agent (V19 Agent) wrote this change, so the approver must not have directed or written it"], environments: ["Production"] },
    requirements: [
      { label: "Tests", state: "ok", detail: "3 of 3 checks passed on 4f1c2b9" },
      { label: "Code owners", state: "ok", detail: "No code owner rule for these files" },
      { label: "Approval", state: "waiting", detail: "0 of 1 approvals for Production" },
      { label: "Independent approver", state: "waiting", detail: "Alex Rivera asked the Agent for this change, so Priya Shah, Sam Okafor or Jordan Lee can approve" } ],
    statusPosted: "posted",
    checks: [ { name: "build", state: "success", description: "Build passed" }, { name: "test", state: "success", description: "42 tests passed" }, { name: "lint", state: "success", description: "No problems" }, { name: "v19/merge-check", state: "pending", description: "Waiting for 1 approval" } ],
    reviews: [],
    commits: [ { sha: "4f1c2b9e8d7a6c5b4a3f2e1d0c9b8a7f6e5d4c3b", message: "Add token bucket rate limiting", author: "v19-agent", date: "2026-12-05T09:06:00Z" } ],
    files: [
      { path: "src/middleware/rateLimit.ts", status: "added", additions: 48, deletions: 0, patch: "@@ -0,0 +1,6 @@\n+import { Redis } from \"ioredis\";\n+\n+const RATE = 100; // requests per second per API key\n+const BURST = 200;\n+\n+export function rateLimit(redis: Redis) {", previousPath: null },
      { path: "src/app.ts", status: "modified", additions: 3, deletions: 0, patch: "@@ -12,6 +12,9 @@\n app.use(json());\n+app.use(rateLimit(redis));", previousPath: null },
      { path: "test/rateLimit.test.ts", status: "added", additions: 61, deletions: 0, patch: null, previousPath: null } ],
    filesComplete: true,
    approvals: [ { id: "ap1", environment: "Production", status: "pending", approvals: 0, required: 1 } ] },
  listGithubRepositories: { totalCount: 3, truncated: false, repositories: ["payments-api", "ledger-sync", "card-portal"].map((n, i) => ({ id: String(i + 1), name: n, fullName: `northwind-bank/${n}`, owner: "northwind-bank", defaultBranch: "main", visibility: "private" })) },
  createReleaseResolutionDraft: () => new Promise(r => setTimeout(() => r({ ok: true, data: { id: "cr4", version: 1, title: "Ship the checkout fix to production from main in northwind-bank/payments-api" } }), 600)),
  preflightAwsDeploy: () => new Promise(r => setTimeout(() => r({ ok: true, data: { sourceCommitSha: "9b3e5d1a7c2f4e6b8d0a1c3e5f7a9b1d3c5e7f90", risk: { level: "low", reasons: ["Small change to one service", "Tests passed on this commit"] }, provenance: { slsa: true }, blockers: [{ error: "deploy_approval_required", message: "Production needs a second person to approve this commit." }] } }), 800)),
  requestDeployApproval: () => new Promise(r => setTimeout(() => r({ ok: true, data: { existing: false, request: { approvals: 0, requiredApprovals: 1 } } }), 600)),
  deploymentRequests: [
    request("cr1", "Checkout fix v2.14.1 to production", "submitted", "Production", [-30, 90], true),
    request("cr2", "Ledger sync nightly batch v1.10.0", "submitted", "Production", [60 * 20, 60 * 22], false, ["Second approver not chosen yet"]),
    request("cr3", "Card portal theme update", "draft", "Staging", null, false),
  ],
  deploymentOutcomeSummary: { windowDays: 30, recorded: 56, inProgress: 1, succeeded: 49, failed: 6, successRate: 89, medianSeconds: 412, truncated: false, daily: [1,2,0,3,2,1,4,2,3,1,0,2,3,2,1,2,3,4,2,1,2,3,1,2,0,1,3,2,2,3], previousRecorded: 48 },
  setupProgress: { steps: [{ id: "connect", done: true, summary: null }, { id: "environments", done: true, summary: null }, { id: "deploy", done: true, summary: null }, { id: "team", done: true, summary: null }], done: 4, total: 4 },
  listRepositories: { generatedAt: ago(0), summary: { total: 4, byProvider: { github: 4 }, weakProtection: 1 }, repositories: [
    { id: "r1", provider: "github", displayName: "northwind-bank/payments-api", remoteUrl: "https://github.com/northwind-bank/payments-api", defaultBranch: "main", protectionStrength: "strong", flavorBadge: "Node", openPrCount: 7, openPrCountCapped: false, recentTagCount: 3, totalWorkflowRuns: 1284, lastWorkflow: { name: "CI", state: "completed", conclusion: "success", startedAtIso: ago(22), commitSha: "4f1c2b9e8d7a6c5b4a3f2e1d0c9b8a7f6e5d4c3b", syncedAtIso: ago(1) }, signals: { workflow: { status: "live" }, pullRequests: { status: "live" }, protection: { status: "live" } } },
    { id: "r2", provider: "github", displayName: "northwind-bank/ledger-sync", remoteUrl: "https://github.com/northwind-bank/ledger-sync", defaultBranch: "main", protectionStrength: "strong", flavorBadge: "Go", openPrCount: 2, recentTagCount: 1, totalWorkflowRuns: 412, lastWorkflow: { name: "Build and test", state: "completed", conclusion: "failure", startedAtIso: ago(54), commitSha: "9a1d7e3c4b5a6f7e8d9c0b1a2f3e4d5c6b7a8f90", syncedAtIso: ago(1) }, signals: { workflow: { status: "live" }, pullRequests: { status: "live" }, protection: { status: "live" } } },
    { id: "r3", provider: "github", displayName: "northwind-bank/card-portal", remoteUrl: "https://github.com/northwind-bank/card-portal", defaultBranch: "main", protectionStrength: "weak", flavorBadge: "Next.js", openPrCount: 4, recentTagCount: 0, totalWorkflowRuns: 233, lastWorkflow: { name: "Preview", state: "in_progress", conclusion: null, startedAtIso: ago(3), commitSha: "c2e88b1a9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c", syncedAtIso: ago(1) }, signals: { workflow: { status: "live" }, pullRequests: { status: "live" }, protection: { status: "live" } } },
    { id: "r4", provider: "github", displayName: "northwind-bank/risk-models", remoteUrl: "https://github.com/northwind-bank/risk-models", defaultBranch: "main", protectionStrength: "none", flavorBadge: null, openPrCount: 0, recentTagCount: 0, lastWorkflow: null, signals: { workflow: { status: "unavailable", reason: "The V19 GitHub App can't see this repository.", fix: "In GitHub, add northwind-bank/risk-models to the V19 app's repository access." }, pullRequests: { status: "unavailable", reason: "The V19 GitHub App can't see this repository.", fix: "In GitHub, add northwind-bank/risk-models to the V19 app's repository access." }, protection: { status: "unavailable", reason: "The V19 GitHub App can't see this repository.", fix: "In GitHub, add northwind-bank/risk-models to the V19 app's repository access." } } },
  ] },
  pipelineSpeed: { repositories: ["northwind-bank/payments-api", "northwind-bank/ledger-sync"], repository: "northwind-bank/payments-api", autoCancel: true, report: {
    repository: "northwind-bank/payments-api", generatedAt: ago(1), truncated: false, approvalWait: { median: 11.5, p90: 42, count: 18 }, cancelledByV19: 9,
    advice: [
      { kind: "cache_dependencies", workflowName: "CI", workflowPath: ".github/workflows/ci.yml", title: "Cache dependencies", measured: "Install steps took a median of 2.4 min over 46 jobs, and this file has no dependency cache.", fix: "Turn on the cache in the setup action this file already uses.", snippet: "- uses: actions/setup-node@v4\n  with:\n    node-version: 24\n    cache: npm", minutes: 110 },
      { kind: "slow_runner_start", workflowName: "ubuntu-latest", workflowPath: null, title: "Jobs on ubuntu-latest wait for a runner", measured: "Jobs on ubuntu-latest waited 6.1 min (median, 15 min at p90) for a GitHub runner to pick them up, across 227 jobs. While they waited, a median of 17 of this repository's own jobs were already running (most at once: 24).", fix: "Your own jobs fill the account's limit (GitHub Free runs at most 20 jobs at once), so run fewer jobs per run: fold short jobs into longer ones, trim matrix legs that rarely fail, and cancel replaced runs. Most runner time: CI (14 jobs a run), Release (6 jobs a run).", snippet: null, minutes: 0 },
    ],
    summary: { windowDays: 7, runsSeen: 300, runsMeasured: 288, toResult: { median: 14.2, p90: 31, count: 288 }, waitingToStart: { median: 6.1, p90: 15, count: 288 }, running: { median: 8.1, p90: 16, count: 288 }, waitingShare: 0.43, superseded: { runs: 9, runnerMinutes: 64 }, repeatBuilds: { runs: 0, runnerMinutes: 0 }, recoverableRunnerMinutesPerDay: 25,
      workflows: [{ workflowName: "CI", runs: 214, toResultMedian: 15.1, waitingMedian: 6.4, runningMedian: 8.7 }, { workflowName: "Release", runs: 74, toResultMedian: 12.0, waitingMedian: 5.2, runningMedian: 6.8 }], cancelCandidates: [] } } },
  listWorkspaceMembers: { currentUserId: "u_alex", currentRole: "owner", capabilities: ["members:manage", "members:read"], customRolesAvailable: false, members: [
    { userId: "u_alex", role: "owner", email: "alex.rivera@northwind.example", displayName: "Alex Rivera", acceptedAt: ago(60 * 24 * 90), updatedAt: ago(60 * 24 * 90) },
    { userId: "u_priya", role: "admin", email: "priya.shah@northwind.example", displayName: "Priya Shah", acceptedAt: ago(60 * 24 * 80), updatedAt: ago(60 * 24 * 80) },
    { userId: "u_sam", role: "operator", email: "sam.okafor@northwind.example", displayName: "Sam Okafor", acceptedAt: ago(60 * 24 * 40), updatedAt: ago(60 * 24 * 40) },
  ], pendingInvites: [{ email: "jordan.lee@northwind.example", role: "security_reviewer", sentAt: ago(60 * 24 * 6), expiresAt: ago(-60 * 24) }] },
  resendWorkspaceInvite: () => new Promise(r => setTimeout(() => r({ ok: true, data: { email: "jordan.lee@northwind.example", role: "security_reviewer", emailed: true, expiresAt: ago(-60 * 24 * 7) } }), 500)),
  listApiKeys: { apiKeys: [
    { id: "k1", name: "CI pipeline (payments-api)", prefix: "v19_live_7Hq2", env: "live", scopes: ["governance:request", "deployments:read", "evidence:write"], createdBy: "u_priya", lastUsedAt: ago(14), expiresAt: ago(-60 * 24 * 4), revokedAt: null, createdAt: ago(60 * 24 * 86), allowedCidrs: [] },
    { id: "k2", name: "SIEM export", prefix: "v19_live_Kd91", env: "live", scopes: ["audit:read", "audit:export"], createdBy: "u_alex", lastUsedAt: ago(60 * 3), expiresAt: ago(-60 * 24 * 60), revokedAt: null, createdAt: ago(60 * 24 * 30), allowedCidrs: ["10.20.0.0/16"] },
    { id: "k3", name: "Coding agent", prefix: "v19_test_pX03", env: "test", scopes: ["agent:run"], createdBy: "u_sam", lastUsedAt: null, expiresAt: ago(-60 * 24 * 25), revokedAt: null, createdAt: ago(60 * 24 * 2), allowedCidrs: [] },
  ] },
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
