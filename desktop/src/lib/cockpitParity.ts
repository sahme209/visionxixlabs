/**
 * Where each web cockpit page lives in the desktop app (pure data; no React or native imports).
 *
 * The rule (docs/product/desktop-cockpit-parity.md): anything a person acts on day to day is in the
 * desktop app; setup, admin and compliance work stays in the cockpit, and desktop links to the exact page.
 * A test reads components/cockpit/cockpitNavigation.ts and fails when a cockpit page is not placed here.
 */
export type CockpitPlacement =
  /** The same feature has a desktop screen; `desktop` says where. */
  | { placement: "both"; desktop: string; title?: string; cockpitOnly?: string }
  /** Cockpit only, linked from desktop Settings → General → More in the web cockpit. */
  | { placement: "cockpit"; title: string; detail: string };

export const COCKPIT_PAGE_PLACEMENT = {
  "/control": { placement: "both", desktop: "Home" },
  "/control/governance": { placement: "both", desktop: "Deployments → Approvals", cockpitOnly: "Approval policy proposals, approver groups, deploy calendar rules, Agent hand-offs, and the preview window setting (on/off, keep pictures, added hosts)" },
  "/control/runs": { placement: "both", desktop: "Deployments → Runs" },
  "/control/tickets": { placement: "both", desktop: "Tickets" },
  "/control/on-call": { placement: "both", desktop: "Tickets → On-call", title: "On-call", cockpitOnly: "Setting up schedules, overrides and escalation policies, and the page noise report" },
  "/control/changes": { placement: "both", title: "Changes", desktop: "Changes", cockpitOnly: "Setting up cloud change watches" },
  "/control/insights": { placement: "cockpit", title: "Insights", detail: "Delivery metrics: outcomes, recovery, change failure rate, error budgets and AI cost." },
  "/control/services": { placement: "cockpit", title: "Services", detail: "Automatic promotion and per-service settings." },
  "/control/secrets": { placement: "both", title: "Secrets", desktop: "Deployments → Secrets (versions, rotation, workloads on an old version)", cockpitOnly: "Setting, rotating, restoring and deleting values, and rotation reminders" },
  "/control/import": { placement: "cockpit", title: "Import", detail: "Bring pipelines over from Harness, Octopus, GitHub Actions, GitLab or Jenkins." },
  "/control/variables": { placement: "both", title: "Variables", desktop: "Settings → Environments → Configuration", cockpitOnly: "Workspace defaults and variable sets" },
  "/control/code": { placement: "both", title: "Code", desktop: "Repositories → Pull requests (with V19 Runner test results)", cockpitOnly: "Repositories on your own V19 Code server: code browser, issues, CI runs and change records" },
  "/control/runners": { placement: "cockpit", title: "Runners", detail: "Run tests and deploys on your own servers: what needs a look, flaky tests, steps that got slower, deploys with their logs, and which servers take jobs." },
  "/control/flags": { placement: "both", title: "Flags", desktop: "Changes → Flags (turn on or off per environment, stop a rollout)", cockpitOnly: "Creating flags" },
  "/control/hosting": { placement: "cockpit", title: "Hosting", detail: "Run apps on your own rented cloud servers through your environments (early version)." },
  "/control/watch": { placement: "both", title: "Watch", desktop: "Deployments → environment → Release health (V19 Watch line)", cockpitOnly: "Set up checks, metric checks, rollback mode, the production guard, live truth addresses, Kubernetes live status and public status pages" },
  "/control/checks": { placement: "both", desktop: "Settings → Checks" },
  "/control/processes": { placement: "both", title: "Deploy processes", desktop: "Deployments → Approvals (continue or stop a release paused at a manual step)", cockpitOnly: "The steps a deploy runs in each environment, step templates, lifecycles, and making and deploying releases" },
  "/control/runbooks": { placement: "both", desktop: "Runbooks" },
  "/control/tenants": { placement: "both", desktop: "Settings → Tenants" },
  "/control/ai-agents": { placement: "both", desktop: "Settings → Agents, Models and AI calls" },
  "/control/agent-gateway": { placement: "both", title: "Agent gateway", desktop: "Deployments → Approvals (decide agent requests)", cockpitOnly: "Agent firewall findings and agent scorecards" },
  "/control/trust-tools": { placement: "cockpit", title: "Trust tools", detail: "Seal and verify the audit log, replay a draft rule against past deploys, and preview a change." },
  "/control/airflow": { placement: "both", desktop: "Batches" },
  "/control/batch": { placement: "both", desktop: "Batches → Run on V19" },
  "/control/integrations": { placement: "both", desktop: "Settings → Integrations" },
  "/control/plugins": { placement: "both", desktop: "Apps & Skills (Connectors: Agent rules in both apps)" },
  "/control/members": { placement: "both", desktop: "Settings → Members (roles, remove, sign out everywhere)" },
  "/control/access": { placement: "both", desktop: "Settings → Privileged access" },
  "/control/usage-billing": { placement: "both", title: "Usage & billing", desktop: "Settings → Usage & billing", cockpitOnly: "Invoices, payment methods, automatic top-up, annual commitments and pay by invoice" },
  "/control/audit-security": { placement: "both", title: "Audit & Security", desktop: "Settings → Audit", cockpitOnly: "Evidence for auditors: release evidence, change report, regulator pack, Auditor Room and schedules" },
  "/control/api-keys": { placement: "both", desktop: "Settings → API keys" },
  "/control/webhooks": { placement: "cockpit", title: "Webhooks", detail: "Send V19 events to your own endpoints, Slack, Discord or Google Chat." },
  "/control/settings": { placement: "both", title: "Settings & sessions", desktop: "Settings → Profile and Identity", cockpitOnly: "Browser sessions, two-step sign-in and security alerts" },
  "/account/help": { placement: "both", desktop: "Documentation and Help (?)" },
} as const satisfies Record<string, CockpitPlacement>;

/** Cockpit pages with no desktop screen, so both apps reach every feature. */
export const COCKPIT_ONLY_PAGES = Object.entries(COCKPIT_PAGE_PLACEMENT)
  .flatMap(([path, entry]) => entry.placement === "cockpit" ? [{ path, title: entry.title, detail: entry.detail }] : []);

/**
 * Shared pages whose setup or admin part stays in the cockpit (the daily part is in desktop).
 * Governance has its own "Approval policy" row in Settings, so it is not repeated here.
 */
export const COCKPIT_SETUP_PAGES = Object.entries(COCKPIT_PAGE_PLACEMENT)
  .flatMap(([path, entry]) => entry.placement === "both" && "title" in entry && "cockpitOnly" in entry
    ? [{ path, title: entry.title, detail: `${entry.cockpitOnly}. In this app: ${entry.desktop}.` }] : []);
