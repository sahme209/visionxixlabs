import { UPGRADE_DATA } from "./upgradeSamples";
import { CONNECTOR_CATALOG } from "../../../lib/integrations/connectorMarketplace/catalog";
// Northwind Bank sample data for documentation captures. People and systems are the product's own examples.
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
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
  openWater: { environments: [
    { id: "env_prod", name: "Production", tier: "prod", changeWindowRuleJson: { weekdays: ["Mon", "Tue", "Wed", "Thu"], utcWindows: [{ start: "14:00", end: "21:00" }], freezes: [{ startUtc: at(60 * 24 * 3 + 60), endUtc: at(60 * 24 * 4 + 120), reason: "Quarter-end close" }] } },
    { id: "env_stage", name: "Staging", tier: "stage", changeWindowRuleJson: { weekdays: ["Mon", "Tue", "Wed", "Thu", "Fri"], utcWindows: [{ start: "12:00", end: "23:00" }], freezes: [] } },
    { id: "env_dev", name: "Development", tier: "dev", changeWindowRuleJson: null },
  ], deploys: [
    { environmentId: "env_prod", at: at(-60 * 24 * 3 - 300), label: "payments-api v2.14.0" }, { environmentId: "env_prod", at: at(-60 * 24 * 2 - 240), label: "ledger-sync v1.9.2" },
    { environmentId: "env_stage", at: at(-60 * 24 * 3 - 420), label: "payments-api v2.14.0" }, { environmentId: "env_stage", at: at(-60 * 24 - 360), label: "card-portal v3.2.0" },
    { environmentId: "env_dev", at: at(-60 * 20), label: "payments-api main" }, { environmentId: "env_dev", at: at(-60 * 30), label: "card-portal main" }, { environmentId: "env_dev", at: at(-60 * 50), label: "ledger-sync main" },
  ], refusals: [{ environmentId: "env_prod", at: at(-60 * 24 - 120), reason: "outside_change_window", label: "card-portal v3.2.0" }], readAt: at(0) },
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
  getProductionChanges: (() => {
    // Relative to the real clock so the 30-day picture and the bake time read as live.
    const now = Date.now();
    const d = (days: number) => new Date(now - days * 86_400_000).toISOString();
    const m = (min: number) => new Date(now - min * 60_000).toISOString();
    const seen = (id: string, provider: string, environment: string, days: number, by: string | null, byId: string | null, extra: Record<string, unknown> = {}) => ({
      id, provider, environment, actor: "role/v19-deploy", action: "UpdateService", resource: "payments-api", occurredAt: d(days), explained: by !== null, explainedBy: by, explainedById: byId,
      reason: by ? "Matches a V19 deployment or governed change." : "No V19 deploy or governed change covers this change.", acknowledgedNote: null, acknowledgedAt: null, ...extra,
    });
    const policy = { staged: true, firstStageMaxPercent: 10, bakeMinutes: 30 };
    const gov = (id: string, days: number, status: string, extra: Record<string, unknown> = {}) => ({
      id, environment: "Production", kind: "config", target: "payments-api.rate-limit", summary: "Raise the rate limit for partner traffic", blastRadiusPercent: 10, risk: "medium", status, blockedReason: null, emergency: false, agentId: null,
      createdAt: d(days), appliedAt: status === "applied" || status === "halted" ? d(days - 0.01) : null, rollout: `r-${id}`, stagePolicy: policy, ...extra,
    });
    const tax = { kind: "feature_flag", target: "payments.instant-refunds", summary: "Turn on instant refunds", rollout: "9d1e77aa01bc0000" };
    return {
      canAcknowledge: true, workspaceId: "ws_northwind",
      counts: { unexplained30d: 3, observed30d: 17, halted30d: 1, blocked30d: 3, watchedEnvironments: 3 },
      watches: [
        { environmentId: "env-prod", environment: "Production", accounts: ["aws:418229117045"], lastSeenAt: d(0.05), state: "receiving" },
        { environmentId: "env-prod-eu", environment: "Production (EU)", accounts: ["azure:northwind-eu"], lastSeenAt: d(8.3), state: "quiet" },
        { environmentId: "env-dr", environment: "Disaster recovery", accounts: [], lastSeenAt: null, state: "never" },
      ],
      changes: [
        { ...gov("t1", 0.12, "blocked", { blastRadiusPercent: 50, blockedReason: "first_stage_too_wide" }), ...tax, createdAt: m(170) },
        { ...gov("t2", 0.1, "applied", { blastRadiusPercent: 5 }), ...tax, createdAt: m(150), appliedAt: m(146) },
        { ...gov("t3", 0.01, "applied", { blastRadiusPercent: 25 }), ...tax, createdAt: m(16), appliedAt: m(12) },
        gov("g88", 24, "applied"),
        gov("g91", 16.1, "applied", { kind: "feature_flag", target: "ledger.new-settlement", environment: "Production (EU)", summary: "Turn on the new settlement engine" }),
        gov("g94", 8.4, "applied", { kind: "firewall", target: "partner-allow-list", environment: "Production (EU)", summary: "Add the card network's new addresses" }),
        gov("g95", 6.5, "halted", { summary: "Tighten connection pool limits", target: "ledger-sync.pool", blastRadiusPercent: 40 }),
        gov("g89", 20.5, "blocked", { blockedReason: "first_stage_too_wide", blastRadiusPercent: 100 }),
        gov("g92", 11.9, "blocked", { blockedReason: "change_ticket_required", kind: "database", target: "ledger.schema", summary: "Add a settlement index" }),
        gov("g97", 0.2, "awaiting_approval", { kind: "feature_flag", target: "card-portal.dark-mode", summary: "Turn on dark mode for 10% of card holders" }),
      ],
      observed: [
        seen("o1", "aws_cloudtrail", "Production", 28.8, "deployment", "d31"),
        seen("o2", "kubernetes_audit", "Production", 28.7, "deployment", "d31"),
        seen("o3", "kubernetes_audit", "Production", 26.4, "deployment", "d32"),
        seen("o4", "aws_cloudtrail", "Production", 23.9, "governed_change", "g88"),
        seen("o5", "aws_cloudtrail", "Production", 21.6, "deployment", "d33"),
        seen("o6", "github_audit", "Production", 22.2, "deployment", "d33", { actor: "v19-bot", action: "protected_branch.update", resource: "payments-api/main" }),
        seen("o7", "kubernetes_audit", "Production", 18.6, "deployment", "d34"),
        seen("o8", "azure_activity", "Production (EU)", 16.0, "governed_change", "g91"),
        seen("o9", "aws_cloudtrail", "Production", 13.8, "deployment", "d35"),
        seen("o10", "kubernetes_audit", "Production", 13.7, "deployment", "d35"),
        seen("o11", "kubernetes_audit", "Production", 10.0, "deployment", "d36"),
        seen("o12", "azure_activity", "Production (EU)", 8.3, "governed_change", "g94"),
        seen("o13", "aws_cloudtrail", "Production", 4.7, "deployment", "d37"),
        seen("o14", "kubernetes_audit", "Production", 1.1, "deployment", "d38"),
        seen("o15", "kubernetes_audit", "Production", 12.2, null, null, { actor: "system:serviceaccount:ops:hotfix", action: "patch deployment", resource: "payments/checkout-api" }),
        seen("o16", "aws_cloudtrail", "Production", 3.7, null, null, { actor: "arn:aws:iam::418229117045:user/jordan.lee", action: "AuthorizeSecurityGroupIngress", resource: "sg-0a91c3 (payments-api)" }),
        seen("o17", "aws_cloudtrail", "Production", 19.9, null, null, { actor: "arn:aws:iam::418229117045:role/console-admin", action: "PutBucketPolicy", resource: "s3:northwind-statements", acknowledgedAt: d(19), acknowledgedNote: "Reviewed by Priya Shah: emergency fix for a statement export." }),
      ],
    };
  })(),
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
      grant({ id: "g1", userId: "u_sam", userLabel: "Sam Okafor", role: "admin", reason: "Rotate the payments-api database credentials after the vendor notice", ticket: "CHG-2291", minutes: 60, status: "pending", requestedAt: at(-6) }),
      grant({ id: "g2", userId: "u_jordan", userLabel: "Jordan Lee", role: "operator", reason: "Re-run the failed ledger-sync deploy in staging", ticket: "CHG-2287", minutes: 120, status: "active", requestedAt: at(-40), activatedAt: at(-35), decidedByUserId: "u_priya", decisionNote: "Approved for the staging retry only", expiresAt: at(85), minutesLeft: 85 }),
      grant({ id: "g3", userId: "u_sam", userLabel: "Sam Okafor", role: "admin", reason: "Production incident INC-114: card authorizations failing", ticket: "INC-114", minutes: 30, status: "ended", breakGlass: true, requestedAt: at(-300), activatedAt: at(-300), expiresAt: at(-270), endedAt: at(-282), endReason: "ended_by_requester", needsReview: true }),
      grant({ id: "g4", userId: "u_priya", userLabel: "Priya Shah", role: "operator", reason: "Restart the card-portal workers after the config change", ticket: "CHG-2289", minutes: 120, status: "ended", requestedAt: at(-520), activatedAt: at(-515), decidedByUserId: "u_alex", expiresAt: at(-395), endedAt: at(-470), endReason: "ended_by_requester" }),
    ],
    counts: { pending: 1, active: 1, needsReview: 1 }, me: { userId: "u_alex", isAdmin: true },
  },
  listAccessReviews: { campaigns: [{ id: "ar1", name: "Q4 2026 access review", status: "open", dueAt: ago(-60 * 24 * 10), overdue: false, unusedDays: 60, createdAt: ago(60 * 24 * 3), completedAt: null, digest: null, signed: false, progress: { total: 12, decided: 7, pending: 5, keep: 5, revoke: 1, change: 1, percent: 58 } }] },
  // Custody thread: the release record for the Home card's staging deploy (same shape as lib/releaseops/__tests__/custodyThreadFixtures.ts).
  releaseRecord: { record: {"subject": {"organizationId": "org_northwind", "repositoryFullName": "northwind-bank/payments-api", "commitSha": "4f1c2b9e8d7a6c5b4a3f2e1d0c9b8a7f6e5d4c3b"}, "approvals": [{"id": "apr_stg", "environment": "Staging", "requestedBy": "u_sam", "requestedByEmail": "sam.okafor@northwind.example", "reason": "Refund retries", "requiredApprovals": 1, "approvers": "any engineer", "approvals": [{"userId": "u_jordan", "at": "2026-12-04T14:18:00Z", "email": "jordan.lee@northwind.example"}], "status": "approved", "decidedNote": null, "createdAt": "2026-12-04T14:15:00Z", "usedAt": "2026-12-04T14:20:00Z", "usedByExecutionId": "dep_stg"}, {"id": "apr_prod", "environment": "Production", "requestedBy": "u_sam", "requestedByEmail": "sam.okafor@northwind.example", "reason": "Refund retries", "requiredApprovals": 2, "approvers": "release managers", "approvals": [{"userId": "u_alex", "at": "2026-12-04T15:41:00Z", "email": "alex.rivera@northwind.example"}, {"userId": "u_priya", "at": "2026-12-04T15:58:00Z", "email": "priya.shah@northwind.example"}], "status": "approved", "decidedNote": null, "createdAt": "2026-12-04T15:30:00Z", "usedAt": "2026-12-04T16:02:00Z", "usedByExecutionId": "dep_prod"}], "deployments": [{"id": "dep_stg", "environment": "Staging", "environmentTier": "staging", "sourceRef": "main", "triggeredByUserId": "u_sam", "source": "desktop", "status": "completed", "conclusion": "success", "rollbackStatus": "none", "branchPolicyId": "bp_1", "pullRequestUrl": "https://github.com/northwind-bank/payments-api/pull/482", "workflowUrl": null, "configDigest": "sha256:aa", "createdAt": "2026-12-04T14:20:00Z", "completedAt": "2026-12-04T14:26:00Z"}, {"id": "dep_prod", "environment": "Production", "environmentTier": "prod", "sourceRef": "main", "triggeredByUserId": "u_sam", "source": "desktop", "status": "completed", "conclusion": "success", "rollbackStatus": "none", "branchPolicyId": "bp_1", "pullRequestUrl": "https://github.com/northwind-bank/payments-api/pull/482", "workflowUrl": null, "configDigest": "sha256:bb", "createdAt": "2026-12-04T16:02:00Z", "completedAt": "2026-12-04T16:11:00Z", "changeTicket": "CHG-2291", "artifactDigest": "sha256:9d1e"}], "checkResults": [{"checkKey": "lint", "checkVersion": 1, "stage": "pre_deploy", "status": "passed", "environment": null, "runUrl": null, "reportedAt": "2026-12-04T14:03:00Z"}, {"checkKey": "unit-tests", "checkVersion": 1, "stage": "pre_deploy", "status": "passed", "environment": null, "runUrl": null, "reportedAt": "2026-12-04T14:05:00Z"}, {"checkKey": "integration-tests", "checkVersion": 1, "stage": "pre_deploy", "status": "passed", "environment": null, "runUrl": null, "reportedAt": "2026-12-04T14:09:00Z"}, {"checkKey": "sbom", "checkVersion": 1, "stage": "pre_deploy", "status": "passed", "environment": null, "runUrl": null, "reportedAt": "2026-12-04T14:11:00Z"}, {"checkKey": "cosign-signature", "checkVersion": 1, "stage": "pre_deploy", "status": "passed", "environment": null, "runUrl": null, "reportedAt": "2026-12-04T14:12:00Z"}, {"checkKey": "trivy-scan", "checkVersion": 1, "stage": "pre_deploy", "status": "passed", "environment": null, "runUrl": null, "reportedAt": "2026-12-04T14:13:00Z"}], "supplyChain": [{"checkKey": "sbom", "checkVersion": 1, "stage": "pre_deploy", "status": "passed", "environment": null, "runUrl": null, "reportedAt": "2026-12-04T14:11:00Z"}, {"checkKey": "cosign-signature", "checkVersion": 1, "stage": "pre_deploy", "status": "passed", "environment": null, "runUrl": null, "reportedAt": "2026-12-04T14:12:00Z"}, {"checkKey": "trivy-scan", "checkVersion": 1, "stage": "pre_deploy", "status": "passed", "environment": null, "runUrl": null, "reportedAt": "2026-12-04T14:13:00Z"}], "artifacts": [{"digest": "sha256:9d1e", "environment": "Production", "recordedBy": "deployment", "ref": "dep_prod", "at": "2026-12-04T16:02:00Z"}], "auditIntegrity": {"latestSeal": {"sequence": 412, "sealHash": "c0ffee00d15ea5e0a1b2c3d4e5f60718293a4b5c6d7e8f9012345678901a7be2", "sealedThrough": "2026-12-04T17:00:00Z", "signed": true, "signatureKeyId": "v19-audit-2026"}, "eventsCoveredBySeal": 14, "eventsNotYetSealed": 0}, "gaps": []}, digest: "sha256:5b7e0c9a41d2f3e8", signed: true },
  // Flight path: a release run waiting at the two-person production gate (shape from lib/pipelineRuns/__tests__/flightFixtures.ts "waiting").
  pipelineRuns: {"repositories": ["northwind-bank/payments-api"], "repository": "northwind-bank/payments-api", "runs": [{"id": 9182, "title": "Refund retries", "workflowName": "Release", "runNumber": 214, "status": "waiting", "branch": "main", "event": "push", "createdAt": "2026-12-05T10:00:00.000Z", "url": null}, {"id": 9177, "title": "Ledger sync retry window", "workflowName": "Release", "runNumber": 213, "status": "success", "branch": "main", "event": "push", "createdAt": "2026-12-05T07:40:00Z", "url": null}]},
  pipelineRun: {"provider": "github_actions", "repository": "northwind-bank/payments-api", "layoutFromWorkflow": true, "observedAt": "2026-12-05T10:18:27.000Z", "run": {"id": 9182, "title": "Refund retries", "workflowName": "Release", "workflowPath": ".github/workflows/release.yml", "runNumber": 214, "attempt": 1, "event": "push", "status": "waiting", "branch": "main", "commit": "4f1c2b9e8d7a6c5b4a3f2e1d0c9b8a7f6e5d4c3b", "actor": "sam-okafor", "url": null, "createdAt": "2026-12-05T10:00:00.000Z", "startedAt": "2026-12-05T10:00:00.000Z", "durationMs": null, "artifacts": 2, "baselineMs": 1300000, "actions": ["cancel"], "artifactList": [], "evidence": [{"kind": "tests", "state": "passed", "source": "Tests"}, {"kind": "scan", "state": "passed", "source": "Security scan"}, {"kind": "sbom", "state": "passed", "source": "SBOM"}, {"kind": "signature", "state": "passed", "source": "Sign and attest"}]}, "nodes": [{"id": "prep", "title": "Checkout and install", "status": "success", "column": 0, "row": 0, "environment": null, "matrix": false, "durationMs": 42000, "startedAt": "2026-12-05T10:00:08.000Z", "failedStep": null, "gates": [], "unplaced": false, "queuedMs": 8000, "startOffsetMs": 0, "endOffsetMs": 50000, "baselineMs": 40000, "evidence": [], "waitReason": null, "jobs": [{"id": 1000, "name": "Checkout and install", "status": "success", "durationMs": 42000, "url": null, "failedStep": null, "queuedMs": 8000, "startedAt": "2026-12-05T10:00:08.000Z", "completedAt": null}]}, {"id": "types", "title": "Type check", "status": "success", "column": 1, "row": 0, "environment": null, "matrix": true, "durationMs": 130000, "startedAt": "2026-12-05T10:01:02.000Z", "failedStep": null, "gates": [], "unplaced": false, "queuedMs": 12000, "startOffsetMs": 50000, "endOffsetMs": 192000, "baselineMs": 125000, "evidence": [], "waitReason": null, "jobs": [{"id": 1010, "name": "Type check", "status": "success", "durationMs": 130000, "url": null, "failedStep": null, "queuedMs": 12000, "startedAt": "2026-12-05T10:01:02.000Z", "completedAt": null}]}, {"id": "t1", "title": "Tests 1/2", "status": "success", "column": 1, "row": 1, "environment": null, "matrix": true, "durationMs": 271000, "startedAt": "2026-12-05T10:01:10.000Z", "failedStep": null, "gates": [], "unplaced": false, "queuedMs": 20000, "startOffsetMs": 50000, "endOffsetMs": 341000, "baselineMs": 240000, "evidence": [], "waitReason": null, "jobs": [{"id": 1011, "name": "Tests 1/2 (1)", "status": "success", "durationMs": 271000, "url": null, "failedStep": null, "queuedMs": 20000, "startedAt": "2026-12-05T10:01:10.000Z", "completedAt": null}, {"id": 1012, "name": "Tests 1/2 (2)", "status": "success", "durationMs": 271000, "url": null, "failedStep": null, "queuedMs": 20000, "startedAt": "2026-12-05T10:01:10.000Z", "completedAt": null}]}, {"id": "t2", "title": "Tests 2/2", "status": "success", "column": 1, "row": 2, "environment": null, "matrix": true, "durationMs": 252000, "startedAt": "2026-12-05T10:01:54.000Z", "failedStep": null, "gates": [], "unplaced": false, "queuedMs": 64000, "startOffsetMs": 50000, "endOffsetMs": 366000, "baselineMs": 250000, "evidence": [], "waitReason": null, "jobs": [{"id": 1012, "name": "Tests 2/2", "status": "success", "durationMs": 252000, "url": null, "failedStep": null, "queuedMs": 64000, "startedAt": "2026-12-05T10:01:54.000Z", "completedAt": null}]}, {"id": "build", "title": "Build", "status": "success", "column": 1, "row": 3, "environment": null, "matrix": false, "durationMs": 185000, "startedAt": "2026-12-05T10:01:05.000Z", "failedStep": null, "gates": [], "unplaced": false, "queuedMs": 15000, "startOffsetMs": 50000, "endOffsetMs": 250000, "baselineMs": 200000, "evidence": [], "waitReason": null, "jobs": [{"id": 1013, "name": "Build", "status": "success", "durationMs": 185000, "url": null, "failedStep": null, "queuedMs": 15000, "startedAt": "2026-12-05T10:01:05.000Z", "completedAt": null}]}, {"id": "scan", "title": "Security scan", "status": "success", "column": 2, "row": 0, "environment": null, "matrix": false, "durationMs": 80000, "startedAt": "2026-12-05T10:05:51.000Z", "failedStep": null, "gates": [], "unplaced": false, "queuedMs": 10000, "startOffsetMs": 341000, "endOffsetMs": 431000, "baselineMs": 75000, "evidence": [], "waitReason": null, "jobs": [{"id": 1020, "name": "Security scan", "status": "success", "durationMs": 80000, "url": null, "failedStep": null, "queuedMs": 10000, "startedAt": "2026-12-05T10:05:51.000Z", "completedAt": null}]}, {"id": "sbom", "title": "SBOM", "status": "success", "column": 2, "row": 1, "environment": null, "matrix": false, "durationMs": 35000, "startedAt": "2026-12-05T10:05:51.000Z", "failedStep": null, "gates": [], "unplaced": false, "queuedMs": 10000, "startOffsetMs": 341000, "endOffsetMs": 386000, "baselineMs": null, "evidence": [], "waitReason": null, "jobs": [{"id": 1021, "name": "SBOM", "status": "success", "durationMs": 35000, "url": null, "failedStep": null, "queuedMs": 10000, "startedAt": "2026-12-05T10:05:51.000Z", "completedAt": null}]}, {"id": "sign", "title": "Sign and attest", "status": "success", "column": 3, "row": 0, "environment": null, "matrix": false, "durationMs": 50000, "startedAt": "2026-12-05T10:07:17.000Z", "failedStep": null, "gates": [], "unplaced": false, "queuedMs": 6000, "startOffsetMs": 431000, "endOffsetMs": 487000, "baselineMs": 48000, "evidence": [], "waitReason": null, "jobs": [{"id": 1030, "name": "Sign and attest", "status": "success", "durationMs": 50000, "url": null, "failedStep": null, "queuedMs": 6000, "startedAt": "2026-12-05T10:07:17.000Z", "completedAt": null}]}, {"id": "stg", "title": "Deploy to staging", "status": "success", "column": 4, "row": 0, "environment": "staging", "matrix": false, "durationMs": 140000, "startedAt": "2026-12-05T10:08:34.000Z", "failedStep": null, "gates": [{"summary": "Deploy to staging for northwind-bank/payments-api", "reviewers": [], "kind": "v19_approval", "environment": "staging", "state": "approved", "requestId": "r1", "waitingSince": "2026-12-05T10:06:50.000Z", "decidedAt": "2026-12-05T10:08:25.000Z"}], "unplaced": false, "queuedMs": 9000, "startOffsetMs": 505000, "endOffsetMs": 654000, "baselineMs": 150000, "evidence": [], "waitReason": null, "jobs": [{"id": 1040, "name": "Deploy to staging", "status": "success", "durationMs": 140000, "url": null, "failedStep": null, "queuedMs": 9000, "startedAt": "2026-12-05T10:08:34.000Z", "completedAt": null}]}, {"id": "smoke", "title": "Smoke tests", "status": "success", "column": 5, "row": 0, "environment": "staging", "matrix": false, "durationMs": 75000, "startedAt": "2026-12-05T10:10:54.000Z", "failedStep": null, "gates": [], "unplaced": false, "queuedMs": 0, "startOffsetMs": 654000, "endOffsetMs": 729000, "baselineMs": null, "evidence": [], "waitReason": null, "jobs": [{"id": 1050, "name": "Smoke tests", "status": "success", "durationMs": 75000, "url": null, "failedStep": null, "queuedMs": 0, "startedAt": "2026-12-05T10:10:54.000Z", "completedAt": null}]}, {"id": "prod", "title": "Deploy to production", "status": "waiting", "column": 6, "row": 0, "environment": "production", "matrix": false, "durationMs": null, "startedAt": null, "failedStep": null, "gates": [{"summary": "Deploy to production for northwind-bank/payments-api", "reviewers": [], "kind": "v19_approval", "environment": "production", "state": "pending", "requestId": "r2", "awaitingSecondApprover": true, "waitingSince": "2026-12-05T10:12:15.000Z", "decidedAt": null}], "unplaced": false, "queuedMs": null, "startOffsetMs": null, "endOffsetMs": null, "baselineMs": 160000, "evidence": [], "waitReason": null, "jobs": [{"id": 1060, "name": "Deploy to production", "status": "waiting", "durationMs": null, "url": null, "failedStep": null, "queuedMs": null, "startedAt": null, "completedAt": null}]}, {"id": "verify", "title": "Verify", "status": "pending", "column": 7, "row": 0, "environment": "production", "matrix": false, "durationMs": null, "startedAt": null, "failedStep": null, "gates": [], "unplaced": false, "queuedMs": null, "startOffsetMs": null, "endOffsetMs": null, "baselineMs": 60000, "evidence": [], "waitReason": null, "jobs": [{"id": 1070, "name": "Verify", "status": "pending", "durationMs": null, "url": null, "failedStep": null, "queuedMs": null, "startedAt": null, "completedAt": null}]}], "edges": [{"from": "prep", "to": "types"}, {"from": "prep", "to": "t1"}, {"from": "prep", "to": "t2"}, {"from": "prep", "to": "build"}, {"from": "types", "to": "scan"}, {"from": "types", "to": "sbom"}, {"from": "t1", "to": "scan"}, {"from": "t1", "to": "sbom"}, {"from": "t2", "to": "scan"}, {"from": "t2", "to": "sbom"}, {"from": "build", "to": "scan"}, {"from": "build", "to": "sbom"}, {"from": "scan", "to": "sign"}, {"from": "sbom", "to": "sign"}, {"from": "sign", "to": "stg"}, {"from": "stg", "to": "smoke"}, {"from": "smoke", "to": "prod"}, {"from": "prod", "to": "verify"}], "runGates": [], "insights": {"criticalPath": ["prep", "t1", "scan", "sign", "stg", "smoke", "prod", "verify"], "criticalPathMs": 1107000, "slowestNodeId": "t1", "approvalWaitMs": 467000, "pendingGates": 1, "failedNodes": [], "longestQueueMs": 64000, "regressions": [], "baselineRuns": 12}},
  // Needs you: approvals waiting on this person (Home Gravity picture, bell, Deployments approvals).
  listDeployApprovalsToDecide: { requests: [
    { id: "ap1", environmentId: "env-prod", repositoryFullName: "northwind-bank/payments-api", commitSha: "4f1c2b9e8d7a6c5b4a3f2e1d0c9b8a7f6e5d4c3b", status: "pending", requiredApprovals: 2, approvals: 1, createdAt: ago(135), expiresAt: ago(-60 * 22), kind: "deploy", reason: "Checkout fix v2.14.1", requestedBy: "sam.okafor@northwind.example", requester: "Sam Okafor" },
    { id: "ap2", environmentId: "env-stg", repositoryFullName: "northwind-bank/card-portal", commitSha: "9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b", status: "pending", requiredApprovals: 1, approvals: 0, createdAt: ago(24), expiresAt: ago(-60 * 23), kind: "deploy", reason: "Card portal theme update", requestedBy: "priya.shah@northwind.example", requester: "Priya Shah" },
  ] },
  listGatewayRequestsToDecide: { requests: [
    { id: "gw1", agentName: "Release bot", actionKind: "restart", environment: "Production", target: "ledger-sync workers", summary: "restart the ledger-sync workers", riskLevel: "medium", awaitingSecondApprover: false, createdAt: ago(7), expiresAt: ago(-50) },
  ] },
  // Batches: an Airflow 3 deployment with Northwind's nightly jobs and the automations that wait on them.
  airflowConnection: { connected: true, status: "connected", connectionId: "af_northwind", connectionUpdatedAt: ago(60 * 24 * 12), baseUrl: "https://airflow.northwind.example", version: "3.0.2", dagCount: 6, authMode: "token", lastValidatedAt: at(-18) },
  listAirflowDags: { dags: [
    { dagId: "ledger_sync_nightly", displayName: "Ledger sync (nightly)", description: "Copies the day's ledger postings into the reporting warehouse.", paused: false, owners: ["data-platform"], tags: ["ledger", "nightly"] },
    { dagId: "card_settlement_export", displayName: "Card settlement export", description: "Builds the settlement file for the card network.", paused: false, owners: ["payments"], tags: ["cards"] },
    { dagId: "fx_rates_refresh", displayName: "FX rates refresh", description: "Loads end-of-day exchange rates.", paused: false, owners: ["treasury"], tags: ["fx"] },
    { dagId: "risk_scores_refresh", displayName: "Risk scores refresh", description: "Recomputes customer risk scores from the warehouse.", paused: false, owners: ["risk"], tags: ["risk"] },
    { dagId: "statement_render", displayName: "Statement render", description: "Renders monthly customer statements.", paused: false, owners: ["customer-docs"], tags: ["statements"] },
    { dagId: "fraud_features_backfill", displayName: "Fraud features backfill", description: "One-off backfill of fraud model features.", paused: true, owners: ["risk"], tags: ["fraud"] },
  ] },
  listAirflowDagRuns: (dagId: string) => Promise.resolve({ ok: true, data: { runs: [0, 1, 2, 3].map(i => ({ dagId, dagRunId: `scheduled__2026-12-0${6 - i}T02:00:00+00:00`, state: i === 1 && dagId === "card_settlement_export" ? "failed" : "success", logicalDate: at(-60 * 24 * i - 300), startedAt: at(-60 * 24 * i - 300), endedAt: at(-60 * 24 * i - 262) })) } }),
  listAirflowAutomations: { automations: [
    { id: "aa1", name: "Publish ledger reports after the nightly sync", dagId: "ledger_sync_nightly", enabled: true, triggerMode: "dag_completion", scheduleCron: null, requiredDagState: "success", dependencyDagIds: ["fx_rates_refresh"], actionType: "none", repositoryFullName: null, sourceRef: null, pullRequestBase: null, pullRequestTitle: null, environmentId: null, approvalRequired: false, maxRetries: 3, retryDelaySeconds: 60, lastEvaluatedAt: at(-240), nextScheduledAt: null },
    { id: "aa2", name: "Restart ledger-sync workers once settlement is out", dagId: "card_settlement_export", enabled: true, triggerMode: "dag_completion", scheduleCron: null, requiredDagState: "success", dependencyDagIds: ["ledger_sync_nightly"], actionType: "deploy", repositoryFullName: "northwind-bank/ledger-sync", sourceRef: "main", pullRequestBase: null, pullRequestTitle: null, environmentId: "env-prod", approvalRequired: true, maxRetries: 3, retryDelaySeconds: 60, lastEvaluatedAt: at(-230), nextScheduledAt: null },
    { id: "aa3", name: "Open a pull request with refreshed risk thresholds", dagId: "risk_scores_refresh", enabled: true, triggerMode: "dag_completion", scheduleCron: null, requiredDagState: "success", dependencyDagIds: ["ledger_sync_nightly", "fx_rates_refresh"], actionType: "open_pull_request", repositoryFullName: "northwind-bank/risk-config", sourceRef: "main", pullRequestBase: "main", pullRequestTitle: "Refresh risk thresholds", environmentId: null, approvalRequired: true, maxRetries: 3, retryDelaySeconds: 60, lastEvaluatedAt: at(-200), nextScheduledAt: null },
    { id: "aa4", name: "Render statements on the first of the month", dagId: "statement_render", enabled: true, triggerMode: "schedule", scheduleCron: "0 6 1 * *", requiredDagState: "success", dependencyDagIds: ["ledger_sync_nightly"], actionType: "none", repositoryFullName: null, sourceRef: null, pullRequestBase: null, pullRequestTitle: null, environmentId: null, approvalRequired: false, maxRetries: 3, retryDelaySeconds: 60, lastEvaluatedAt: at(-1440), nextScheduledAt: at(60 * 24 * 25) },
    { id: "aa5", name: "Notify fraud team after the backfill", dagId: "fraud_features_backfill", enabled: false, triggerMode: "dag_completion", scheduleCron: null, requiredDagState: "success", dependencyDagIds: ["risk_scores_refresh"], actionType: "none", repositoryFullName: null, sourceRef: null, pullRequestBase: null, pullRequestTitle: null, environmentId: null, approvalRequired: false, maxRetries: 3, retryDelaySeconds: 60, lastEvaluatedAt: null, nextScheduledAt: null },
  ], executions: [
    { id: "ax1", automationId: "aa2", sourceDagId: "card_settlement_export", sourceDagRunId: "scheduled__2026-12-06T02:00:00+00:00", sourceDagState: "success", status: "pending_approval", attempt: 0, errorCode: null, resultJson: null, createdAt: at(-230) },
    { id: "ax2", automationId: "aa1", sourceDagId: "ledger_sync_nightly", sourceDagRunId: "scheduled__2026-12-06T02:00:00+00:00", sourceDagState: "success", status: "completed", attempt: 1, errorCode: null, resultJson: null, createdAt: at(-240) },
  ] },
  getPreview: { enabled: true, screenshots: true, canManage: true,
    targets: [
      { host: "payments-staging.northwind.example", url: "https://payments-staging.northwind.example", label: "payments-api in Staging", source: "hosting", environmentId: "env_stage", environmentName: "Staging", repositoryFullName: "northwind-bank/payments-api", pullRequestNumber: null, liveCommitSha: "4f1c2b9e8d7a6c5b4a3f2e1d0c9b8a7f6e5d4c3b", liveSince: ago(40) },
      { host: "status.northwind.example", url: "https://status.northwind.example", label: "Status check (V19 Watch)", source: "watch", environmentId: "env_prod", environmentName: "Production", repositoryFullName: null, pullRequestNumber: null, liveCommitSha: null, liveSince: null },
    ],
    visits: [
      { id: "pv1", host: "payments-staging.northwind.example", actor: "person", byName: "Priya Shah", byYou: false, approvalId: "ap1", pullRequestNumber: null, gatewayRequestId: null, repositoryFullName: "northwind-bank/payments-api", commitSha: "4f1c2b9e8d7a6c5b4a3f2e1d0c9b8a7f6e5d4c3b", liveCommitSha: "4f1c2b9e8d7a6c5b4a3f2e1d0c9b8a7f6e5d4c3b", match: "same", buildChanged: false, startedAt: ago(30), seconds: 164, pages: [{ path: "/checkout", title: "Checkout", at: ago(30) }, { path: "/checkout/card", title: "Pay by card", at: ago(29) }, { path: "/receipt", title: "Receipt", at: ago(28) }], refusedCount: 1, probe: null, screenshots: [] },
    ] },
  deployCalendar: () => Promise.resolve({ ok: true, data: {
    environments: (DATA as any).openWater.environments,
    slots: [
      { id: "sl1", environmentId: "env_prod", title: "Checkout fix v2.14.1 to production", repositoryFullName: "northwind-bank/payments-api", startsAt: at(60 * 10), endsAt: at(60 * 11), bookedBy: "Priya Shah", bookedByUserId: "u_priya", status: "booked", createdAt: at(-60 * 3) },
      { id: "sl2", environmentId: "env_stage", title: "Card portal theme update", repositoryFullName: "northwind-bank/card-portal", startsAt: at(60 * 32), endsAt: at(60 * 33), bookedBy: "Sam Okafor", bookedByUserId: "u_sam", status: "booked", createdAt: at(-60 * 5) },
    ],
    deploys: [], policy: { feeds: "on", feedDetail: "full", overlap: "warn" }, myFeed: null,
    me: "Alex Rivera", meId: "u_alex", readAt: at(0), canManage: true,
  } }),
  ...UPGRADE_DATA,
};
