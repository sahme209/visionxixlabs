/**
 * Secure audit guarantees.
 *
 * The previous `lib/security/auditLog.ts` writes to a Prisma `AuditLog`
 * model but lacks tenant scoping, correlation IDs, role context, and
 * redaction. This module is the canonical audit interface — every sensitive
 * action funnels through it, the canonical event bus subscribes to it, and
 * cross-tenant attempts are recorded automatically.
 *
 * The store is intentionally an interface — production wires the Prisma
 * implementation, while tests can substitute an in-memory recorder.
 */

import type { OrganizationId, UserId, CorrelationId, AuditEventId } from "@/lib/domain/ids";
import type { DataSource } from "@/lib/domain/source";
import { after } from "next/server";
import { redactDeep } from "@/lib/security/redaction";
import { setCrossTenantSink } from "@/lib/security/tenantIsolation";

// ---------------------------------------------------------------------------
// Audit action taxonomy — keep this stable, callers switch on it.
// ---------------------------------------------------------------------------

export type AuditAction =
  // Auth / session
  | "auth.signin"
  | "auth.mfa_enabled"
  | "auth.mfa_disabled"
  | "auth.signout"
  | "auth.failed"
  // Tenant isolation
  | "tenant.cross_attempt"
  // Connectors
  | "connector.connect"
  | "connector.disconnect"
  | "connector.validate.attempt"
  | "connector.validate.success"
  | "connector.validate.failure"
  // Scans
  | "scan.start"
  | "scan.success"
  | "scan.failure"
  // Findings / recommendations
  | "recommendation.generated"
  // Execution
  | "execution_plan.create"
  | "execution_plan.export"
  | "execution_plan.submit"
  | "execution_plan.execute"
  | "rollback.prepare"
  | "rollback.execute"
  // Approvals
  | "approval.grant"
  | "approval.deny"
  // Desktop
  | "desktop.pair"
  | "desktop.revoke"
  | "desktop.handoff.issue"
  | "desktop.handoff.verify"
  | "desktop.handoff.reject"
  // Governance / policy
  | "policy.update"
  | "governance.update"
  | "autonomy.change"
  | "members.invite"
  | "members.remove"
  // Tidied up what someone who left still held (hand-offs, Agent goals/routines, deploy slots, API keys)
  | "members.left_behind_tidied"
  // Audit data
  | "audit.export"
  // Auditor Room (paid add-on): opened, viewed by the auditor, closed
  | "auditor_room.requested"
  | "auditor_room.viewed"
  | "auditor_room.closed"
  | "auditor_room.refunded"
  | "sealed_archive.requested"
  | "sealed_archive.archived"
  | "sealed_archive.refused"
  | "sealed_archive.reminder_sent"
  | "sealed_archive.downloaded"
  | "managed_server.requested"
  | "managed_server.launched"
  | "managed_server.stopped"
  | "managed_server.deleted"
  | "managed_server.cancelled"
  | "hosted_runner.setting_changed"
  | "hosted_runner.machine_started"
  | "hosted_runner.machine_removed"
  | "hosted_runner.run_charged"
  | "hosted_runner.run_started"
  // Copilot
  | "copilot.query"
  | "copilot.blocked"
  // AI Workforce — runtime enforcement (Phase 362)
  | "engineer.action_attempted"
  | "engineer.action_allowed"
  | "engineer.action_requires_approval"
  | "engineer.action_blocked"
  | "engineer.approval_created"
  | "engineer.approval_voted"
  // Approve from chat (Slack / Microsoft Teams).
  | "chat.identity_linked"
  | "chat.identity_unlinked"
  | "chat.approval_channel_set"
  | "engineer.approval_expired"
  | "engineer.action_executed"
  | "engineer.action_execution_failed"
  | "engineer.policy_override_updated"
  | "engineer.registry_synced"
  | "engineer.enable_toggled"
  | "engineer.notes_updated"
  // Billing — Phase 382.
  | "billing.usage_recorded"
  | "billing.credit_invoice_issued"
  | "billing.prepay_invoice_issued"
  // Harness / Octopus importer.
  | "environment.imported"
  | "environment.approvals_changed"
  | "billing.credit_pool_exhausted"
  | "billing.summary_rebuilt"
  // Entitlements — Phase 384.
  | "billing.entitlement_blocked"
  // Alerts — Phase 385.
  | "billing.alert_fired"
  | "billing.workspace_ai_budget_changed"
  | "billing.workspace_ai_auto_top_up_consent_changed"
  // Add-ons — Phase 386.
  | "billing.addon_purchase_initiated"
  | "billing.addon_purchase_completed"
  | "billing.addon_purchase_refunded"
  // Pipelines — Phase 377.
  | "pipeline.run_started"
  | "pipeline.stage_started"
  | "pipeline.stage_completed"
  | "pipeline.stage_failed"
  | "pipeline.run_completed"
  | "pipeline.run_failed"
  // Repo context — Phase 387.
  | "workforce.repo_context_fetched"
  | "workforce.repo_context_fetch_failed"
  // PR open — Phase 388.
  | "workforce.pr_branch_pushed"
  | "workforce.pr_opened"
  | "workforce.pr_open_failed"
  // Eval harness — Phase 389.
  | "eval.run_started"
  | "eval.case_recorded"
  | "eval.run_completed"
  | "eval.run_failed"
  // Multi-turn refinement — Phase 390.
  | "workforce.proposal_refined"
  | "workforce.proposal_gave_up"
  // Static lint — Phase 391.
  | "workforce.code_lint_passed"
  | "workforce.code_lint_failed"
  // Assertion integrity — Phase 392.
  | "workforce.code_test_passed"
  | "workforce.code_test_failed"
  // Eval regression + release gating — Phase 393.
  | "eval.regression_detected"
  | "eval.release_gate_passed"
  | "eval.release_gate_blocked"
  // Machine-to-machine API keys — Phase 394.
  | "workforce.api_key_created"
  // Bring your own key (workspace provider keys). Detail never includes the key.
  | "ai.provider_key_stored"
  | "ai.provider_key_removed"
  // Anthropic turned the workspace key away on a direct Agent step (detail: provider, kind).
  | "ai.provider_key_rejected"
  | "workforce.api_key_revoked"
  | "workforce.api_key_authenticated"
  | "workforce.api_key_denied"
  // Outbound webhook delivery — Phase 395.
  | "workforce.webhook_endpoint_created"
  | "workforce.webhook_endpoint_revoked"
  // V19 staff reached into a customer workspace (lib/security/v19Access.ts).
  | "v19_access.workspace_viewed"
  | "v19_access.api_key_minted"
  | "v19_access.webhook_endpoint_changed"
  | "v19_access.setting_changed"
  | "workforce.webhook_event_dispatched"
  | "workforce.webhook_delivered"
  | "workforce.webhook_retry_scheduled"
  | "workforce.webhook_deadlettered"
  | "workforce.webhook_queue_processed"
  // Per-org budget config — Phase 401.
  | "workforce.budget_config_created"
  | "workforce.budget_config_updated"
  | "workforce.budget_config_deleted"
  // Idempotency — Phase 402.
  | "workforce.idempotency_slot_completed"
  // Cost-aware model routing — Phase 403.
  | "workforce.model_downgraded"
  // Workspace AI provider policy enforcement on raw-SDK call sites.
  | "ai.policy_unavailable"
  | "ai.provider_not_approved"
  // Connector health scan — Phase 410.
  | "workforce.connector_health_polled"
  // AWS broker / CFN flow
  | "aws.validation_succeeded"
  | "aws.validation_failed"
  | "aws.cfn_callback_broker_unavailable"
  | "aws.cfn_callback_validation_failed"
  | "aws.cfn_callback_linked"
  // Incident response
  | "incident.created"
  | "incident.transitioned"
  | "incident.action_denied"
  // Connector pause/resume — Phase 405 (non-destructive alternative to disconnect).
  | "cloud_account.toggle"
  | "connector.pause"
  | "connector.resume"
  | "mcp.documentation_read"
  // Connector marketplace: sign-in, admin policy, member requests and every Agent tool call.
  | "connector.connect"
  | "connector.disconnect"
  | "connector.policy_update"
  | "connector.request"
  | "connector.tool_call"
  | "connector.recheck"
  | "skill.install"
  | "skill.enable"
  | "skill.disable"
  | "skill.remove"
  // GitHub App Manifest flow — one-time platform-operator setup.
  | "github_app.manifest_created"
  | "github_app.manifest_create_failed"
  // GitHub write access — branch/commit/PR creation from the desktop app.
  // Detail must only ever contain repo/branch/PR identifiers, never file
  // content, diffs, or tokens.
  | "github.branch_created"
  | "github.file_committed"
  | "github.pull_request_opened"
  | "github.clone_token_minted"
  | "github.pull_token_minted"
  | "github.push_token_minted"
  // Generic
  | "system.error";

export type AuditOutcome = "success" | "failure" | "blocked";

export interface AuditRecord {
  id: AuditEventId;
  organizationId: OrganizationId;
  /** Null for system actors. */
  actorUserId?: UserId;
  actorKind: "user" | "system" | "external";
  action: AuditAction;
  outcome: AuditOutcome;
  /** Entity affected (e.g. `connector:aws_prod`). */
  entityRef?: string;
  /** Correlation/trace id binding this audit to a workflow/event. */
  correlationId: CorrelationId;
  source: DataSource;
  occurredAt: string;
  /** Redacted structured detail. Never raw payloads. */
  detail?: Record<string, string | number | boolean>;
  /** Error code if outcome is failure/blocked. */
  errorCode?: string;
}

export interface SecureAuditStore {
  append(record: AuditRecord): Promise<void>;
  query(input: { organizationId: OrganizationId; action?: AuditAction; sinceIso?: string; limit?: number }): Promise<AuditRecord[]>;
}

let _store: SecureAuditStore | null = null;
let _seq = 0;
let durableStorePromise: Promise<SecureAuditStore> | undefined;

/** Wire the production store (Prisma-backed). Tests pass a fake. */
export function configureAuditStore(store: SecureAuditStore | null): void {
  _store = store;
}

/**
 * The configured store, or the Prisma store when a database is configured. Next.js compiles
 * instrumentation.ts separately from route handlers, so the store it configures at boot is not
 * visible here; without this fallback every record() from a route was silently dropped.
 * Tests never get the fallback: they configure a fake or expect nothing to be written.
 */
async function activeStore(): Promise<SecureAuditStore | null> {
  if (_store) return _store;
  if (process.env.NODE_ENV === "test" || !process.env.DATABASE_URL?.trim()) return null;
  durableStorePromise ??= import("./auditStore.prisma").then(({ prismaAuditStore }) => prismaAuditStore);
  try { return await durableStorePromise; } catch (err) {
    durableStorePromise = undefined;
    console.error("[secureAudit] store unavailable", err);
    return null;
  }
}

/** Generate a stable, sortable audit id. */
export function newAuditId(): AuditEventId {
  _seq = (_seq + 1) % 1_000_000;
  const id = `aud_${Date.now().toString(36)}_${_seq.toString(36).padStart(4, "0")}`;
  return id as AuditEventId;
}

// ---------------------------------------------------------------------------
// Recording API
// ---------------------------------------------------------------------------

export interface RecordInput {
  organizationId: OrganizationId;
  actorUserId?: UserId;
  actorKind?: AuditRecord["actorKind"];
  action: AuditAction;
  outcome?: AuditOutcome;
  entityRef?: string;
  correlationId: CorrelationId;
  source?: DataSource;
  detail?: Record<string, unknown>;
  errorCode?: string;
}

/**
 * Append an audit record. Audit failures are swallowed — they must never
 * break the user-facing action, but they emit a console error so operators
 * can spot a store outage.
 *
 * Inside a request the write is also registered with Next's `after()`, so a
 * caller that fires and forgets (`void record(...)`) still gets its record
 * written: the serverless function stays alive until the write settles
 * instead of being frozen as soon as the response is sent.
 */
export function record(input: RecordInput): Promise<void> {
  const pending = recordNow(input);
  try {
    after(() => pending.then(() => undefined, () => undefined));
  } catch { /* outside a request (jobs, scripts, tests): the caller's own lifetime applies */ }
  return pending;
}

async function recordNow(input: RecordInput): Promise<void> {
  const store = await activeStore();
  if (!store) {
    if (process.env.NODE_ENV !== "production") {
      console.warn("[secureAudit] no store configured — drop", input.action);
    } else {
      console.error("[secureAudit] no store configured — audit record dropped", input.action);
    }
    return;
  }
  const rec = prepareAuditRecord(await withRequestOrigin(input));
  try {
    await store.append(rec);
  } catch (err) {
    console.error("[secureAudit] append failed", { action: input.action, err });
  }
}

/**
 * Who-did-it evidence (NIST AU-3): a person's action also records the source address and browser
 * or app that sent the request, when it runs inside a request. Outside one (jobs, scripts) nothing
 * is added. Never overrides values the caller set.
 */
async function withRequestOrigin(input: RecordInput): Promise<RecordInput> {
  if (!input.actorUserId) return input;
  try {
    const { headers } = await import("next/headers");
    const h = await headers();
    const ip = h.get("x-vercel-forwarded-for") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip");
    const agent = h.get("user-agent");
    if (!ip && !agent) return input;
    const detail = { ...(input.detail ?? {}) } as Record<string, unknown>;
    if (ip && detail.sourceIp === undefined) detail.sourceIp = ip.slice(0, 64);
    if (agent && detail.userAgent === undefined) detail.userAgent = agent.slice(0, 256);
    return { ...input, detail };
  } catch {
    return input;
  }
}

/** Construct the canonical redacted record without selecting a persistence store. */
export function prepareAuditRecord(input: RecordInput, auditId: AuditEventId = newAuditId()): AuditRecord {
  const detail = input.detail
    ? sanitizeDetail(redactDeep(input.detail))
    : undefined;
  return {
    id: auditId,
    organizationId: input.organizationId,
    actorUserId: input.actorUserId,
    actorKind: input.actorKind ?? (input.actorUserId ? "user" : "system"),
    action: input.action,
    outcome: input.outcome ?? "success",
    entityRef: input.entityRef,
    correlationId: input.correlationId,
    source: input.source ?? "live",
    occurredAt: new Date().toISOString(),
    detail,
    errorCode: input.errorCode,
  };
}

/** Convert arbitrary redacted detail into the audit's flat scalar shape. */
function sanitizeDetail(detail: Record<string, unknown>): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(detail)) {
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") out[k] = v;
    else if (v !== null && v !== undefined) out[k] = JSON.stringify(v).slice(0, 4096);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Tenant isolation integration
// ---------------------------------------------------------------------------

/**
 * Wire `secureAudit` as the cross-tenant audit sink. After this call,
 * `enforceIsolation()` will record every cross-tenant attempt automatically.
 */
export function installCrossTenantAuditSink(): void {
  setCrossTenantSink({
    recordCrossTenantAttempt: async (input) => {
      const correlationId = `tenant_${Date.now().toString(36)}` as CorrelationId;
      await record({
        organizationId: input.scope.organizationId,
        actorUserId: input.scope.userId,
        actorKind: "user",
        action: "tenant.cross_attempt",
        outcome: "blocked",
        entityRef: `${input.entityKind}:${input.entityId}`,
        correlationId,
        source: "live",
        detail: input.context as Record<string, unknown> | undefined,
        errorCode: "tenancy.mismatch",
      });
    },
  });
}
