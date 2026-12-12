/**
 * Webhook event-kind closed-union — Phase 395.
 *
 * The canonical list of events VisionXIXLabs delivers to integrator
 * endpoints. Anything not in this union cannot be dispatched — the
 * `WebhookEndpoint.subscribedEvents` column is validated against this
 * set at registration time so a typo can't silently never-fire.
 *
 * Adding a new event:
 *   1. Add the kind here.
 *   2. Add the payload shape under WebhookEventPayloads.
 *   3. Call `dispatchWebhookEvent({ kind, ... })` from the producer.
 *
 * Pure / no I/O.
 */

export type WebhookEventKind =
  // Quality + release
  | "release_gate.passed"
  | "release_gate.blocked"
  | "eval.regression_detected"
  | "eval.run_completed"
  // Pipeline lifecycle
  | "pipeline.run_started"
  | "pipeline.run_completed"
  | "pipeline.run_failed"
  | "pipeline.stage_failed"
  | "pipeline.stage_decision_recorded"
  // Connector health transitions (Phase 410)
  | "connector.health_changed"
  // PR / Coding loop
  | "coding.pr_opened"
  | "coding.lint_failed"
  | "coding.test_failed"
  | "airflow.action_proposed"
  | "airflow.automation_succeeded"
  | "airflow.automation_failed"
  // API key lifecycle
  | "api_key.created"
  | "api_key.revoked"
  | "api_key.rotated"
  | "api_key.expiring"
  // Billing + entitlements
  | "billing.threshold_crossed"
  | "billing.quota_exhausted"
  // Agent governance gateway (A10) + tamper-evident audit (A11)
  | "agent_gateway.request_pending"
  | "agent_gateway.request_decided"
  | "agent_gateway.outcome_recorded"
  | "audit.integrity_failed"
  // Ask Axiom access requests (admins decide on Members)
  | "workspace.access_requested"
  // Release gates refused a deployment (change window, freeze, checks, rings, stability warning)
  | "deployment.blocked"
  // An owner or admin froze deployments, or ended a freeze early
  | "deployment.freeze_started"
  | "deployment.freeze_ended"
  // Someone rolled an environment back to an earlier successful deployment
  | "deployment.rolled_back"
  // Universal change intake: a change was refused at a gate, or halted by its health check
  | "change.blocked"
  | "change.halted"
  // A production change seen in a cloud or cluster audit log that V19 can't explain
  | "change.bypass_detected"
  | "change.watch_silent"
  // A tracked TLS certificate entered its warning window, or expired (each announced once)
  | "certificate.expiring"
  | "certificate.expired"
  | "deployment.cancelled"
  // Deploy lanes: one deploy at a time per environment (lib/deployLanes)
  | "deploy_lane.turn"
  | "deploy_lane.conflict"
  // Deploy calendar: a booked slot was made, changed, cancelled, opened or passed with no deploy (lib/deployCalendar/slotSignals)
  | "deploy_slot.booked"
  | "deploy_slot.changed"
  | "deploy_slot.cancelled"
  | "deploy_slot.opening"
  | "deploy_slot.missed"
  | "deployment.retried"
  // A deployment finished: succeeded (with the environments that promote from it) or failed
  | "deployment.succeeded"
  | "deployment.failed"
  // A service started spending its error budget fast right after a deployment: roll it back
  | "deployment.error_budget_burn"
  // V19 Watch found a new release failing (checks down, server errors up) and told subscribers or started a rollback
  | "deployment.watch_failing"
  // A V19 Watch check is down (failed several runs in a row, at any time), and answering again
  | "watch.check_down"
  | "watch.check_recovered"
  // An owner or admin reset a service's error budget with a reason
  | "slo.budget_reset"
  // Just-in-time privileged access and access review campaigns
  | "access.elevation_requested"
  | "access.elevation_activated"
  | "access.break_glass"
  | "access.review_started"
  | "access.review_overdue"
  | "access.review_completed"
  // Audit retention and legal holds
  | "audit.retention_purged"
  | "audit.legal_hold_placed"
  | "audit.legal_hold_released"
  // Scheduled evidence delivery: a signed regulator pack was delivered, or could not be
  | "evidence.pack_delivered"
  | "evidence.delivery_failed"
  // SCIM provisioning from the company's identity provider (Okta, Entra ID, ...)
  | "identity.scim_provisioned"
  | "identity.scim_deprovisioned"
  | "identity.scim_reactivated"
  | "security.network_access_blocked"
  // A sensitive change was made (new owner/admin, company sign-in removed, break-glass, new API key...)
  | "security.alert_raised"
  // V19's own public status page: an incident opened/updated/resolved, or a maintenance notice
  | "status.incident_updated"
  | "status.maintenance_updated"
  // A test delivery an admin sends from the Webhooks page; sent once, never retried
  | "webhook.ping";

/** Every event kind, in publication order. */
export const WEBHOOK_EVENT_KINDS: ReadonlyArray<WebhookEventKind> = [
  "release_gate.passed",
  "release_gate.blocked",
  "eval.regression_detected",
  "eval.run_completed",
  "pipeline.run_started",
  "pipeline.run_completed",
  "pipeline.run_failed",
  "pipeline.stage_failed",
  "pipeline.stage_decision_recorded",
  "connector.health_changed",
  "coding.pr_opened",
  "coding.lint_failed",
  "coding.test_failed",
  "airflow.action_proposed",
  "airflow.automation_succeeded",
  "airflow.automation_failed",
  "api_key.created",
  "api_key.revoked",
  "api_key.rotated",
  "api_key.expiring",
  "billing.threshold_crossed",
  "billing.quota_exhausted",
  "agent_gateway.request_pending",
  "agent_gateway.request_decided",
  "agent_gateway.outcome_recorded",
  "audit.integrity_failed",
  "workspace.access_requested",
  "deployment.blocked",
  "deployment.freeze_started",
  "deployment.freeze_ended",
  "deployment.rolled_back",
  "change.blocked",
  "change.halted",
  "change.bypass_detected",
  "change.watch_silent",
  "certificate.expiring",
  "certificate.expired",
  "deployment.cancelled",
  "deploy_lane.turn",
  "deploy_lane.conflict",
  "deploy_slot.booked",
  "deploy_slot.changed",
  "deploy_slot.cancelled",
  "deploy_slot.opening",
  "deploy_slot.missed",
  "deployment.retried",
  "deployment.error_budget_burn",
  "deployment.watch_failing",
  "watch.check_down",
  "watch.check_recovered",
  "deployment.succeeded",
  "deployment.failed",
  "slo.budget_reset",
  "access.elevation_requested",
  "access.elevation_activated",
  "access.break_glass",
  "access.review_started",
  "access.review_overdue",
  "access.review_completed",
  "audit.retention_purged",
  "audit.legal_hold_placed",
  "audit.legal_hold_released",
  "evidence.pack_delivered",
  "evidence.delivery_failed",
  "identity.scim_provisioned",
  "identity.scim_deprovisioned",
  "identity.scim_reactivated",
  "security.network_access_blocked",
  "security.alert_raised",
  "status.incident_updated",
  "status.maintenance_updated",
  "webhook.ping",
];
const ALL_KINDS: ReadonlySet<string> = new Set<WebhookEventKind>(WEBHOOK_EVENT_KINDS);

/** True when `s` is a recognized event kind. */
export function isWebhookEventKind(s: string): s is WebhookEventKind {
  return ALL_KINDS.has(s);
}

/**
 * Filter + narrow an unknown array of strings to typed event kinds.
 * Unknown entries are dropped, so the caller can persist the return
 * value as the canonical subscribedEvents list with no stale-typo risk.
 */
export function normalizeEventKinds(input: ReadonlyArray<unknown>): WebhookEventKind[] {
  const out: WebhookEventKind[] = [];
  const seen = new Set<WebhookEventKind>();
  for (const s of input) {
    if (typeof s === "string" && isWebhookEventKind(s) && !seen.has(s)) {
      out.push(s);
      seen.add(s);
    }
  }
  return out;
}

/**
 * Does the endpoint care about this event kind?
 *
 * `subscribedEvents` may contain either specific kinds or a single "*"
 * meaning "every event." Wildcard is intentionally NOT a closed-union
 * member — it's only valid in the subscription list, never as a real
 * event kind dispatched by the platform.
 */
export function endpointSubscribesTo(
  subscribedEvents: ReadonlyArray<string>,
  eventKind: WebhookEventKind,
): boolean {
  if (subscribedEvents.includes("*")) return true;
  return subscribedEvents.includes(eventKind);
}
