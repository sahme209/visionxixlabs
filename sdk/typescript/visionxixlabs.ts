/**
 * visionxixlabs.ts — Phase 399.
 *
 * Drop-in TypeScript client for the VisionXIXLabs v1 API.
 * Zero external dependencies — runs on Node 18+, Bun, Deno, Cloudflare
 * Workers, Vercel Edge runtime. Uses only the global `fetch` and the
 * Web Crypto API.
 *
 * Usage:
 *
 *   import { VisionXIXLabs, verifyWebhookSignature } from "./visionxixlabs";
 *
 *   const client = new VisionXIXLabs({ apiKey: process.env.VXL_API_KEY! });
 *
 *   // 1. 3-line integration test:
 *   const me = await client.whoami();
 *   console.log(`Signed in as ${me.organization.id} on ${me.organization.planTier}`);
 *
 *   // 2. Read the release-gate verdict (CI deploy gate):
 *   const gate = await client.releaseGate();
 *   if (!gate.gate?.passed) process.exit(1);
 *
 *   // 3. Trigger a coding run:
 *   const run = await client.startCodingRun({
 *     instruction: "Add a /healthz route",
 *     repoRef: "acme/example",
 *     branchHint: "main",
 *   });
 *
 *   // 4. Verify a webhook delivery:
 *   const ok = await verifyWebhookSignature({
 *     rawBody, signatureHex, timestampSec, secret,
 *   });
 */

export interface VisionXIXLabsOptions {
  apiKey: string;
  baseUrl?: string;                       // default https://visionxixlabs.com
  fetchImpl?: typeof fetch;               // override for tests
  timeoutMs?: number;                     // default 30s
}

export interface WhoamiResponse {
  ok: true;
  apiKey: { id: string; env: "live" | "test"; scopes: ReadonlyArray<string> };
  organization: { id: string; planTier: string };
  quota: {
    monthlyLimit: number | null;
    currentCalls: number;
    remaining: number | null;
    ratio: number | null;
    nearLimit: boolean;
  };
  serverTimeSec: number;
}

export interface WorkspaceConfigResponse {
  ok: true;
  environments: Array<{ slug: string; name: string; tier: string; tags: string[]; changeWindow: unknown | null }>;
  variableSets: Array<{ slug: string; name: string; selector: string; version: number }>;
  /** Plain configuration; secret references (secret://…) are returned unresolved. */
  variables: Array<{ key: string; value: string; version: number; scope: "workspace" | "set" | "environment"; set?: string; environment?: string | null }>;
  checks: { kind: "v19.checks"; version: 1; checks: Array<{ key: string; name: string; kind: string; stage: string; mode: string; enabled: boolean; spec: unknown; version: number }> };
}

export interface EnvironmentVariablesResponse {
  ok: true;
  environment: { slug: string; name: string };
  /** Resolved plain configuration: workspace defaults, then matching variable sets, then this environment's overrides. Never secrets. */
  variables: Record<string, string>;
  sources: Record<string, "workspace" | "set" | "environment">;
  /** Present when two matching variable sets give a key different values (the set whose slug sorts last applies). */
  conflicts?: Array<{ key: string; sets: string[] }>;
  /** Variables whose value is a secret reference (secret://provider/path#field). V19 never resolves them; read them in your CI. */
  secretRefs?: Record<string, { provider: "aws-sm" | "aws-ssm" | "gcp-sm" | "azure-kv" | "vault"; path: string; field: string | null }>;
  /** SHA-256 fingerprint of the resolved set; record it with your deployment. */
  digest: string;
  count: number;
}

export interface CheckResultInput {
  checkKey: string;
  checkVersion: number;
  stage: "plan" | "validate" | "approve" | "deploy" | "verify" | "recover";
  status: "passed" | "failed" | "error";
  durationMs?: number;
  runUrl?: string;
  environmentSlug?: string;
  releaseRef?: string;
  /** Unique per check run, e.g. `${runId}-${attempt}-${checkKey}`; retries with the same key record once. */
  idempotencyKey: string;
  /** Cost estimate checks only: estimated monthly cost in US dollars. V19 decides pass or fail against the check's limit. */
  monthlyCostUsd?: number;
  /** Security scan checks only: finding counts. V19 fails the result when they are over the check's critical or high limit. */
  findings?: { critical: number; high: number; medium?: number; low?: number };
  /** Security scan checks only, instead of findings: the scanner's SARIF 2.1.0 log (up to 4 MB). V19 reads the findings itself. */
  sarif?: Record<string, unknown>;
  /** Code coverage checks only: coverage in percent. V19 fails the result under the check's minimum or past its allowed drop. */
  coverage?: { linePercent: number; branchPercent?: number };
}

export interface FreezeDeploymentsInput {
  /** "production" freezes environments with the prod tier; "all" freezes every environment. */
  scope: "production" | "all";
  /** 1 to 24 hours from now. */
  hours: number;
  reason: string;
  /** Optional; a retried call with the same key within 24 hours does not freeze again. */
  idempotencyKey?: string;
}

export type FreezeDeploymentsResponse =
  | { ok: true; environments: string[]; skipped: string[]; endsAt: string }
  | { ok: true; duplicate: true; summary: string };

export interface ChangeTicketInput {
  provider: "jira" | "servicenow";
  /** Jira issue key (OPS-123) or ServiceNow change number (CHG0012345). */
  ticketKey: string;
  state: "approved" | "rejected" | "cancelled" | "closed";
  /** Optional scope: the environment slug and full commit SHA the ticket covers. */
  environment?: string;
  commit?: string;
  /** Optional implementation window (ISO 8601). */
  windowStart?: string;
  windowEnd?: string;
  approvedBy?: string;
  url?: string;
  /** When the ticket changed in Jira or ServiceNow (ISO 8601); orders out-of-order deliveries. */
  updatedAt?: string;
}

export type ChangeTicketResponse = { ok: true; data: { id: string; recordedAt: string } };

export type ChangeRiskLevel = "low" | "medium" | "high" | "critical";

/** A non-code change submitted for the same gates as a deployment. */
export interface CreateDeploymentInput {
  /** "owner/repo" on the connected GitHub App installation. */
  repository: string;
  /** Environment slug, e.g. "production". */
  environment: string;
  ref?: string;
  refKind?: "branch" | "tag";
  pullRequestNumber?: number;
  promotedFromExecutionId?: string;
  changeTicket?: string;
  /** Required while a stability warning is active (10+ characters). */
  stabilityReason?: string;
}

export interface SloSample { service: string; /** ISO time on the hour. */ hourStart: string; good: number; total: number }
export interface SloServiceBudget { service: string; availability: number; totalRequests: number; failures: number; budgetFailures: number; remainingBudget: number; burnRate: number | null; lastHourBurnRate: number | null; verdict: "healthy" | "burning_fast" | "exhausted" }
export interface SloEnvironmentHealth {
  environment: string; tier: string; target: number; windowDays: number; gate: boolean;
  verdict: "healthy" | "burning_fast" | "exhausted" | "no_data" | "unavailable"; deploysBlocked: boolean;
  services: Array<{ service: string; availability: number; remainingBudget: number; remainingBudgetPercent: number | null; burnRate: number | null; lastHourBurnRate: number | null; verdict: string; totalRequests: number; lastResetAt: string | null }>;
  resets: Array<{ service: string; resetAt: string; reason: string }>;
}
/** One service's V19 Watch verdict for the release live now ("unknown" = too little data, never healthy). */
/** Actions accepted by POST /api/v1/watch. */
export type WatchAction = "save_service" | "delete_service" | "save_check" | "delete_check" | "save_heartbeat" | "rotate_heartbeat" | "delete_heartbeat" | "save_status_page" | "delete_status_page" | "post_incident" | "update_incident" | "mute_service" | "run_check";

export interface WatchSignal {
  serviceId: string; service: string; environmentId: string; repositoryFullName: string;
  verdict: "healthy" | "degraded" | "failing" | "unknown"; reasons: string[];
  release: { executionId: string; commitSha: string | null; liveSince: string } | null;
  probes: { runs: number; failed: number; p95Ms: number | null };
  traffic: { requests: number; errors: number; p95Ms: number | null } | null;
  checkedAt: string;
}
export interface ErrorBudgetReset { environment: string; service: string; resetAt: string; wasExhausted: boolean; verdict: ErrorBudget["verdict"] | null; deploysBlocked: boolean | null }
export interface ErrorBudget { environment: string; target: number; windowDays: number; gate: boolean; verdict: "healthy" | "burning_fast" | "exhausted" | "no_data"; deploysBlocked: boolean; exhausted: string[]; fastBurning: string[]; services: SloServiceBudget[] }

export interface RegulatorControl { key: string; reference: string; requirement: string; evidence: string; covered: number; population: number; percent: number | null; exceptions: string[] }
export type AuditStreamKind = "splunk_hec" | "datadog" | "elastic" | "syslog" | "http" | "s3" | "azure_blob" | "gcs";
/** Object storage kinds (s3, azure_blob, gcs) take `config` and no url, site or token: V19 signs a short-lived token per batch. */
export interface AuditStreamInput { name: string; kind: AuditStreamKind; url?: string; site?: string; token?: string; config?: Record<string, string>; enabled?: boolean; backfillDays?: number }
export interface PrivilegedAccessGrant { id: string; userId: string; userLabel: string; role: "admin" | "operator" | "security_reviewer" | "finance_viewer"; reason: string; ticket: string | null; minutes: number; status: "pending" | "active" | "denied" | "cancelled" | "expired" | "revoked" | "lapsed"; breakGlass: boolean; requestedAt: string; decidedByUserId: string | null; decidedAt: string | null; decisionNote: string | null; activatedAt: string | null; expiresAt: string | null; minutesLeft: number; endedAt: string | null; endReason: string | null; reviewedByUserId: string | null; reviewedAt: string | null; reviewNote: string | null; needsReview: boolean }
export interface PrivilegedAccessPolicy { enabled: boolean; maxMinutes: number; allowedRoles: Array<PrivilegedAccessGrant["role"]>; breakGlass: boolean; requireTicket: boolean }
export interface AccessReviewCampaign { id: string; name: string; status: "open" | "completed" | "cancelled"; dueAt: string | null; overdue: boolean; unusedDays: number; createdAt: string; createdByUserId: string; completedAt: string | null; completedByUserId: string | null; digest: string | null; signed: boolean; scheduled?: boolean; progress: { total: number; decided: number; pending: number; keep: number; revoke: number; change: number; percent: number } }
export interface AuditRetention { policy: { retentionDays: number | null; pendingRetentionDays: number | null; pendingEffectiveAt: string | null; requireStreamed: boolean; updatedAt: string | null; lastRunAt: string | null; lastRunPurged: number; lastRunStoppedBy: string | null }; holds: Array<{ id: string; name: string; reason: string; matter: string | null; fromDate: string | null; toDate: string | null; createdByUserId: string; createdAt: string; releasedAt: string | null; releasedByUserId: string | null; releaseNote: string | null; active: boolean }>; activeHoldCount: number; seals: { total: number; purged: number; oldestKeptFrom: string | null }; next: { cutoff: string | null; windows: number; held: number; stoppedBy: string }; signingKeyConfigured: boolean; streams: { enabled: number }; checkedAt: string }
export interface EvidenceSchedule { id: string; name: string; framework: "dora" | "sox" | "soc2" | "pci" | "iso27001" | "hipaa" | "hitrust" | "nist80053"; cadence: "monthly" | "quarterly" | "annual"; destinationStream: string | null; enabled: boolean; nextRunAt: string; lastRunAt: string | null; lastStatus: string | null; lastError: string | null; createdByUserId: string; createdAt: string }
export interface EvidenceDelivery { id: string; scheduleId: string; scheduleName: string; framework: string; period: string; from: string; to: string; digest: string | null; signed: boolean; status: "delivered" | "stored" | "failed"; objectKey: string | null; error: string | null; trigger: "schedule" | "manual"; createdAt: string }
export interface EvidenceDeliveryPack { format: "v19.evidence-delivery.v1"; delivery: EvidenceDelivery; pack: Record<string, unknown> | null; signature: { algorithm: "RS256"; jws: string } | null }
/** The workspace's recurring access review schedule (null when none was ever set). */
export interface AccessReviewSchedule { enabled: boolean; cadence: "monthly" | "quarterly" | "semiannual" | "annual"; dueDays: number; unusedDays: number; nextRunAt: string | null; lastRunAt: string | null; lastStatus: "opened" | "skipped_open_review" | "failed" | null; lastCampaignId: string | null; updatedAt: string; updatedByUserId: string }
export interface AccessReviewCertification { format: "v19.access-review-certification.v1"; organizationId: string; campaign: { id: string; name: string; createdAt: string; createdByUserId: string; dueAt: string | null; unusedDays: number; completedAt: string; completedByUserId: string }; totals: AccessReviewCampaign["progress"] & { followedRecommendation: number }; items: Array<{ userId: string; userLabel: string; role: string; customRoleId: string | null; grantedAt: string | null; lastActivityAt: string | null; recommendation: string; reason: string; decision: string; newRole: string | null; decidedByUserId: string | null; decidedAt: string | null; note: string | null; applyResult: string | null }>; digest: { algorithm: "sha256"; value: string }; signature: { algorithm: "RS256"; jws: string; keyId: string; issuer: string; jwksUri: string; audience: "v19:access-review" } | null; verification: { digestMatchesStoredRecord: boolean } }
export interface AuditStream { name: string; kind: AuditStreamKind; url: string; site: string | null; config: Record<string, string> | null; issuer?: string; subject?: string; label: string; verification: "standard" | "preview"; enabled: boolean; hasToken: boolean; deliveredThrough: string; deliveredCount: number; consecutiveFailures: number; lastDeliveredAt: string | null; lastError: string | null; createdBy: string; updatedAt: string }
export interface DeploymentOutputs { id: string; environmentId: string; outputs: Record<string, string>; promotedFrom: { id: string; environmentId: string; outputs: Record<string, string> } | null }
export interface DeploymentNote { id: string; kind: "note" | "incident" | "verification" | "rollback_reason"; text: string; url: string | null; at: string; apiKeyId: string | null; userId: string | null }
export interface DeploymentAnnotations { id: string; environmentId?: string; tags: string[]; notes: DeploymentNote[] }
/** A pipeline's answer from /api/v1/lanes: "go" (deploy, then finish) or "wait" (ask again with the same runKey). */
export interface DeployLaneTurn {
  status: "go" | "wait"; claimId: string | null; lane: "on" | "off"; position: number | null; ahead: number;
  holder: { actor: string; repository: string; ref: string | null; source: string; minutes: number } | null;
  alreadyHolding: boolean; environment: { slug: string; name: string }; message: string;
}
export interface DeployLaneEntry { actor: string; repository: string; ref: string | null; source: string; runKey: string | null; rollback: boolean; position: number | null; minutes: number; yours: boolean }
export interface DeployLaneView { environment: { slug: string; name: string }; lane: "on" | "off"; /** "repository": each repository has its own line (one deploy at a time per repository). */ scope: "environment" | "repository"; maxHoldMinutes: number; holder: DeployLaneEntry | null; /** One holder per repository when scope is "repository"; at most one otherwise. */ holders: DeployLaneEntry[]; waiting: DeployLaneEntry[]; overlap: boolean; sentence: string; readAt: string }
/** A deploy calendar slot as /api/v1/deploy-slots shows it. A deploy in it may start at `opensAt` (15 minutes early). */
export interface DeploySlot {
  id: string; environment: string; title: string; repository: string | null; ref: string | null; note: string | null;
  startsAt: string; endsAt: string; opensAt: string; bookedBy: string; yours: boolean; openNow: boolean;
}
/** Book a slot: an exact time, "now" (the default) or "next" (the first clear time in 14 days); `minutes` defaults to 30. */
/** What changeDeploySlot may change. Leave a field out to keep it; `null` clears repository, ref or note. */
export interface DeploySlotChange {
  title?: string;
  repository?: string | null;
  ref?: string | null;
  note?: string | null;
  startsAt?: string;
  endsAt?: string;
  minutes?: number;
}

export interface DeploySlotBooking {
  environment: string; title: string; startsAt?: "now" | "next" | string; endsAt?: string; minutes?: number;
  repository?: string; ref?: string; note?: string;
}
export interface DeploySlotStanding {
  slotRequired: boolean; mayDeployNow: boolean; message: string;
  yourOpenSlot: string | null; yourNextSlot: { id: string; opensAt: string } | null;
}
export interface DeploySlotsView {
  environment: { slug: string; name: string; slotRequired: boolean };
  standing: DeploySlotStanding;
  slots: DeploySlot[];
  openings: Array<{ startsAt: string; endsAt: string }>;
  readAt: string;
}
/** A V19 change ticket as /api/v1/v19-change-tickets shows it. Deploy under it with `changeTicket: key` once `standing.mayDeployNow`. */
export interface V19ChangeTicket {
  id: string; key: string; title: string; environment: string; state: string;
  phase: "awaiting_approval" | "scheduled" | "window_open" | "deploying" | "in_review" | "rejected" | "cancelled" | "closed";
  risk: "low" | "medium" | "high"; riskReasons: string[]; changeType: "normal" | "standard" | "emergency";
  requiredApprovals: number; approvals: number; windowStart: string; windowEnd: string; yours: boolean;
  closure?: { outcome: string; closedAt: string; deploymentId: string | null; incidentIds: string[]; summary: string };
  standing: { mayDeployNow: boolean; waitingFor: "approval" | "window" | null; final: boolean; reason: string };
  url: string;
}
/** Raise a ticket: `startsAt` is "now" (the default), "next" (the first free slot in 14 days) or an ISO time; `minutes` defaults to 60. */
export interface V19ChangeTicketRequest {
  environment: string; title: string; startsAt?: "now" | "next" | string; minutes?: number; endsAt?: string;
  summary?: string; repository?: string; commit?: string; rollbackPlan?: string; testPlan?: string;
  changeType?: "normal" | "standard" | "emergency"; standardChange?: string; emergencyReason?: string;
}
export interface DeploymentAnnotationChange { addTags?: string[]; removeTags?: string[]; note?: { text: string; kind?: DeploymentNote["kind"]; url?: string } }
export interface TaggedDeployment { id: string; environmentId: string; repositoryFullName: string; sourceRef: string | null; sourceCommitSha: string | null; status: string; conclusion: string | null; tags: string[]; createdAt: string; completedAt: string | null }
export interface RunbookRunRequest { key: string; environment: string; reason: string; changeTicket?: string; source?: string }
export interface RunbookRun { id: string; runbookKey: string; runbookTitle: string; environment: string; reason: string; requestedBy: string; requiredApprovals: number; approvals: number; status: string; conclusion: string | null; workflowUrl: string | null; createdAt: string; expiresAt: string }
export interface DeploymentBadge { repository: string; environment: string; label: string; url: string; markdown: string; createdAt: string }
export interface CertificateInput { name: string; pem?: string; host?: string; port?: number; environment?: string | null; warnDays?: number }
export interface Certificate { name: string; source: "uploaded" | "endpoint"; host: string | null; port: number | null; environment: string | null; warnDays: number; subject: string; issuer: string; sans: string[]; serialNumber: string; fingerprint256: string; notBefore: string; notAfter: string; chainLength: number; chainComplete: boolean; trusted: boolean | null; level: "ok" | "expiring" | "expired"; daysLeft: number; lastCheckedAt: string | null; lastError: string | null; archivedAt: string | null; createdBy: string; updatedAt: string }
export interface ConfigContract { target: string; format: "json" | "lines" | "text"; maxBytes?: number | null; maxEntries?: number | null; fieldCount?: number | null; fieldDelimiter?: string; requiredKeys?: string[]; maxGrowthPercent?: number | null }
export interface DeployCredentialsInput { environment: string; audience?: string; deploymentId?: string; workflowRunId?: string }
export interface DeployCredentials { token: string; expiresAt: string; subject: string; audience: string; issuer: string; deploymentId?: string }
export interface RegulatorPack { kind: "v19.regulator_pack"; framework: string; frameworkName: string; from: string; to: string; population: Record<string, number>; controls: RegulatorControl[]; governedChanges: unknown[]; observedChanges: unknown[]; digest: string; changeReportDigest: string; truncated: boolean; disclaimer: string }

export interface DeploymentStatus {
  id: string;
  environmentId: string;
  repositoryFullName: string;
  sourceRef: string;
  sourceCommitSha: string;
  workflowUrl: string | null;
  source: string;
  status: string;
  conclusion: string | null;
  rollbackStatus: string | null;
  /** Failed-job re-runs V19 started on its own because the environment is tagged `auto-retry:N`. */
  autoRetries?: number;
  completedAt: string | null;
  createdAt: string;
}

export interface CreateDeploymentResponse {
  ok: true;
  data: { dispatched: boolean; execution: DeploymentStatus | null; trackingAvailable: boolean; policyId: string | null; governanceMode: string; replayed?: boolean };
}

export interface SubmitChangeInput {
  /** Environment slug. */
  environment: string;
  kind: "config" | "feature_flag" | "policy" | "database" | "iam" | "network" | "infrastructure" | "other";
  /** What changes, e.g. "payments/limits.yaml" or an IAM role ARN. */
  target: string;
  summary: string;
  /** sha256 (hex) of the exact change content; keep it for every stage of the same change. */
  contentHash: string;
  /** Share of the fleet or users this stage reaches, 1..100. Production starts small and widens. */
  blastRadiusPercent: number;
  destructive?: boolean;
  rollbackPlan?: string;
  /** Identity that applies the change in the cloud (used to explain audit-log events). */
  executorIdentity?: string;
  changeTicket?: string;
  /** Raises the computed risk; can never lower it. */
  declaredRisk?: ChangeRiskLevel;
  agentId?: string;
  emergency?: boolean;
  emergencyReason?: string;
  /** The exact content (up to 1 MiB). Required when the target has a config contract; its sha256 must be contentHash. */
  content?: string;
}

export type SubmitChangeResponse = { ok: true; data: { id: string; decision: "allowed" | "awaiting_approval" | "blocked"; risk: ChangeRiskLevel; riskReasons: string[]; requiredApprovals: number; stage: string; reason?: string; detail?: string; approvalRequestId?: string | null } };

/** Health compared with before the change; a regression halts it. */
export interface ChangeHealthSignals {
  p95LatencyNowMs: number; p95LatencyBeforeMs: number;
  errorRateNow: number; errorRateBefore: number;
  saturationNow: number; saturationBefore: number;
  minutesSinceDeploy: number; anomalyDetected: boolean;
}

export type ChangeOutcomeResponse = { ok: true; data: { id: string; status: string; verification?: { verdict: string; reasons: string[] }; /** True when this outcome was already recorded; nothing changed. */ repeated?: true } };

export interface ObservedChangesInput {
  provider: "aws_cloudtrail" | "azure_activity" | "gcp_audit" | "kubernetes_audit" | "launchdarkly_audit" | "cloudflare_audit" | "github_audit";
  /** Native audit-log records, up to 500. */
  records: unknown[];
  /** Kubernetes only: the cluster name used in the environment's `cloud:k8s-<cluster>` tag. */
  cluster?: string;
}

export type ObservedChangesResponse = { ok: true; data: { received: number; changes: number; ignored: number; unwatched: number; duplicates: number; explained: number; unexplained: number; unexplainedIds: string[] } };

export type CheckResultResponse =
  | { ok: true; recorded: true; currentVersion: number; stale: boolean; recordedStatus?: "passed" | "failed" | "error"; statusReason?: "over_cost_limit" | "cost_missing" | null; monthlyCostDeltaCents?: number | null }
  | { ok: true; recorded: false; duplicate: true };

export interface ReleaseGateResponse {
  ok: true;
  hasRun: boolean;
  gate?: {
    passed: boolean;
    passRate: number;
    averageScore: number;
    summary: string;
    blockers: ReadonlyArray<{ kind: string; message: string }>;
  };
  regressionCount?: number;
  improvementCount?: number;
}

export interface StartRunResponse {
  ok: true;
  runId: string;
  correlationId: string;
  status: string;
  pollUrl: string;
}

export interface PipelineRunResponse {
  ok: true;
  run: {
    id: string;
    pipelineId: string;
    status: "queued" | "running" | "succeeded" | "failed" | "awaiting_approval";
    triggeredBy: string;
    correlationId: string;
    startedAt: string;
    completedAt: string | null;
    errorSummary: string | null;
    stages: ReadonlyArray<{
      id: string;
      stageId: string;
      stageKind: string;
      ordering: number;
      status: string;
      completedAt: string | null;
      errorMessage: string | null;
    }>;
  };
}

export type ConnectorHealthStatus = "healthy" | "degraded" | "stale" | "auth_failed" | "rate_limited";

export interface ConnectorHealthEntry {
  name: string;
  category: "cloud" | "vcs" | "db" | "monitoring" | "ide";
  status: ConnectorHealthStatus;
  stage: "auth" | "rate_limit" | "staleness" | "ratio" | "ok";
  reason: string;
  successRatio: number | null;
  ageMs: number | null;
  recentSuccessCount: number;
  recentErrorCount: number;
}

export interface ConnectorHealthResponse {
  ok: true;
  generatedAt: string;
  summary: {
    healthy: number;
    degraded: number;
    stale: number;
    auth_failed: number;
    rate_limited: number;
  };
  connectors: ReadonlyArray<ConnectorHealthEntry>;
}

export interface DecideApprovalInput {
  decision: "approved" | "rejected";
  reason?: string;
  /** Override the vote actor; defaults to `api_key:<keyId>`. */
  approverUserId?: string;
}

export interface DecideApprovalResponse {
  ok: true;
  runId: string;
  approvalId: string;
  vote: "approved" | "rejected";
  snapshotStatus: "pending" | "approved" | "rejected" | "expired";
  approvedCount: number;
  rejectedCount: number;
  requiredApprovers: number;
  /** True only when the projected quorum tipped this call to terminal. */
  isTerminal: boolean;
  decidedAt: string | null;
  stageTransitioned: boolean;
}

export interface StartCodingRunInput {
  instruction: string;
  repoRef: string;
  branchHint?: string;
  metadata?: Record<string, string>;
  /**
   * Optional Stripe-style idempotency key. When set, a duplicate
   * call with the same key + body returns the cached response
   * instead of firing a second pipeline run. 24h TTL.
   */
  idempotencyKey?: string;
}

/** One AI call in the usage ledger. settledCents is null until the provider's cost is final. */
export interface UsageRecord { id: string; createdAt: string; provider: string | null; model: string | null; status: string; inputTokens: number; outputTokens: number; settledCents: number | null }
export interface UsageRecordsPage { month: string; offset: number; hasMore: boolean; rows: UsageRecord[] }
export interface UsageTotals { calls: number; inputTokens: number; outputTokens: number; settledCents: number; pendingCalls: number }
export interface UsageAnalytics { month: string; group: "model" | "provider"; totals: UsageTotals; days: Array<UsageTotals & { day: string }>; groups: Array<UsageTotals & { label: string | null }>; groupsLimited: boolean }

export class VXLApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSeconds: number | null;
  constructor(args: { status: number; code: string; message: string; retryAfterSeconds: number | null }) {
    super(args.message);
    this.status = args.status;
    this.code = args.code;
    this.retryAfterSeconds = args.retryAfterSeconds;
    this.name = "VXLApiError";
  }
}

export class VisionXIXLabs {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: VisionXIXLabsOptions) {
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? "https://visionxixlabs.com").replace(/\/$/, "");
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  /** GET /api/v1/schema-version — latest database migration applied (release pipelines). Scope: checks:report. */
  schemaVersion(): Promise<{ ok: boolean; latestMigration: string | null }> {
    return this.get<{ ok: boolean; latestMigration: string | null }>("/api/v1/schema-version");
  }

  whoami(): Promise<WhoamiResponse> {
    return this.get<WhoamiResponse>("/api/v1/whoami");
  }

  releaseGate(): Promise<ReleaseGateResponse> {
    return this.get<ReleaseGateResponse>("/api/v1/release-gate");
  }

  /**
   * GET /api/v1/environments/{slug}/variables — resolved configuration for one
   * environment plus its fingerprint. Required scope: pipeline:read.
   */
  environmentVariables(slug: string): Promise<EnvironmentVariablesResponse> {
    return this.get<EnvironmentVariablesResponse>(`/api/v1/environments/${encodeURIComponent(slug)}/variables`);
  }

  /** The workspace's configuration as code: environments, variable sets, variables and checks. Required scope: config:read. */
  workspaceConfig(): Promise<WorkspaceConfigResponse> {
    return this.get<WorkspaceConfigResponse>("/api/v1/config");
  }

  /** GET /api/v1/policy: the workspace's policy file (rules and release autopilot) and its digest. Required scope: policy:propose. */
  getPolicy(): Promise<{ ok: true; document: Record<string, unknown>; digest: string }> {
    return this.get("/api/v1/policy");
  }

  /**
   * POST /api/v1/policy/requests: propose a policy file. Nothing applies until a different owner or admin
   * approves it in Governance. Returns { unchanged: true } when it already matches. Required scope: policy:propose.
   */
  proposePolicy(document: Record<string, unknown>): Promise<{ ok: true; unchanged: true } | { ok: true; request: { id: string; status: "pending"; loosens: boolean; existing: boolean } }> {
    return this.post("/api/v1/policy/requests", { document });
  }

  /** GET /api/v1/policy/requests/{id}: pending, applied, rejected or stale. Required scope: policy:propose. */
  getPolicyRequest(id: string): Promise<{ ok: true; request: { id: string; status: string; loosens: boolean; decidedAt: string | null; createdAt: string } }> {
    return this.get(`/api/v1/policy/requests/${encodeURIComponent(id)}`);
  }

  /**
   * POST /api/v1/environments/freeze — stop deployments now, e.g. from an incident workflow. Only starts a
   * freeze; ending one early stays with workspace owners and admins. Required scope: freeze:start.
   */
  freezeDeployments(input: FreezeDeploymentsInput): Promise<FreezeDeploymentsResponse> {
    return this.post<FreezeDeploymentsResponse>("/api/v1/environments/freeze", input as unknown as Record<string, unknown>);
  }

  /**
   * POST /api/v1/change-tickets — record a Jira or ServiceNow change ticket's state, from your change
   * system's automation. Environments that require a change ticket only deploy under an approved one.
   * Required scope: change:record.
   */
  recordChangeTicket(input: ChangeTicketInput): Promise<ChangeTicketResponse> {
    return this.post<ChangeTicketResponse>("/api/v1/change-tickets", input as unknown as Record<string, unknown>);
  }

  /**
   * POST /api/v1/deployments — start a governed deployment from CI, acting as the key's owner. Every
   * deployment gate applies; reuse the same idempotencyKey to retry safely (for example after people
   * approve the commit). A refusal throws VXLApiError with the gate's code, e.g. deploy_approval_required.
   * Required scope: deploy:request.
   */
  createDeployment(input: CreateDeploymentInput, idempotencyKey: string): Promise<CreateDeploymentResponse> {
    return this.post<CreateDeploymentResponse>("/api/v1/deployments", input as unknown as Record<string, unknown>, { "Idempotency-Key": idempotencyKey });
  }

  /** POST /api/v1/deployments/{id}/cancel — stop a running deployment. Required scope: deploy:request. */
  cancelDeployment(id: string): Promise<{ ok: true; data: { id: string; action: "cancel"; status: string } }> {
    return this.post(`/api/v1/deployments/${encodeURIComponent(id)}/cancel`, {});
  }

  /**
   * POST /api/v1/deployments/{id}/retry — re-run a failed deployment's failed jobs (same commit, within 24h). Scope: deploy:request.
   * Pass an `idempotencyKey` (e.g. the CI run id) so a timed-out call sent again gets the first answer back.
   */
  retryDeployment(id: string, idempotencyKey?: string): Promise<{ ok: true; data: { id: string; action: "retry"; status: string } }> {
    return this.post(`/api/v1/deployments/${encodeURIComponent(id)}/retry`, {}, idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined);
  }

  /**
   * POST /api/v1/slo/samples — report hourly good/total request counts per service (≤ 720; re-sending an
   * hour replaces it). The environment needs an `slo:<percent>` tag. The response says when a fast burn
   * right after a deployment means you should roll it back. Required scope: slo:report.
   */
  reportSloSamples(environment: string, samples: SloSample[]): Promise<{ ok: true; data: { recorded: number; rollbackRecommended: { deploymentExecutionId: string; services: string[] } | null } }> {
    return this.post("/api/v1/slo/samples", { environment, samples } as unknown as Record<string, unknown>);
  }

  /**
   * GET /api/v1/compliance/regulator-pack — change-management evidence mapped to one framework's
   * controls (coverage and the exact exception rows), including non-code changes and changes made
   * outside V19. Dates are YYYY-MM-DD, at most 366 days. Required scope: audit:read.
   */
  getRegulatorPack(framework: "dora" | "sox" | "soc2" | "pci" | "iso27001", from: string, to: string): Promise<{ ok: true; data: RegulatorPack }> {
    const q = new URLSearchParams({ framework, from, to });
    return this.get<{ ok: true; data: RegulatorPack }>(`/api/v1/compliance/regulator-pack?${q.toString()}`);
  }

  /**
   * POST /api/v1/deploy-credentials/token — a 10-minute OpenID Connect token to exchange for cloud
   * credentials (AWS AssumeRoleWithWebIdentity, Azure or GCP workload identity). Refused during a
   * freeze, outside the change window, for an archived tenant or (production) a spent error budget. In
   * a `credentials:governed` environment, only for a V19 deployment running now (pass deploymentId or
   * workflowRunId). Required scope: deploy:request.
   */
  getDeployCredentials(input: DeployCredentialsInput): Promise<{ ok: true; data: DeployCredentials }> {
    return this.post("/api/v1/deploy-credentials/token", input as unknown as Record<string, unknown>);
  }

  /**
   * GET /api/v1/insights/downtime-avoided — what the gates saved in a period, valued with your cost of an
   * hour of downtime and your measured (or supplied) recovery time and change failure rate. Shows the
   * arithmetic. Dates are YYYY-MM-DD. Required scope: audit:read.
   */
  getDowntimeAvoided(input: { from: string; to: string; costPerHour: number; outageHours?: number; changeFailureRate?: number }): Promise<{ ok: true; data: Record<string, unknown> & { total: number; disclaimer: string } }> {
    const q = new URLSearchParams({ from: input.from, to: input.to, costPerHour: String(input.costPerHour) });
    if (input.outageHours !== undefined) q.set("outageHours", String(input.outageHours));
    if (input.changeFailureRate !== undefined) q.set("changeFailureRate", String(input.changeFailureRate));
    return this.get(`/api/v1/insights/downtime-avoided?${q.toString()}`);
  }

  /**
   * GET /api/v1/usage — AI usage for FinOps tools. view "records": 50 calls per page (provider, model, tokens,
   * settled cost in cents), newest first; page with offset (steps of 50). view "analytics": the month's totals by
   * day and by model or provider. No prompts, people or provider costs. Scope: usage:read.
   */
  getUsage(input: { view?: "records" | "analytics"; month?: string; status?: "settled" | "pending" | "failed"; offset?: number; group?: "model" | "provider" } = {}): Promise<{ ok: true; data: UsageRecordsPage | UsageAnalytics }> {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(input)) if (v !== undefined) q.set(k, String(v));
    return this.get(`/api/v1/usage${q.size ? `?${q.toString()}` : ""}`);
  }

  /** GET /api/v1/environments/{slug}/slo — the environment's error budget and whether production deploys are blocked. Scope: slo:report. */
  getErrorBudget(environment: string): Promise<{ ok: true; data: ErrorBudget }> {
    return this.get<{ ok: true; data: ErrorBudget }>(`/api/v1/environments/${encodeURIComponent(environment)}/slo`);
  }

  /** GET /api/v1/slo — error budget health for every environment with an SLO, worst first. Scope: slo:report. */
  listErrorBudgets(): Promise<{ ok: true; data: { environments: SloEnvironmentHealth[]; truncated: number } }> {
    return this.get<{ ok: true; data: { environments: SloEnvironmentHealth[]; truncated: number } }>("/api/v1/slo");
  }

  /**
   * POST /api/v1/environments/{slug}/slo/reset — give a service ("*" for all) a fresh error budget after its
   * cause is fixed. Needs a reason (10–500 characters); once a day per service; audited. Scope: slo:manage
   * with an owner or admin key.
   */
  resetErrorBudget(environment: string, service: string, reason: string): Promise<{ ok: true; data: ErrorBudgetReset }> {
    return this.post(`/api/v1/environments/${encodeURIComponent(environment)}/slo/reset`, { service, reason });
  }

  /**
   * GET /api/v1/watch/signal — V19 Watch's release-health verdict per watched service (worst first) and `overall`, the
   * worst of them. Filter by service id, environment slug and/or repository. Scope: release_gate:read.
   */
  getWatchSignal(filter: { service?: string; environment?: string; repository?: string } = {}): Promise<{ ok: true; data: { overall: WatchSignal["verdict"]; services: WatchSignal[] } }> {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(filter)) if (v) q.set(k, v);
    return this.get(`/api/v1/watch/signal${q.size ? `?${q.toString()}` : ""}`);
  }

  /**
   * GET /api/v1/watch — V19 Watch as code sees it: services with their release verdict, checks, status pages, page
   * incidents and heartbeats (never a heartbeat address or alert destination). Scope: watch:read.
   */
  getWatch(): Promise<{ ok: true; data: Record<string, unknown> }> {
    return this.get(`/api/v1/watch`);
  }

  /**
   * POST /api/v1/watch — change V19 Watch as the key's owner (who must be allowed to apply changes). Actions:
   * save_service | delete_service | save_check | delete_check | save_heartbeat | rotate_heartbeat | delete_heartbeat | save_status_page | delete_status_page | post_incident | update_incident | mute_service | run_check. Fields are the same as cockpit Watch (see sdk/README.md). save_heartbeat and rotate_heartbeat return
   * the job's ping address once. Alert destinations, a rollback and automatic rollback mode stay in the cockpit.
   * Scope: watch:manage.
   */
  manageWatch(action: WatchAction, fields: Record<string, unknown> = {}): Promise<{ ok: true } & Record<string, unknown>> {
    return this.post(`/api/v1/watch`, { ...fields, action });
  }

  /** GET /api/v1/deployments/{id} — current status; terminal when status is "completed". Required scope: deploy:request. */
  getDeployment(id: string): Promise<{ ok: true; data: DeploymentStatus }> {
    return this.get<{ ok: true; data: DeploymentStatus }>(`/api/v1/deployments/${encodeURIComponent(id)}`);
  }

  /**
   * POST /api/v1/deployments/{id}/outputs — report values the deploy workflow produced (`{ name: value }`),
   * while it runs or up to 15 minutes after it completes. The same name again overwrites. Values that look
   * like credentials are refused. Required scope: deploy:outputs.
   */
  recordDeploymentOutputs(id: string, outputs: Record<string, string | number | boolean>): Promise<{ ok: true; data: { id: string; outputs: Record<string, string> } }> {
    return this.execute("POST", `/api/v1/deployments/${encodeURIComponent(id)}/outputs`, JSON.stringify({ outputs }));
  }

  /** GET /api/v1/deployments/{id}/outputs — this deployment's outputs and those of the deployment it promotes from. Required scope: deploy:outputs. */
  getDeploymentOutputs(id: string): Promise<{ ok: true; data: DeploymentOutputs }> {
    return this.get<{ ok: true; data: DeploymentOutputs }>(`/api/v1/deployments/${encodeURIComponent(id)}/outputs`);
  }

  /**
   * POST /api/v1/deployments/{id}/annotations — add or remove tags and append a note (incident, verification,
   * rollback reason). Notes can't be edited or deleted; text that looks like a credential is refused.
   * Required scope: deploy:annotate. Pass an `idempotencyKey` so a timed-out call sent again doesn't add the note twice.
   */
  annotateDeployment(id: string, change: DeploymentAnnotationChange, idempotencyKey?: string): Promise<{ ok: true; data: DeploymentAnnotations }> {
    return this.execute("POST", `/api/v1/deployments/${encodeURIComponent(id)}/annotations`, JSON.stringify(change), idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined);
  }

  /** GET /api/v1/deployments/{id}/annotations — a deployment's tags and notes. Required scope: deploy:annotate. */
  getDeploymentAnnotations(id: string): Promise<{ ok: true; data: DeploymentAnnotations }> {
    return this.get<{ ok: true; data: DeploymentAnnotations }>(`/api/v1/deployments/${encodeURIComponent(id)}/annotations`);
  }

  /** GET /api/v1/deployments?tag= — the newest deployments carrying a tag (at most 100). Required scope: deploy:annotate. */
  findDeploymentsByTag(tag: string, opts: { environment?: string; limit?: number } = {}): Promise<{ ok: true; data: TaggedDeployment[] }> {
    const q = new URLSearchParams({ tag });
    if (opts.environment) q.set("environment", opts.environment);
    if (opts.limit !== undefined) q.set("limit", String(opts.limit));
    return this.get<{ ok: true; data: TaggedDeployment[] }>(`/api/v1/deployments?${q.toString()}`);
  }

  /**
   * GET /api/v1/deploy-slots — where this key's owner stands on an environment now (may the slot rule
   * let a deploy through), the booked slots that haven't ended in the next 7 days, and up to three clear
   * times of `minutes`. Required scope: deploy:slots.
   */
  getDeploySlots(environment: string, opts: { minutes?: number } = {}): Promise<{ ok: true; data: DeploySlotsView }> {
    const q = new URLSearchParams({ environment });
    if (opts.minutes !== undefined) q.set("minutes", String(opts.minutes));
    return this.get<{ ok: true; data: DeploySlotsView }>(`/api/v1/deploy-slots?${q.toString()}`);
  }

  /**
   * POST /api/v1/deploy-slots — book a deploy slot as this key's owner, checked like a person's booking
   * (change window, freeze, overlap rule). Booking again with the same title while the slot is still
   * ahead or open returns it (`reused: true`). Required scope: deploy:slots.
   */
  bookDeploySlot(booking: DeploySlotBooking): Promise<{ ok: true; data: { slot: DeploySlot; verdict: "clear" | "warn"; warnings: string[]; reused: boolean } }> {
    return this.post("/api/v1/deploy-slots", booking as unknown as Record<string, unknown>);
  }

  /**
   * PATCH /api/v1/deploy-slots/{id} — change a slot this key's owner booked, in place: a new title,
   * repository, ref, note, start, end or length (`minutes`). A new time is checked like a booking; once
   * the slot has started only its end can move. Required scope: deploy:slots.
   */
  changeDeploySlot(id: string, change: DeploySlotChange): Promise<{ ok: true; data: { slot: DeploySlot; changed: string[]; verdict: "clear" | "warn" | null; warnings: string[] } }> {
    return this.execute("PATCH", `/api/v1/deploy-slots/${encodeURIComponent(id)}`, JSON.stringify(change));
  }

  /** PATCH /api/v1/deploy-slots/{id} `{ end: "now" }` — the deploy is done: end the open slot now and give the rest of the time back. Required scope: deploy:slots. */
  endDeploySlot(id: string): Promise<{ ok: true; data: { slot: DeploySlot; ended: true; freedMinutes: number } }> {
    return this.execute("PATCH", `/api/v1/deploy-slots/${encodeURIComponent(id)}`, JSON.stringify({ end: "now" }));
  }

  /** DELETE /api/v1/deploy-slots/{id} — cancel a slot this key's owner booked, before it ends. Required scope: deploy:slots. */
  cancelDeploySlot(id: string): Promise<{ ok: true; data: { id: string; cancelled: true } }> {
    return this.execute("DELETE", `/api/v1/deploy-slots/${encodeURIComponent(id)}`);
  }

  /**
   * POST /api/v1/lanes — ask for this run's turn on an environment that runs one deploy at a time, in the
   * same line as V19 and GitHub deploys. "go": deploy, then finishDeployLane. "wait": ask again with the
   * same runKey every 10 to 30 seconds to keep the place. Required scope: deploy:lanes.
   */
  claimDeployLane(req: { environment: string; runKey: string; repository: string; ref?: string; commit?: string; rollback?: boolean }): Promise<{ ok: true; data: DeployLaneTurn }> {
    return this.post("/api/v1/lanes", req as unknown as Record<string, unknown>);
  }

  /** POST /api/v1/lanes/finished — this run is done; its hold ends and the next deploy goes. Safe to call twice. Required scope: deploy:lanes. */
  finishDeployLane(req: { environment: string; runKey: string; result?: "succeeded" | "failed" | "cancelled" }): Promise<{ ok: true; data: { ended: number } }> {
    return this.post("/api/v1/lanes/finished", req as unknown as Record<string, unknown>);
  }

  /** GET /api/v1/lanes?environment= — who holds an environment now and who waits, in order. Required scope: deploy:lanes. */
  getDeployLane(environment: string): Promise<{ ok: true; data: DeployLaneView }> {
    return this.get<{ ok: true; data: DeployLaneView }>(`/api/v1/lanes?${new URLSearchParams({ environment }).toString()}`);
  }

  /**
   * POST /api/v1/v19-change-tickets — raise a V19 change ticket as this key's owner, scored and approved
   * like one raised in the apps (the owner can't approve it). The same title again while it is still open
   * returns it (`reused: true`). Required scope: change:tickets.
   */
  raiseChangeTicket(request: V19ChangeTicketRequest): Promise<{ ok: true; data: { ticket: V19ChangeTicket; reused: boolean; standardMisfit?: string[] } }> {
    return this.post("/api/v1/v19-change-tickets", request as unknown as Record<string, unknown>);
  }

  /** GET /api/v1/v19-change-tickets?key= — one ticket and its `standing` (may a deploy go out under it now). Required scope: change:tickets. */
  getChangeTicket(key: string): Promise<{ ok: true; data: { ticket: V19ChangeTicket } }> {
    return this.get(`/api/v1/v19-change-tickets?key=${encodeURIComponent(key)}`);
  }

  /** GET /api/v1/v19-change-tickets?environment= — this key owner's open tickets there. Required scope: change:tickets. */
  listChangeTickets(environment: string): Promise<{ ok: true; data: { tickets: V19ChangeTicket[] } }> {
    return this.get(`/api/v1/v19-change-tickets?environment=${encodeURIComponent(environment)}`);
  }

  /** DELETE /api/v1/v19-change-tickets?key= — withdraw this key owner's own ticket before it closes. Required scope: change:tickets. */
  withdrawChangeTicket(key: string, note?: string): Promise<{ ok: true; data: { state: "cancelled" } }> {
    const q = new URLSearchParams({ key });
    if (note) q.set("note", note);
    return this.execute("DELETE", `/api/v1/v19-change-tickets?${q.toString()}`);
  }

  /**
   * POST /api/v1/changes — submit a config, flag, policy, database, IAM, network or infrastructure
   * change for the same gates as a deployment, plus risk scoring and a staged blast radius.
   * Apply it only when `decision` is "allowed". Required scope: change:submit.
   * Pass a run-stable `idempotencyKey` (8–255 characters) so a retry returns the first answer
   * instead of filing the change twice.
   */
  submitChange(input: SubmitChangeInput, idempotencyKey?: string): Promise<SubmitChangeResponse> {
    return this.post<SubmitChangeResponse>("/api/v1/changes", input as unknown as Record<string, unknown>, idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined);
  }

  /** GET /api/v1/config-contracts — what each change target's content must look like. Scope: change:submit. */
  listConfigContracts(): Promise<{ ok: true; data: Array<ConfigContract & { createdBy: string; updatedAt: string }> }> {
    return this.get("/api/v1/config-contracts");
  }

  /**
   * PUT /api/v1/config-contracts — create or replace a target's contract (an exact target or a `prefix/*`).
   * A change to that target must then send its content and is blocked with `contract_violation` when the
   * content breaks it. Scope: change:contracts, on a key owned by an owner or admin. Audited.
   */
  setConfigContract(contract: ConfigContract): Promise<{ ok: true; data: ConfigContract }> {
    return this.execute("PUT", "/api/v1/config-contracts", JSON.stringify(contract));
  }

  /** GET /api/v1/audit/streams — audit log streams and how far each has delivered. Scope: audit:read. Tokens are never returned. */
  listAuditStreams(): Promise<{ ok: true; data: AuditStream[] }> {
    return this.get("/api/v1/audit/streams");
  }

  /**
   * PUT /api/v1/audit/streams — create or update a stream by name: Splunk HEC (`url` + HEC `token`), Datadog
   * Logs (`site` + API key `token`), Elasticsearch (`url` + API key `token`), syslog over TLS as CEF
   * (`url` tls://host:port, no token), an HTTPS endpoint (`url`, optional bearer `token`), or object storage
   * (`s3`, `azure_blob`, `gcs` with `config`; trust the returned `issuer` and `subject`, no stored key). Events arrive in
   * order within about five minutes; a failed send is retried from the same event. Scope: audit:streams, on a
   * key owned by an owner or admin. Audited.
   */
  setAuditStream(stream: AuditStreamInput): Promise<{ ok: true; data: AuditStream }> {
    return this.execute("PUT", "/api/v1/audit/streams", JSON.stringify(stream));
  }

  /** POST /api/v1/audit/streams?action=test&name= — send one labelled test event now; the delivery cursor does not move. Scope: audit:streams (owner or admin key). Audited. */
  testAuditStream(name: string): Promise<{ ok: true; data: { accepted: true; eventId: string } }> {
    return this.execute("POST", `/api/v1/audit/streams?action=test&name=${encodeURIComponent(name)}`);
  }

  /** DELETE /api/v1/audit/streams?name= — remove a stream. Scope: audit:streams (owner or admin key). Audited. */
  removeAuditStream(name: string): Promise<{ ok: true; data: { removed: string } }> {
    return this.execute("DELETE", `/api/v1/audit/streams?name=${encodeURIComponent(name)}`);
  }

  /** GET /api/v1/privileged-access — time-limited privileged access grants (who, which role, why, who approved, when it ended, break-glass reviews) and the policy. Scope: audit:read. Read-only. */
  listPrivilegedAccess(limit?: number): Promise<{ ok: true; data: { policy: PrivilegedAccessPolicy; grants: PrivilegedAccessGrant[] } }> {
    return this.get(`/api/v1/privileged-access${limit ? `?limit=${limit}` : ""}`);
  }

  /** GET /api/v1/access-reviews — access review campaigns with progress. Scope: audit:read. */
  listAccessReviews(): Promise<{ ok: true; data: { campaigns: AccessReviewCampaign[]; schedule: AccessReviewSchedule | null } }> {
    return this.get("/api/v1/access-reviews");
  }

  /** GET /api/v1/access-reviews?id= — a completed review's certification report, with its SHA-256 digest and V19's RS256 signature (verify at `<issuer>/jwks`). Scope: audit:read. */
  getAccessReviewCertification(id: string): Promise<{ ok: true; data: AccessReviewCertification }> {
    return this.get(`/api/v1/access-reviews?id=${encodeURIComponent(id)}`);
  }

  /** GET /api/v1/audit/retention — the audit retention policy, legal holds and what the next retention run would remove. Read-only. Scope: audit:read. */
  getAuditRetention(): Promise<{ ok: true; data: AuditRetention }> {
    return this.get("/api/v1/audit/retention");
  }

  /** GET /api/v1/compliance/evidence-schedules — scheduled regulator evidence packs and recent deliveries. Scope: audit:read. Read-only. */
  listEvidenceSchedules(): Promise<{ ok: true; data: { schedules: EvidenceSchedule[]; deliveries: EvidenceDelivery[]; destinations: string[] } }> {
    return this.get("/api/v1/compliance/evidence-schedules");
  }

  /** GET /api/v1/compliance/evidence-schedules?deliveryId= — one delivered pack with V19's RS256 signature over its digest (audience `v19:evidence-delivery`, verify at `<issuer>/jwks`). Scope: audit:read. */
  getEvidenceDelivery(deliveryId: string): Promise<{ ok: true; data: EvidenceDeliveryPack }> {
    return this.get(`/api/v1/compliance/evidence-schedules?deliveryId=${encodeURIComponent(deliveryId)}`);
  }

  /** GET /api/v1/certificates — tracked TLS certificates, soonest expiry first, optionally for one environment. Scope: cert:read. */
  listCertificates(environment?: string): Promise<{ ok: true; data: Certificate[] }> {
    return this.get(`/api/v1/certificates${environment ? `?environment=${encodeURIComponent(environment)}` : ""}`);
  }

  /**
   * PUT /api/v1/certificates — add or refresh a certificate by name: a public PEM chain (`pem`, leaf first;
   * private keys are refused) or an endpoint (`host`, optional `port`) that V19 then checks daily. Expiry is
   * announced with `certificate.expiring` and `certificate.expired`, and `cert-gate:on` environments refuse
   * deploys a week before. Scope: cert:manage, on a key owned by an owner or admin. Audited.
   */
  setCertificate(certificate: CertificateInput): Promise<{ ok: true; data: Certificate }> {
    return this.execute("PUT", "/api/v1/certificates", JSON.stringify(certificate));
  }

  /** DELETE /api/v1/certificates?name= — archive a certificate. Scope: cert:manage (owner or admin key). Audited. */
  archiveCertificate(name: string): Promise<{ ok: true; data: { archived: string } }> {
    return this.execute("DELETE", `/api/v1/certificates?name=${encodeURIComponent(name)}`);
  }

  /**
   * POST /api/v1/runbooks/runs — ask to run an executable runbook from an alert, ITSM or a script, as the
   * key's owner. Every runbook gate applies, and the run always waits for at least one approval from
   * someone other than the key's owner. `source` (for example "pagerduty:INC-42") is audited.
   * Scope: runbook:request. Pass the alert's id as `idempotencyKey` (8–255 characters) so a retried
   * webhook returns the first answer instead of asking for a second run.
   */
  requestRunbookRun(request: RunbookRunRequest, idempotencyKey?: string): Promise<{ ok: true; data: { id: string; status: string; requiredApprovals: number } }> {
    return this.execute("POST", "/api/v1/runbooks/runs", JSON.stringify(request), idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined);
  }

  /** GET /api/v1/runbooks/runs — the latest 50 runbook runs and their state. Scope: runbook:request. */
  listRunbookRuns(): Promise<{ ok: true; data: RunbookRun[] }> {
    return this.get("/api/v1/runbooks/runs");
  }

  /** GET /api/v1/badges — active deployment status badges with their URLs. Scope: badge:manage. */
  listBadges(): Promise<{ ok: true; data: DeploymentBadge[] }> {
    return this.get("/api/v1/badges");
  }

  /**
   * PUT /api/v1/badges — publish a public status badge for one repository and environment (or relabel it;
   * `rotate: true` issues a new URL and stops the old one). Returns its URL and README markdown. The badge
   * shows only the label, version and result. Scope: badge:manage (owner or admin key). Audited.
   */
  setBadge(badge: { repository: string; environment: string; label?: string; rotate?: boolean }): Promise<{ ok: true; data: DeploymentBadge }> {
    return this.execute("PUT", "/api/v1/badges", JSON.stringify(badge));
  }

  /** DELETE /api/v1/badges?repository=&environment= — revoke a badge; its URL stops working. Scope: badge:manage (owner or admin key). Audited. */
  revokeBadge(repository: string, environment: string): Promise<{ ok: true; data: { revoked: string } }> {
    return this.execute("DELETE", `/api/v1/badges?repository=${encodeURIComponent(repository)}&environment=${encodeURIComponent(environment)}`);
  }

  /** DELETE /api/v1/config-contracts?target= — remove a contract. Scope: change:contracts (owner or admin key). Audited. */
  removeConfigContract(target: string): Promise<{ ok: true; data: { removed: string } }> {
    return this.execute("DELETE", `/api/v1/config-contracts?target=${encodeURIComponent(target)}`);
  }

  /**
   * POST /api/v1/changes/{id}/outcome — report a change applied, failed or rolled back. "applied"
   * re-checks every gate; health signals that regressed halt the change. Required scope: change:submit.
   */
  recordChangeOutcome(id: string, outcome: "applied" | "failed" | "rolled_back", signals?: ChangeHealthSignals): Promise<ChangeOutcomeResponse> {
    return this.post<ChangeOutcomeResponse>(`/api/v1/changes/${encodeURIComponent(id)}/outcome`, { outcome, ...(signals ? { signals } : {}) } as Record<string, unknown>);
  }

  /**
   * POST /api/v1/changes/observed — deliver cloud or cluster audit-log records; V19 flags production
   * changes no deployment or governed change explains. Required scope: change:observe.
   */
  reportObservedChanges(input: ObservedChangesInput): Promise<ObservedChangesResponse> {
    return this.post<ObservedChangesResponse>("/api/v1/changes/observed", input as unknown as Record<string, unknown>);
  }

  /**
   * POST /api/v1/checks/results — report one deployment check run from your CI as evidence.
   * Required scope: checks:report. Idempotent on `idempotencyKey`.
   */
  reportCheckResult(input: CheckResultInput): Promise<CheckResultResponse> {
    return this.post<CheckResultResponse>("/api/v1/checks/results", input as unknown as Record<string, unknown>);
  }

  pipelineRun(runId: string): Promise<PipelineRunResponse> {
    return this.get<PipelineRunResponse>(`/api/v1/pipelines/runs/${encodeURIComponent(runId)}`);
  }

  /**
   * GET /api/v1/connectors/health — Phase 407. Per-connector health
   * telemetry: status (closed-union), reason, success ratio, age.
   * Required scope: pipeline:read.
   */
  connectorsHealth(): Promise<ConnectorHealthResponse> {
    return this.get<ConnectorHealthResponse>("/api/v1/connectors/health");
  }

  /**
   * Vote on a pipeline run currently paused at an awaiting_approval
   * stage. Pipeline gates default to requiredApprovers=2 — a single
   * call records ONE vote; a second distinct approver still has to
   * vote before the gate tips and the run advances.
   *
   * Required scope: pipeline:trigger.
   */
  decideApproval(runId: string, input: DecideApprovalInput): Promise<DecideApprovalResponse> {
    return this.post<DecideApprovalResponse>(
      `/api/v1/pipelines/runs/${encodeURIComponent(runId)}/decide`,
      {
        decision: input.decision,
        ...(input.reason ? { reason: input.reason } : {}),
        ...(input.approverUserId ? { approverUserId: input.approverUserId } : {}),
      },
    );
  }

  startCodingRun(input: StartCodingRunInput): Promise<StartRunResponse> {
    return this.post<StartRunResponse>(
      "/api/v1/pipelines/runs",
      {
        pipelineId: "ai_coding",
        instruction: input.instruction,
        repoRef: input.repoRef,
        ...(input.branchHint ? { branchHint: input.branchHint } : {}),
        ...(input.metadata ? { metadata: input.metadata } : {}),
      },
      input.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : undefined,
    );
  }

  // ------------------------------------------- Agent governance gateway (A10)

  /** POST /api/v1/governance/check — may an agent do this? Stores nothing. Scope: governance:read. */
  checkAgentAction(input: AgentActionInput): Promise<AgentPolicyResponse> {
    return this.post<AgentPolicyResponse>("/api/v1/governance/check", { ...input });
  }

  /** POST /api/v1/governance/requests — request approval for one exact action. Scope: governance:request. */
  requestAgentApproval(input: AgentActionInput): Promise<AgentRequestResponse> {
    return this.post<AgentRequestResponse>("/api/v1/governance/requests", { ...input });
  }

  /** GET /api/v1/governance/requests/{id} — proceed only when request.mayProceed is true. Scope: governance:read. */
  getAgentApproval(id: string): Promise<AgentRequestResponse> {
    return this.get<AgentRequestResponse>(`/api/v1/governance/requests/${encodeURIComponent(id)}`);
  }

  /** POST /api/v1/governance/requests/{id}/outcome — report what happened. Scope: governance:request. */
  recordAgentOutcome(id: string, outcome: "succeeded" | "failed" | "abandoned", detail?: string): Promise<AgentRequestResponse> {
    return this.post<AgentRequestResponse>(`/api/v1/governance/requests/${encodeURIComponent(id)}/outcome`, { outcome, ...(detail ? { detail } : {}) });
  }

  /**
   * POST /api/v1/governance/emergency-changes — report a release your gate let through under the workspace's
   * outage fallback rule while V19 could not be reached (the record `scripts/v19-gate/gate.sh` writes). V19
   * checks the signed rule and records an emergency change for an owner or admin to review. Scope: governance:request.
   */
  reportEmergencyChange(report: { rule: string; repository: string; environment: "development" | "staging" | "production"; job: string; commit: string; ref?: string; actor?: string; runUrl: string; requestId?: string | null; unreachableSince: string; allowedAt: string; lastError?: string; outcome?: "succeeded" | "failed" | "abandoned" | null; detail?: string | null }): Promise<{ ok: true; id: string; duplicate: boolean; flags: string[] }> {
    return this.post<{ ok: true; id: string; duplicate: boolean; flags: string[] }>("/api/v1/governance/emergency-changes", report);
  }

  /**
   * POST /api/v1/governance/requests/{id}/credentials — after a person approves a deploy, infra_change,
   * data_migration or run_command in a named environment, get ONE short-lived OpenID Connect token
   * (subject `org:<workspace>:env:<slug>:agent`) to exchange with your cloud. Scope: governance:request.
   */
  getAgentCredentials(id: string, audience?: string): Promise<AgentCredentialsResponse> {
    return this.post<AgentCredentialsResponse>(`/api/v1/governance/requests/${encodeURIComponent(id)}/credentials`, audience ? { audience } : {});
  }

  // ---------------------------------------------------------------- V19 Hosting

  /**
   * POST /api/v1/hosting/apps/{app}/deployments — deploy a folder (a gzip'd tar without a top folder, at most
   * 50 MB) to the app's preview server at its own HTTPS address. Production still goes through Git and the deploy
   * gates. Scope: deploy:request. Pass an `idempotencyKey` (8–200 characters, e.g. the CI run id) so a retried
   * upload of the same folder returns the first deployment instead of building it twice.
   */
  deployHostingFolder(app: string, archive: Uint8Array, message?: string, idempotencyKey?: string): Promise<{ ok: true; data: HostingFolderDeployment }> {
    return this.execute("POST", `/api/v1/hosting/apps/${encodeURIComponent(app)}/deployments`, archive, { "Content-Type": "application/gzip", ...(message ? { "X-V19-Message": message.slice(0, 120) } : {}), ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}) });
  }

  /** GET /api/v1/hosting/deployments/{id} — status, address and log lines after `after` of one folder deployment. Scope: deploy:request. */
  getHostingDeployment(id: string, after?: string): Promise<{ ok: true; data: { deployment: HostingFolderDeployment; logs: Array<{ id: string; stream: string; text: string; at: string }> } }> {
    return this.get(`/api/v1/hosting/deployments/${encodeURIComponent(id)}${after ? `?after=${encodeURIComponent(after)}` : ""}`);
  }

  /**
   * GET /api/v1/hosting/apps/{app}/canary — each environment's gradual-rollout setting and the release rolling
   * out there now (share of traffic, step, and its requests, server errors and p95 against the live version).
   * Scope: deploy:request.
   */
  getHostingCanary(app: string): Promise<{ ok: true; data: HostingCanaryStatus }> {
    return this.get(`/api/v1/hosting/apps/${encodeURIComponent(app)}/canary`);
  }

  /**
   * POST /api/v1/hosting/apps/{app}/canary — act on an environment's running gradual rollout: "advance" to the
   * next step, "promote" to all traffic, or "rollback" to the live version. Audited. Scope: deploy:request (explicit).
   */
  actOnHostingCanary(app: string, environment: string, action: "advance" | "promote" | "rollback"): Promise<{ ok: true; data: { rolloutId: string; state: "running" | "promoted" | "rolled_back"; percent: number } }> {
    return this.post(`/api/v1/hosting/apps/${encodeURIComponent(app)}/canary`, { environment, action });
  }

  /** GET /api/v1/hosting/apps — every hosted app with its environments, their address and the release live in each. Scope: hosting:read. */
  listHostingApps(): Promise<{ ok: true; data: { apps: HostingAppSummary[] } }> {
    return this.get("/api/v1/hosting/apps");
  }

  /**
   * GET /api/v1/hosting/apps/{app}/releases — releases newest first: where each stands, its commit and title, who
   * started it and its health next to the release before. environment is a slug or id; limit 1–50 (20). Scope: hosting:read.
   */
  listHostingReleases(app: string, opts: { environment?: string; limit?: number } = {}): Promise<{ ok: true; data: { app: { id: string; name: string; slug: string }; releases: HostingRelease[] } }> {
    const q = new URLSearchParams();
    if (opts.environment) q.set("environment", opts.environment);
    if (opts.limit) q.set("limit", String(opts.limit));
    const qs = q.toString();
    return this.get(`/api/v1/hosting/apps/${encodeURIComponent(app)}/releases${qs ? `?${qs}` : ""}`);
  }

  /** GET /api/v1/hosting/apps/{app}/releases/{id} — one release: state, address, health, what changed (from GitHub) and why it failed. Scope: hosting:read. */
  getHostingRelease(app: string, releaseId: string): Promise<{ ok: true; data: { app: { id: string; name: string; slug: string }; release: HostingReleaseDetail } }> {
    return this.get(`/api/v1/hosting/apps/${encodeURIComponent(app)}/releases/${encodeURIComponent(releaseId)}`);
  }

  /**
   * GET /api/v1/hosting/apps/{app}/logs — runtime output (kind "runtime") or logged requests (kind "requests"), oldest
   * first. Pass the previous answer's `cursor` as `after` to get only lines stored since (follow). Scope: hosting:read.
   */
  readHostingLogs(app: string, opts: { kind?: "runtime" | "requests"; environment?: string; level?: "error" | "warn"; status?: "5xx" | "4xx" | "slow"; find?: string; after?: string; lines?: number } = {}): Promise<{ ok: true; data: HostingLogPage }> {
    const q = new URLSearchParams({ kind: opts.kind ?? "runtime" });
    for (const key of ["environment", "level", "status", "find", "after"] as const) { const v = opts[key]; if (v) q.set(key, v); }
    if (opts.lines) q.set("lines", String(opts.lines));
    return this.get(`/api/v1/hosting/apps/${encodeURIComponent(app)}/logs?${q}`);
  }

  /**
   * GET /api/v1/hosting/apps/{app}/env — what each environment of the app starts with, variable by variable: plain
   * values and where they come from; V19 secrets by name only (`secret: true`, value null). Scope: hosting:read.
   */
  listHostingEnv(app: string): Promise<{ ok: true; data: HostingEnvVariables }> {
    return this.get(`/api/v1/hosting/apps/${encodeURIComponent(app)}/env`);
  }

  /**
   * GET /api/v1/hosting/apps/{app}/domains — where each environment's custom domains stand: the step, the exact DNS
   * records to add, change or remove (with what the domain answers today), the www/bare partner worth adding and
   * HTTPS as the server last reported it. Read-only; adding a domain stays in the cockpit. Scope: hosting:read.
   */
  listHostingDomains(app: string): Promise<{ ok: true; data: HostingDomains }> {
    return this.get(`/api/v1/hosting/apps/${encodeURIComponent(app)}/domains`);
  }

  /**
   * POST /api/v1/hosting/apps/{app}/env — add or change one app variable in one environment (slug, name or id) or
   * "*" for every environment. A credential-looking name or value is refused (`looks_like_secret`) unless `plain`
   * is true; credentials belong in V19 Secrets. Applies from the next deploy; the value is never echoed back.
   * Scope: hosting:variables, on a key owned by a workspace owner or admin.
   */
  setHostingVariable(app: string, input: { key: string; value: string; environment: string; plain?: boolean }): Promise<{ ok: true; data: HostingVariableChange }> {
    return this.post(`/api/v1/hosting/apps/${encodeURIComponent(app)}/env`, { key: input.key, value: input.value, environment: input.environment, plain: input.plain === true });
  }

  /**
   * POST /api/v1/hosting/apps/{app}/releases — promote: run the release live in `from` (default: the nearest
   * environment below `to` that has one) in `to`, the same commit. A governed deploy acting as the key's owner: every
   * gate applies and there is no emergency bypass. A 409 `deploy_approval_required` means people were asked to
   * approve; call again with the same idempotencyKey once they have. Scope: deploy:request (explicit).
   */
  promoteHostingRelease(app: string, input: { to: string; from?: string; changeTicket?: string }, idempotencyKey: string): Promise<{ ok: true; data: HostingReleaseStart }> {
    return this.post(`/api/v1/hosting/apps/${encodeURIComponent(app)}/releases`, { to: input.to, ...(input.from ? { from: input.from } : {}), ...(input.changeTicket ? { changeTicket: input.changeTicket } : {}) }, { "Idempotency-Key": idempotencyKey });
  }

  /** POST /api/v1/hosting/apps/{app}/releases — redeploy the branch live in `environment` (or `ref`), e.g. so changed variables apply. Same rules as promoteHostingRelease. Scope: deploy:request (explicit). */
  redeployHostingApp(app: string, input: { environment: string; ref?: string; changeTicket?: string }, idempotencyKey: string): Promise<{ ok: true; data: HostingReleaseStart }> {
    return this.post(`/api/v1/hosting/apps/${encodeURIComponent(app)}/releases`, { environment: input.environment, ...(input.ref ? { ref: input.ref } : {}), ...(input.changeTicket ? { changeTicket: input.changeTicket } : {}) }, { "Idempotency-Key": idempotencyKey });
  }

  /**
   * POST /api/v1/hosting/apps/{app}/releases/{id}/cancel — cancel a release still in progress (queued, building,
   * downloading its image or starting). The version serving now keeps serving; a build already running finishes first
   * and nothing it built starts. Never starts, approves or rolls back anything. Scope: deploy:request (explicit).
   */
  cancelHostingRelease(app: string, releaseId: string, note?: string): Promise<{ ok: true; data: HostingReleaseCancel }> {
    return this.post(`/api/v1/hosting/apps/${encodeURIComponent(app)}/releases/${encodeURIComponent(releaseId)}/cancel`, note ? { note } : {});
  }

  /** DELETE /api/v1/hosting/apps/{app}/env — remove one app variable from one environment or "*". Scope: hosting:variables. */
  removeHostingVariable(app: string, key: string, environment: string): Promise<{ ok: true; data: HostingVariableChange }> {
    return this.execute("DELETE", `/api/v1/hosting/apps/${encodeURIComponent(app)}/env?key=${encodeURIComponent(key)}&environment=${encodeURIComponent(environment)}`);
  }

  /**
   * POST /api/v1/hosting/apps/{app}/env — add or change one app variable only previews get: every preview (no
   * branch) or only pull-request previews from `branch`. Plain values; a credential-looking one is refused unless
   * plain is true. Applies from the next preview build. Scope: hosting:variables, key of an owner or admin.
   */
  setHostingPreviewVariable(app: string, input: { key: string; value: string; branch?: string; plain?: boolean }): Promise<{ ok: true; data: HostingVariableChange }> {
    return this.post(`/api/v1/hosting/apps/${encodeURIComponent(app)}/env`, { key: input.key, value: input.value, preview: true, ...(input.branch ? { branch: input.branch } : {}), plain: input.plain === true });
  }

  /** DELETE /api/v1/hosting/apps/{app}/env — remove one preview variable (no branch: the one for every preview). Scope: hosting:variables. */
  removeHostingPreviewVariable(app: string, key: string, branch?: string): Promise<{ ok: true; data: HostingVariableChange }> {
    return this.execute("DELETE", `/api/v1/hosting/apps/${encodeURIComponent(app)}/env?key=${encodeURIComponent(key)}&preview=1${branch ? `&branch=${encodeURIComponent(branch)}` : ""}`);
  }

  /**
   * GET /api/v1/hosting/shared-variables — the workspace's shared variables: one plain value linked to many apps,
   * where it applies, the apps (slugs) that get it and the apps whose own variable of the same name wins. Scope: hosting:read.
   */
  listHostingSharedVariables(): Promise<{ ok: true; data: { variables: HostingSharedVariable[] } }> {
    return this.get("/api/v1/hosting/shared-variables");
  }

  /**
   * POST /api/v1/hosting/shared-variables — add or replace one shared variable linked to these apps (slugs).
   * environment: an environment slug, "*" (default) or "preview". Scope: hosting:variables, key of an owner or admin.
   * A credential-looking value is refused (`looks_like_secret`) unless plain is true. The value is never echoed back.
   */
  setHostingSharedVariable(key: string, value: string, apps: string[], environment = "*", plain = false): Promise<{ ok: true; data: HostingSharedVariableChange }> {
    return this.post("/api/v1/hosting/shared-variables", { key, value, apps, environment, ...(plain ? { plain: true } : {}) });
  }

  /** DELETE /api/v1/hosting/shared-variables — remove one shared variable. Scope: hosting:variables. */
  removeHostingSharedVariable(key: string, environment = "*"): Promise<{ ok: true; data: { key: string; message: string } }> {
    return this.execute("DELETE", `/api/v1/hosting/shared-variables?key=${encodeURIComponent(key)}&environment=${encodeURIComponent(environment)}`);
  }

  /**
   * GET /api/v1/flags — every V19 flag with what each environment serves and any change in flight.
   * To read flag values in an app, use OpenFeature with V19FlagsProvider (below) or any OFREP provider. Scope: flags:read.
   */
  listFlags(): Promise<{ ok: true; data: { flags: V19FlagSummary[] } }> {
    return this.get("/api/v1/flags");
  }

  /**
   * POST /api/v1/flags/flips — ask to change what a V19 flag serves in one environment, as the key's owner. Each
   * step (e.g. steps [10, 50, 100]) passes the environment's freezes, change window, approvals and staged
   * rollout; one approval covers every step. Turning off returns the flag to its earlier off state. Scope: flags:flip.
   * Pass `idempotencyKey` (8–255 characters) so a retried request returns the first answer instead of asking twice.
   */
  requestFlagChange(input: { flagKey: string; environment: string; enabled: boolean; onVariant?: string; offVariant?: string; steps?: number[]; stepMinutes?: number; autoRevert?: boolean; scheduledFor?: string; reason: string }, idempotencyKey?: string): Promise<{ ok: true; data: V19FlagChange }> {
    return this.execute("POST", "/api/v1/flags/flips", JSON.stringify(input), idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined);
  }

  /**
   * POST /api/v1/flags/signals — report release health for an environment. "unhealthy" returns every V19 flag
   * change there that is rolling out (or finished within the hour) with automatic revert on to what it served
   * before. Scope: flags:flip.
   */
  reportFlagHealth(input: { environment: string; verdict: "healthy" | "degraded" | "unhealthy"; reasons?: string[]; flagKeys?: string[] }): Promise<{ ok: true; data: { reverted: string[] } }> {
    return this.post("/api/v1/flags/signals", input as unknown as Record<string, unknown>);
  }

  // ---------------------------------------------------------------- HTTP

  private async get<T>(path: string): Promise<T> {
    return this.execute<T>("GET", path);
  }

  private async post<T>(
    path: string,
    body: Record<string, unknown>,
    extraHeaders?: Record<string, string>,
  ): Promise<T> {
    return this.execute<T>("POST", path, JSON.stringify(body), extraHeaders);
  }

  private async execute<T>(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    body?: string | Uint8Array,
    extraHeaders?: Record<string, string>,
  ): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(url, {
        method,
        headers: {
          "Authorization": `Bearer ${this.apiKey}`,
          "User-Agent": "VisionXIXLabs-TS/1.0",
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...(extraHeaders ?? {}),
        },
        body: body as BodyInit | undefined,
        signal: controller.signal,
      });
      const text = await res.text();
      if (!res.ok) {
        let code = "http_error";
        let message = `HTTP ${res.status}`;
        try {
          const parsed = JSON.parse(text) as { error?: string; message?: string };
          if (typeof parsed.error === "string") code = parsed.error;
          if (typeof parsed.message === "string") message = parsed.message;
        } catch { /* leave defaults */ }
        const retryAfterRaw = res.headers.get("retry-after");
        const retryAfterSeconds = retryAfterRaw ? parseInt(retryAfterRaw, 10) : null;
        throw new VXLApiError({
          status: res.status,
          code,
          message,
          retryAfterSeconds: Number.isFinite(retryAfterSeconds!) ? retryAfterSeconds : null,
        });
      }
      return JSON.parse(text) as T;
    } finally {
      clearTimeout(timer);
    }
  }
}

/** One folder deployment made with deployHostingFolder (`vxl host deploy`). */
export interface HostingFolderDeployment {
  id: string; appId: string; appSlug: string; slot: string;
  /** pending | building | pulling | starting | healthy | failed | removed */
  status: string; reason: string | null;
  /** Its own HTTPS address, or null while the server has no public IP. */
  url: string | null;
  sha256: string; label: string; createdAt: string; finishedAt: string | null; removedAt: string | null;
}

/** Requests, server errors and p95 of one version during a gradual rollout. */
export interface HostingCanaryVersion { requests: number; errors: number; errorRate: number | null; p95Ms: number | null }

/** getHostingCanary: every environment of an app with its gradual-rollout setting and running release, if any. */
export interface HostingCanaryStatus {
  app: { id: string; name: string; slug: string };
  environments: Array<{
    environment: { id: string; name: string; slug: string };
    /** steps: [] means all traffic at once; stepMinutes null means someone moves each step on. */
    gradualRollout: { steps: number[]; stepMinutes: number | null; autoRollback: boolean };
    canary: null | {
      rolloutId: string; commitSha: string; percent: number; step: number; steps: number[]; stepEndsAt: string | null; checkedAt: string;
      summary: { canary: HostingCanaryVersion; stable: HostingCanaryVersion; minutes: number; servedShare: number | null };
    };
  }>;
}

/** listHostingApps: one hosted app with its environments and what is live in each. */
export interface HostingAppSummary {
  id: string; slug: string; name: string; repository: string;
  environments: Array<{ id: string; slug: string; name: string; url: string | null; domains: string[]; live: { releaseId: string; commitSha: string; since: string | null } | null }>;
}

/** Where a release stands: serving its environment, part-way through a gradual rollout, still being built, or not serving. */
export type HostingReleaseState = "live" | "rolling_out" | "building" | "failed" | "replaced" | "removed" | "cancelled";

/** listHostingReleases: one release. startedBy is a name, never an email address. */
export interface HostingRelease {
  id: string;
  environment: { id: string; slug: string; name: string } | null;
  state: HostingReleaseState;
  status: string;
  commitSha: string;
  commitTitle: string | null;
  branch: string | null;
  startedBy: string | null;
  rollback: boolean;
  canaryPercent: number | null;
  createdAt: string;
  finishedAt: string | null;
  reason: string | null;
  health: { verdict: string; pill: string | null; sentence: string } | null;
}

/** getHostingRelease: one release in full. changes.verdict "not_known" means GitHub couldn't be asked, never "nothing changed". */
export interface HostingReleaseDetail extends Omit<HostingRelease, "health"> {
  url: string | null;
  health: null | { verdict: string; pill: string | null; sentence: string; errorRate: number | null; previousErrorRate: number | null; serverErrorShare: number | null; previousServerErrorShare: number | null; newIssues: number; previous: { id: string; commitSha: string } | null };
  changes: null | {
    verdict: "same" | "forward" | "back" | "diverged" | "first" | "other_repo" | "not_known"; sentence: string;
    against: { id: string; commitSha: string; createdAt: string } | null;
    added: Array<{ sha: string; title: string; author: string | null }>; addedCount: number;
    removed: Array<{ sha: string; title: string; author: string | null }>; removedCount: number;
    files: { count: number; capped: boolean; additions: number; deletions: number; top: Array<{ name: string; status: string; additions: number; deletions: number }> } | null;
    compareUrl: string | null;
  };
  failure: { title: string; detail: string; evidence: string | null } | null;
}

/** readHostingLogs: lines oldest first; cursor goes in the next call's `after`; more means there were more than `lines`. */
export interface HostingLogPage {
  app: { id: string; name: string; slug: string };
  kind: "runtime" | "requests";
  lines: Array<
    | { id: string; at: string; environment: string; level: "info" | "warn" | "error" | "dropped"; text: string; copy: number }
    | { id: string; at: string; environment: string; method: string; path: string; status: number; ms: number; bytes: number; kind: string }
  >;
  cursor: string | null;
  more: boolean;
}

/** listHostingEnv: environments dev first; each variable's value per environment id (null = not set there). */
export interface HostingEnvVariables {
  app: { id: string; name: string; slug: string };
  environments: Array<{ id: string; name: string; slug: string; tier: string }>;
  variables: Array<{
    key: string;
    /** Environment ids that lack it while another environment has it. */
    missingIn: string[];
    values: Record<string, { source: "environment" | "shared" | "app_all" | "app_env" | "secret"; secret: boolean; value: string | null } | null>;
  }>;
  /** App variables only previews get, on top of the first environment's plain values; per branch for pull-request previews. */
  previews: { all: Record<string, string>; branches: Array<{ branch: string; variables: Record<string, string> }> };
}

/** listHostingDomains: environments production first; each custom domain's step and the DNS records it needs. */
export interface HostingDomains {
  app: { id: string; name: string; slug: string };
  environments: Array<{
    id: string; name: string; slug: string;
    /** The server's public address the A records point at; null until the server reports it. */
    serverAddress: string | null;
    defaultAddress: string | null;
    domains: Array<{
      domain: string; kind: "custom";
      /** Set when the app sends every visit to this domain on to another of its domains (www → apex). */
      redirectsTo: string | null;
      step: "waiting_server" | "dns_unknown" | "add_record" | "fix_record" | "remove_ipv6" | "waiting_https" | "https_failed" | "ready";
      headline: string; detail: string | null; zone: string; partner: string | null;
      records: Array<{ type: "A" | "AAAA"; name: string; value: string; action: "add" | "change" | "remove"; now: string[] }>;
      https: { ok: boolean; validTo: string | null; error: string | null } | null;
    }>;
  }>;
  count: { total: number; ready: number; needsYou: number };
  sentence: string;
}

/** setHostingVariable / removeHostingVariable: what happened, in one sentence; never the value. */
/** One shared variable: a plain value kept once for the workspace and linked to many apps. */
export interface HostingSharedVariable {
  key: string;
  value: string;
  /** "*" (every environment), an environment id, or "preview". */
  environment: string;
  environmentName: string;
  /** App slugs that get it. */
  apps: string[];
  /** App slugs whose own variable of the same name wins. */
  overriddenIn: string[];
  updatedAt: string;
}
export interface HostingSharedVariableChange { key: string; environment: string; environmentName: string; apps: string[]; overriddenIn: string[]; created: boolean; message: string }

export interface HostingVariableChange {
  app: { id: string; name: string; slug: string };
  key: string;
  /** null when it was set for every environment. */
  environment: { id: string; name: string; slug: string } | null;
  /** Set when it applies to previews: branch null = every preview. */
  preview: { branch: string | null } | null;
  change: "added" | "updated" | "unchanged" | "removed";
  message: string;
}

/** cancelHostingRelease: the release is cancelled; `effect` says what happens on the server. */
export interface HostingReleaseCancel {
  releaseId: string;
  state: "cancelled";
  effect: string;
}

/** promoteHostingRelease / redeployHostingApp: the governed deploy that started. Follow `releaseId` with getHostingRelease. */
export interface HostingReleaseStart {
  kind: "promote" | "redeploy";
  environment: string;
  ref: string;
  commitSha: string | null;
  executionId: string | null;
  releaseId: string | null;
  fromEnvironment: string | null;
  message: string;
}

// ------------------------ webhook signature verification ------------------------

export interface VerifyWebhookInput {
  /** Raw request body as the integrator received it. */
  rawBody: string;
  /** Value of the `X-VXL-Signature` header. */
  signatureHex: string;
  /** Value of the `X-VXL-Timestamp` header, parsed to a number. */
  timestampSec: number;
  /** Secret that was minted when you registered this endpoint. */
  secret: string;
  /** Replay-protection window. Default ±5 minutes. */
  toleranceSec?: number;
  /** Server time for the comparison. Default Date.now(). */
  now?: Date;
}

/**
 * Verify the HMAC-SHA256 signature on an inbound webhook delivery.
 *
 * Returns true only when both the signature matches AND the timestamp
 * is within the tolerance window. Constant-time comparison.
 *
 * Uses the Web Crypto API (available in Node 18+, browsers, Deno, Bun,
 * Cloudflare Workers, Vercel Edge). For older Node versions, replace
 * with the `node:crypto` `createHmac` API.
 */
export async function verifyWebhookSignature(input: VerifyWebhookInput): Promise<boolean> {
  const now = input.now ?? new Date();
  const nowSec = Math.floor(now.getTime() / 1000);
  const tolerance = input.toleranceSec ?? 300;
  if (Math.abs(nowSec - input.timestampSec) > tolerance) return false;

  const payload = `${input.timestampSec}.${input.rawBody}`;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(input.secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBytes = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  const sigHex = Array.from(new Uint8Array(sigBytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  return constantTimeEqual(sigHex, input.signatureHex.toLowerCase());
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}


// ------------------------------------------- Agent governance gateway types

export type AgentActionKind = "read" | "code_change" | "open_pull_request" | "merge" | "dependency_change" | "infra_change" | "deploy" | "data_migration" | "secret_access" | "delete_resource" | "run_command" | "flag_change";
export interface AgentActionInput { actionKind: AgentActionKind; environment?: "development" | "staging" | "production" | "unknown"; target: string; summary: string; agentName?: string; changedFiles?: string[]; /** Change passport: model the agent runs as (never changes the approval). */ model?: string; /** Change passport: up to 20 tool names used. */ tools?: string[] }
export interface AgentPolicy { decision: "allow" | "require_approval" | "deny"; riskLevel: "low" | "medium" | "high"; reasons: string[] }
export interface AgentPolicyResponse { ok: boolean; policy?: AgentPolicy; error?: string }
export type AgentCredentialsResponse =
  | { ok: true; data: { token: string; expiresAt: string; subject: string; audience: string; issuer: string; environment: string } }
  | { ok: false; error: string };
export interface AgentRequest { id: string; status: string; mayProceed: boolean; reason: string; policyDecision: string; riskLevel: string; actionDigest: string; expiresAt: string; outcome: string | null }
export interface AgentRequestResponse { ok: boolean; request?: AgentRequest; error?: string }

/** What a V19 flag serves in one environment. */
export interface V19FlagServedState { enabled: boolean; onVariant: string; offVariant: string; rolloutPercent: number }

/** One flag change (listFlags openFlip, requestFlagChange). */
export interface V19FlagChange {
  id: string; environment: string; enabled: boolean; onVariant: string; offVariant: string; plan: string; steps: number[]; stepMinutes: number; autoRevert: boolean; reason: string;
  /** scheduled | awaiting_approval | rolling_out | applied | blocked | reverted | canceled */
  status: string; currentStep: number; currentPercent: number | null; scheduledFor: string | null; nextStepAt: string | null;
  holdReason: string | null; blockedReason: string | null; blockedDetail: string | null; revertedReason: string | null; changeId: string | null; approvalRequestId: string | null; createdAt: string; completedAt: string | null;
}

/** listFlags: one flag and what each environment serves. */
export interface V19FlagSummary {
  id: string; key: string; name: string; description: string; type: "boolean" | "string" | "number"; variants: Record<string, boolean | string | number>;
  defaultOnVariant: string; defaultOffVariant: string; createdAt: string;
  environments: Array<{ environmentId: string; environment: string; slug: string; tier: string; state: V19FlagServedState; summary: string; version: number; openFlip: V19FlagChange | null }>;
}

// ---------------------------------------------------------------- OpenFeature

type V19EvalContext = Record<string, unknown> & { targetingKey?: string };
interface V19Resolution<T> { value: T; variant?: string; reason?: string; errorCode?: string; errorMessage?: string; flagMetadata?: Record<string, string | number | boolean> }

/**
 * An OpenFeature server provider for V19 Flags. No dependencies: it matches the OpenFeature Provider interface,
 * so pass it to OpenFeature.setProviderAndWait(new V19FlagsProvider({ apiKey, environment })). It evaluates each
 * flag through V19's OFREP endpoint (POST /ofrep/v1/evaluate/flags/{key}) with a key holding flags:read. Any
 * error returns your code default with the OpenFeature error code, so a V19 outage never breaks your app.
 * Other languages: use the OpenFeature OFREP provider with base URL https://visionxixlabs.com and headers
 * Authorization: Bearer <key> and X-V19-Environment: <environment>.
 */
export class V19FlagsProvider {
  readonly metadata = { name: "V19 Flags" } as const;
  readonly runsOn = "server" as const;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  constructor(private readonly options: { apiKey: string; environment: string; baseUrl?: string; timeoutMs?: number; fetch?: typeof fetch }) {
    this.baseUrl = (options.baseUrl ?? "https://visionxixlabs.com").replace(/\/+$/, "");
    this.fetchImpl = options.fetch ?? fetch;
  }

  resolveBooleanEvaluation(flagKey: string, defaultValue: boolean, context: V19EvalContext): Promise<V19Resolution<boolean>> { return this.resolve(flagKey, defaultValue, context, "boolean"); }
  resolveStringEvaluation(flagKey: string, defaultValue: string, context: V19EvalContext): Promise<V19Resolution<string>> { return this.resolve(flagKey, defaultValue, context, "string"); }
  resolveNumberEvaluation(flagKey: string, defaultValue: number, context: V19EvalContext): Promise<V19Resolution<number>> { return this.resolve(flagKey, defaultValue, context, "number"); }
  resolveObjectEvaluation<T>(flagKey: string, defaultValue: T): Promise<V19Resolution<T>> {
    return Promise.resolve({ value: defaultValue, reason: "ERROR", errorCode: "TYPE_MISMATCH", errorMessage: "V19 flags are boolean, string or number" });
  }

  private async resolve<T extends boolean | string | number>(flagKey: string, defaultValue: T, context: V19EvalContext, type: "boolean" | "string" | "number"): Promise<V19Resolution<T>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? 3000);
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/ofrep/v1/evaluate/flags/${encodeURIComponent(flagKey)}`, {
        method: "POST",
        headers: { "Authorization": `Bearer ${this.options.apiKey}`, "X-V19-Environment": this.options.environment, "Content-Type": "application/json", "User-Agent": "VisionXIXLabs-OpenFeature/1.0" },
        body: JSON.stringify({ context: context ?? {} }),
        signal: controller.signal,
      });
      const body = await res.json().catch(() => null) as { value?: unknown; variant?: string; reason?: string; errorCode?: string; errorDetails?: string; metadata?: Record<string, string | number | boolean> } | null;
      if (!res.ok || !body || body.errorCode) return { value: defaultValue, reason: "ERROR", errorCode: body?.errorCode ?? "GENERAL", errorMessage: body?.errorDetails ?? `HTTP ${res.status}` };
      if (typeof body.value !== type) return { value: defaultValue, reason: "ERROR", errorCode: "TYPE_MISMATCH", errorMessage: `${flagKey} is not a ${type} flag` };
      return { value: body.value as T, ...(body.variant ? { variant: body.variant } : {}), ...(body.reason ? { reason: body.reason } : {}), ...(body.metadata ? { flagMetadata: body.metadata } : {}) };
    } catch (e) {
      return { value: defaultValue, reason: "ERROR", errorCode: "GENERAL", errorMessage: e instanceof Error ? e.message : "V19 could not be reached" };
    } finally {
      clearTimeout(timer);
    }
  }
}
