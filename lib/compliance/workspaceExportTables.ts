/**
 * The full workspace export's table list and exclusions, with no Node imports, so client pages
 * (the Trust Center, /trust/leaving, profile.json) can describe the export without bundling it.
 */
export const FULL_EXPORT_SCHEMA = "v19.workspace_export.full";
export const FULL_EXPORT_SCHEMA_VERSION = 1;
export const FULL_EXPORT_PAGE_SIZE = 1_000;

/** What is never in the export, in plain words. Shared with the JSON export and the public page. */
export const EXPORT_EXCLUDED = [
  "webhook signing secrets",
  "API key hashes",
  "connector credentials",
  "AI provider keys",
  "identity provider secrets",
  "incident webhook secrets",
] as const;

export interface ExportTable {
  /** File name inside the ZIP, without extension. */
  name: string;
  /** Prisma model delegate, e.g. "deploymentExecution". */
  model: string;
  /** Primary key used to page through the rows. */
  key: string;
  omit?: Record<string, true>;
  select?: Record<string, true>;
  what: string;
}

/** Every workspace table in the export. Order is the order of files in the ZIP. */
export const EXPORT_TABLES: ReadonlyArray<ExportTable> = [
  { name: "members", model: "orgMembership", key: "id", select: { id: true, userId: true, role: true, acceptedAt: true, invitedBy: true, createdAt: true }, what: "People in the workspace, their role, name and email" },
  { name: "environments", model: "environment", key: "id", what: "Environments and their settings" },
  { name: "approval-policies", model: "axiomApprovalPolicy", key: "id", what: "Approval rules" },
  { name: "approver-groups", model: "approverGroup", key: "id", what: "Approver groups" },
  { name: "deployment-targets", model: "deploymentTarget", key: "id", what: "Where deployments go" },
  { name: "service-targets", model: "serviceDeploymentTarget", key: "id", what: "Service deployment targets" },
  { name: "workflow-targets", model: "workflowDeploymentTarget", key: "id", what: "Workflow deployment targets" },
  { name: "repositories", model: "repository", key: "id", what: "Connected repositories" },
  { name: "branch-policies", model: "branchEnvironmentPolicy", key: "id", what: "Branch to environment rules" },
  { name: "checks", model: "deploymentCheck", key: "id", what: "Deployment checks" },
  { name: "check-results", model: "deploymentCheckResult", key: "id", what: "Every check result" },
  { name: "policy-rules", model: "policyRule", key: "id", what: "Policy rules" },
  { name: "deployments", model: "deploymentExecution", key: "id", what: "Every deployment and its outcome" },
  { name: "deploy-approvals", model: "deployApprovalRequest", key: "id", what: "Every approval request and decision" },
  { name: "agent-requests", model: "agentGatewayRequest", key: "id", what: "Every AI agent request" },
  { name: "change-tickets", model: "changeTicketRecord", key: "id", what: "Change tickets" },
  { name: "runbook-runs", model: "runbookRun", key: "id", what: "Runbook runs" },
  { name: "tenants", model: "tenant", key: "id", what: "Tenants" },
  { name: "imports", model: "platformImport", key: "id", what: "Imports from other platforms" },
  { name: "purchases", model: "addOnPurchase", key: "id", what: "Purchases" },
  { name: "invoices", model: "creditInvoice", key: "id", what: "Invoices" },
  { name: "webhooks", model: "webhookEndpoint", key: "id", omit: { secret: true }, what: "Webhook endpoints, without signing secrets" },
  { name: "incident-webhooks", model: "workspaceIncidentWebhook", key: "id", omit: { encryptedSecret: true }, what: "Incident webhooks, without secrets" },
  { name: "api-keys", model: "apiKey", key: "id", omit: { keyHash: true }, what: "API keys, without key hashes" },
  { name: "session-policy", model: "workspaceSessionPolicy", key: "organizationId", what: "Sign-in and session rules" },
  { name: "network-policy", model: "workspaceNetworkPolicy", key: "organizationId", what: "Network allow list" },
  { name: "network-observations", model: "networkPolicyObservation", key: "id", what: "Requests from outside the network allow list" },
  { name: "security-alerts", model: "securityAlert", key: "id", what: "Security alerts for sensitive changes" },
  { name: "security-alert-settings", model: "securityAlertSetting", key: "organizationId", what: "Security alert email setting" },
  { name: "workspace-sign-outs", model: "workspaceSignOut", key: "id", what: "Admin sign-outs (who was signed out of the workspace, and when)" },
  { name: "audit-records", model: "secureAuditRecord", key: "id", what: "The audit log, every record" },
  { name: "workflow-events", model: "auditEvent", key: "id", what: "Workflow and activity events" },
];
