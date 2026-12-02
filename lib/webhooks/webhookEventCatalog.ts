/**
 * Plain-language catalog of webhook events for the self-serve Webhooks page. Every entry must be a
 * real WebhookEventKind (checked by the type), so a typo can never offer an event that never fires.
 */
import type { WebhookEventKind } from "./webhookEventKinds";

export interface WebhookEventEntry { kind: WebhookEventKind; group: string; description: string }

export const WEBHOOK_EVENT_CATALOG: readonly WebhookEventEntry[] = [
  { kind: "deployment.blocked", group: "Releases", description: "A release gate refused a deployment: change window, freeze, stability warning, checks or rings." },
  { kind: "deployment.freeze_started", group: "Releases", description: "Someone froze deployments to production or every environment." },
  { kind: "deployment.freeze_ended", group: "Releases", description: "Someone ended a deployment freeze early." },
  { kind: "deployment.rolled_back", group: "Releases", description: "Someone rolled an environment back to an earlier successful deployment." },
  { kind: "change.blocked", group: "Releases", description: "A config, flag, policy, database or access change was refused at a gate (freeze, window, ticket, approvals or staged rollout)." },
  { kind: "change.halted", group: "Releases", description: "A change's health check regressed after it was applied; later stages are blocked. Roll it back." },
  { kind: "deployment.cancelled", group: "Releases", description: "Someone cancelled a running deployment." },
  { kind: "deployment.retried", group: "Releases", description: "The failed jobs of a failed deployment were run again (same commit), by someone or automatically (auto-retry:N)." },
  { kind: "deployment.succeeded", group: "Releases", description: "A deployment finished successfully. Lists the environments that promote from it, so a pipeline can promote the same commit." },
  { kind: "deployment.failed", group: "Releases", description: "A deployment finished without success (failed, cancelled, timed out or built the wrong commit)." },
  { kind: "deployment.error_budget_burn", group: "Releases", description: "A service began spending its error budget at least 14.4 times too fast within two hours of a deployment. Roll it back." },
  { kind: "slo.budget_reset", group: "Releases", description: "An owner or admin reset a service's error budget with a reason. Production deploys that the exhausted budget was blocking can go ahead." },
  { kind: "change.bypass_detected", group: "Releases", description: "A production change in a cloud or cluster audit log that no V19 deployment or change explains." },
  { kind: "change.watch_silent", group: "Releases", description: "A watched cloud account whose audit-log feed has sent V19 nothing for 7 days, or never since it was set up." },
  { kind: "certificate.expiring", group: "Releases", description: "A certificate in the library entered its warning window (30 days by default). Renew it before it expires." },
  { kind: "certificate.expired", group: "Releases", description: "A certificate in the library expired. Services using it are refusing connections; deploys to a cert-gate:on environment are blocked." },
  { kind: "release_gate.passed", group: "Releases", description: "A release gate check passed." },
  { kind: "release_gate.blocked", group: "Releases", description: "A release gate check blocked a release." },
  { kind: "pipeline.run_started", group: "Pipelines", description: "A pipeline run started." },
  { kind: "pipeline.run_completed", group: "Pipelines", description: "A pipeline run completed." },
  { kind: "pipeline.run_failed", group: "Pipelines", description: "A pipeline run failed." },
  { kind: "pipeline.stage_failed", group: "Pipelines", description: "A pipeline stage failed." },
  { kind: "pipeline.stage_decision_recorded", group: "Pipelines", description: "A decision was recorded for a pipeline stage." },
  { kind: "agent_gateway.request_pending", group: "AI agents", description: "An AI agent's action needs a person to decide." },
  { kind: "agent_gateway.request_decided", group: "AI agents", description: "Someone approved or rejected an agent's request." },
  { kind: "agent_gateway.outcome_recorded", group: "AI agents", description: "An agent reported what happened after acting." },
  { kind: "coding.pr_opened", group: "Code", description: "A pull request was opened for a coding task." },
  { kind: "coding.lint_failed", group: "Code", description: "Lint failed for a coding task." },
  { kind: "coding.test_failed", group: "Code", description: "Tests failed for a coding task." },
  { kind: "airflow.action_proposed", group: "Batches", description: "An Airflow automation proposed an action." },
  { kind: "airflow.automation_succeeded", group: "Batches", description: "An Airflow automation succeeded." },
  { kind: "airflow.automation_failed", group: "Batches", description: "An Airflow automation failed." },
  { kind: "connector.health_changed", group: "Workspace", description: "A connection became healthy or unhealthy." },
  { kind: "api_key.created", group: "Workspace", description: "An API key was created." },
  { kind: "api_key.revoked", group: "Workspace", description: "An API key was revoked." },
  { kind: "audit.integrity_failed", group: "Workspace", description: "Audit verification found an edited, missing or reordered record." },
  { kind: "workspace.access_requested", group: "Workspace", description: "Someone asked to join the workspace." },
  { kind: "billing.threshold_crossed", group: "Billing", description: "AI usage crossed a billing threshold." },
  { kind: "billing.quota_exhausted", group: "Billing", description: "A usage quota ran out." },
  { kind: "eval.regression_detected", group: "Quality", description: "An evaluation found a regression." },
  { kind: "eval.run_completed", group: "Quality", description: "An evaluation run completed." },
];
