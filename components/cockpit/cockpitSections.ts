/**
 * Sections inside cockpit pages that ⌘K can open directly (page + #heading anchor).
 * Pages with section tabs open the tab that holds the anchor (SectionTabs), so a hit
 * lands on the exact panel, not just the page. A test checks every anchor still exists.
 */
export type CockpitSection = { id: string; label: string; page: string; pageLabel: string; keywords?: string };

export const COCKPIT_SECTIONS: readonly CockpitSection[] = [
  { id: "deploy-approvals-heading", label: "Deployments and merges waiting for approval", page: "/control/governance", pageLabel: "Governance", keywords: "approve sign off waiting merge pull request dismiss" },
  { id: "environment-approvals-heading", label: "Environment approvals", page: "/control/governance", pageLabel: "Governance", keywords: "rule approvers production two person" },
  { id: "approver-groups-heading", label: "Approver groups", page: "/control/governance", pageLabel: "Governance", keywords: "cab team reviewers" },
  { id: "branch-rules-heading", label: "Branch deploy rules", page: "/control/governance", pageLabel: "Governance", keywords: "branch protection main release" },
  { id: "lifecycles-heading", label: "Promotion lifecycles", page: "/control/governance", pageLabel: "Governance", keywords: "promote dev staging prod order" },
  { id: "preview-window-heading", label: "Preview window", page: "/control/governance", pageLabel: "Governance", keywords: "preview staging look before approve allowed hosts evidence visit" },
  { id: "policy-as-code-heading", label: "Policy as code", page: "/control/governance", pageLabel: "Governance", keywords: "rego opa yaml rules" },
  { id: "pending-approvals-heading", label: "Agent actions waiting for approval", page: "/control/governance", pageLabel: "Governance", keywords: "ai agent approve" },
  { id: "organization-roles-heading", label: "Organization roles", page: "/control/governance", pageLabel: "Governance", keywords: "rbac permissions" },
  { id: "deployment-freeze-heading", label: "Deployment freeze", page: "/control", pageLabel: "Overview", keywords: "freeze holiday block deploys change window" },
  { id: "release-governance-heading", label: "Release governance", page: "/control", pageLabel: "Overview" },
  { id: "recent-deployments-heading", label: "Recent deployments", page: "/control", pageLabel: "Overview", keywords: "history latest" },
  { id: "audit-export-heading", label: "Export audit log", page: "/control/audit-security", pageLabel: "Audit & security", keywords: "download csv evidence" },
  { id: "audit-retention-heading", label: "Retention and legal holds", page: "/control/audit-security", pageLabel: "Audit & security", keywords: "legal hold ediscovery keep delete" },
  { id: "audit-streams-heading", label: "Audit streams (SIEM)", page: "/control/audit-security", pageLabel: "Audit & security", keywords: "splunk datadog sentinel siem stream" },
  { id: "organization-sessions-heading", label: "Active desktop sessions", page: "/control/audit-security", pageLabel: "Audit & security", keywords: "sign out revoke devices" },
  { id: "vendor-review-heading", label: "Vendor review documents", page: "/control/audit-security", pageLabel: "Audit & security", keywords: "security questionnaire soc trust" },
  { id: "workspace-export-heading", label: "Download all workspace data", page: "/control/audit-security", pageLabel: "Audit & security", keywords: "export backup gdpr" },
  { id: "invite-heading", label: "Invite a teammate", page: "/control/members", pageLabel: "Members", keywords: "add user email" },
  { id: "pending-invites-heading", label: "Pending invitations", page: "/control/members", pageLabel: "Members", keywords: "resend cancel invite" },
  { id: "custom-roles-heading", label: "Custom roles", page: "/control/members", pageLabel: "Members", keywords: "role permissions" },
  { id: "role-templates-heading", label: "Role templates", page: "/control/members", pageLabel: "Members" },
  { id: "secrets-heading", label: "Secrets", page: "/control/services", pageLabel: "Services", keywords: "secret vault credentials" },
  { id: "auto-promotion-heading", label: "Automatic promotion", page: "/control/services", pageLabel: "Services", keywords: "promote auto staging production" },
  { id: "blocked-releases-heading", label: "Blocked releases", page: "/control/services", pageLabel: "Services", keywords: "block hold release" },
  { id: "preview-environments-heading", label: "Preview environments", page: "/control/services", pageLabel: "Services", keywords: "pull request preview" },
  { id: "rollouts-heading", label: "Live rollouts", page: "/control/services", pageLabel: "Services", keywords: "canary rings progressive" },
  { id: "image-feeds-heading", label: "Image feeds", page: "/control/services", pageLabel: "Services", keywords: "docker registry ecr container" },
  { id: "git-triggers-heading", label: "Git triggers", page: "/control/services", pageLabel: "Services", keywords: "push tag trigger deploy" },
  { id: "email-notifications-heading", label: "Email notifications", page: "/control/services", pageLabel: "Services", keywords: "notify alert email" },
  { id: "scorecards-heading", label: "Scorecards", page: "/control/services", pageLabel: "Services", keywords: "service maturity grade" },
  { id: "delivery-health-heading", label: "Delivery health", page: "/control/services", pageLabel: "Services", keywords: "success rate median" },
  { id: "ownership-sync-heading", label: "Ownership from GitHub", page: "/control/services", pageLabel: "Services", keywords: "codeowners owners teams" },
  { id: "source-control-heading", label: "Source control", page: "/control/integrations", pageLabel: "Integrations", keywords: "github gitlab bitbucket" },
  { id: "cloud-heading", label: "Cloud authorization", page: "/control/integrations", pageLabel: "Integrations", keywords: "aws azure gcp oidc" },
  { id: "signals-heading", label: "Release signals", page: "/control/integrations", pageLabel: "Integrations", keywords: "datadog grafana checkly monitoring" },
  { id: "collaboration-heading", label: "Collaboration and work management", page: "/control/integrations", pageLabel: "Integrations", keywords: "slack teams jira linear servicenow" },
  { id: "agent-autonomy-heading", label: "How much the Agent does on its own", page: "/control/ai-agents", pageLabel: "AI agents", keywords: "autonomy ai" },
  { id: "agent-budget-heading", label: "Organization spending limit", page: "/control/ai-agents", pageLabel: "AI agents", keywords: "budget cost cap ai" },
  { id: "agent-model-heading", label: "Approved model routing", page: "/control/ai-agents", pageLabel: "AI agents", keywords: "models claude gpt" },
  { id: "provider-keys-heading", label: "Bring your own key", page: "/control/ai-agents", pageLabel: "AI agents", keywords: "byok api key anthropic openai" },
  { id: "agent-firewall-heading", label: "Agent firewall", page: "/control/agent-gateway", pageLabel: "Agent gateway", keywords: "block ai agent" },
  { id: "variable-sets-heading", label: "Variable sets", page: "/control/variables", pageLabel: "Variables", keywords: "env vars configuration" },
  { id: "variables-compare-heading", label: "Compare before promoting", page: "/control/variables", pageLabel: "Variables", keywords: "diff staging production" },
  { id: "feature-switches-heading", label: "Feature switches", page: "/control/variables", pageLabel: "Variables", keywords: "feature flags toggle" },
  { id: "evidence-schedules-heading", label: "Scheduled evidence delivery", page: "/control/audit-security", pageLabel: "Audit & security", keywords: "auditor report email weekly" },
  { id: "allowance-heading", label: "Allowances", page: "/control/usage-billing", pageLabel: "Usage & billing", keywords: "credits remaining limit" },
];

export function sectionHref(section: CockpitSection) { return `${section.page}#${section.id}`; }
