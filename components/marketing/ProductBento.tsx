import Link from "next/link";

/**
 * Bento grids of real product screens (sample workspace data). Each tile links to the guide for that
 * screen. Wide tiles span two columns; order tiles so each row of three fills.
 */
export interface ScreenTile { src: string; title: string; body: string; href: string; wide: boolean; focus: string }

export function ScreenGallery({ id, eyebrow, title, lead, tiles }: { id: string; eyebrow: string; title: string; lead: string; tiles: readonly ScreenTile[] }) {
  return (
    <section aria-labelledby={id} className="public-bento mx-auto max-w-[1200px] px-5 py-20 sm:px-8 lg:px-10">
      <p className="text-[11px] font-medium uppercase tracking-[0.2em] text-zinc-400">{eyebrow}</p>
      <h2 id={id} className="mt-3 max-w-2xl text-3xl font-semibold tracking-[-0.03em] text-white sm:text-4xl">{title}</h2>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">{lead}</p>
      <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tiles.map((t) => (
          <li key={t.src} className={t.wide ? "sm:col-span-2" : ""}>
            <Link href={t.href} className="group flex h-full flex-col overflow-hidden rounded-2xl border border-white/8 bg-[#0f0f0f] transition hover:border-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/50">
              <div className="relative aspect-[16/9] overflow-hidden border-b border-white/6 bg-black">
                <img src={t.src} alt={`${t.title}: V19 screen with sample data`} loading="lazy" decoding="async" className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100" style={{ objectPosition: t.focus }} />
              </div>
              <div className="flex flex-1 flex-col p-5">
                <h3 className="text-[15px] font-medium text-white">{t.title}</h3>
                <p className="mt-1 text-sm leading-6 text-zinc-400">{t.body}</p>
                <span className="mt-auto pt-3 text-xs text-zinc-300 underline-offset-4 group-hover:underline">Read the guide</span>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export const HOME_TILES: readonly ScreenTile[] = [
  { src: "/docs/desktop/deployments.webp", title: "Deployments with every gate in view", body: "Branch policy, checks, change windows and approvals before anything is dispatched.", href: "/docs/releaseops", wide: true, focus: "center 30%" },
  { src: "/docs/desktop/agent.webp", title: "Build freely, ship governed", body: "Ask anything and build on the Agent's own branches; deploys and production wait for a person.", href: "/docs/ask-v19", wide: false, focus: "center 25%" },
  { src: "/docs/cockpit/checks.webp", title: "Checks at every stage", body: "Smoke tests, scans and pinned GitHub Actions, run in your CI.", href: "/docs/releaseops", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/delivery-health.webp", title: "Delivery health", body: "Success rate, run time and stuck runs per environment.", href: "/docs/releaseops", wide: false, focus: "center 22%" },
  { src: "/docs/cockpit/custom-roles.webp", title: "Custom roles", body: "Start from a built-in role and remove what a member should not do.", href: "/docs/permissions-model", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/mcp-servers.webp", title: "Thousands of MCP tools, approved one by one", body: "Add servers from the public registry; agents use only the tools you approve.", href: "/docs/mcp-tools", wide: true, focus: "center 18%" },
  { src: "/docs/desktop/tickets.webp", title: "Tickets linked to releases", body: "Jira and ServiceNow tickets linked to what shipped. Start a release straight from a ticket.", href: "/docs/releaseops", wide: false, focus: "center 30%" },
];

export function ProductBento() {
  return <ScreenGallery id="inside-v19-title" eyebrow="Inside V19" title="The real screens, not mockups" lead="From the desktop app and the web cockpit, shown with a sample workspace." tiles={HOME_TILES} />;
}

export const SECURITY_TILES: readonly ScreenTile[] = [
  { src: "/docs/cockpit/custom-roles.webp", title: "Custom roles that only remove", body: "A custom role starts from a built-in one and can never grant more than it.", href: "/docs/permissions-model", wide: true, focus: "center 20%" },
  { src: "/docs/cockpit/audit-security.webp", title: "Audit and security events", body: "Who acted, what was decided and what happened.", href: "/docs/audit-logs", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/policy-requests.webp", title: "Two-person policy changes", body: "One admin requests, a different one approves.", href: "/docs/approval-workflow", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/api-keys.webp", title: "Scoped, expiring API keys", body: "Keys carry only the scopes you choose and always expire.", href: "/docs/permissions-model", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/trust-tools.webp", title: "Trust tools", body: "Verify the audit log, replay a rule against the last 30 days and preview a change's impact.", href: "/docs/audit-logs", wide: false, focus: "center 20%" },
];

export function SecurityScreens() {
  return <ScreenGallery id="security-screens-title" eyebrow="In the product" title="The controls, on screen" lead="Where these boundaries show up in the cockpit. Sample workspace data." tiles={SECURITY_TILES} />;
}

export const CAPABILITY_TILES: readonly ScreenTile[] = [
  { src: "/docs/desktop/deployments.webp", title: "Prepare the playbook", body: "Steps, checks and approvals sit next to the deployment they gate.", href: "/docs/releaseops", wide: true, focus: "center 30%" },
  { src: "/docs/desktop/agent.webp", title: "Understand the change", body: "Ask about a repository; the agent reads it and explains before acting.", href: "/docs/ask-v19", wide: false, focus: "center 25%" },
  { src: "/docs/cockpit/governance.webp", title: "Expose risk and authority", body: "Policy limits and approvers, visible before anything runs.", href: "/docs/governance-approvals", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/checks.webp", title: "Guide, do not pretend", body: "Checks run in your CI and report back against the exact commit.", href: "/docs/releaseops", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/audit-security.webp", title: "Prove what happened", body: "Who acted, what was decided and what happened.", href: "/docs/audit-logs", wide: false, focus: "center 20%" },
];

export function CapabilityScreens() {
  return <ScreenGallery id="capability-screens-title" eyebrow="In the product" title="Each step, on screen" lead="The playbook above, as it appears in the desktop app and the cockpit. Sample workspace data." tiles={CAPABILITY_TILES} />;
}

export const OPERATE_TILES: readonly ScreenTile[] = [
  { src: "/docs/cockpit/services.webp", title: "Service catalog and scorecards", body: "Every service with its owner, health and release readiness in one place.", href: "/docs/releaseops", wide: true, focus: "center 20%" },
  { src: "/docs/cockpit/lifecycles.webp", title: "Release lifecycles", body: "Plan, validate, approve, deploy, verify and recover, with the checks on each stage.", href: "/docs/releaseops", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/variables.webp", title: "Variables and sets", body: "Configuration per environment, promoted with the release.", href: "/docs/releaseops", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/deployment-freeze.webp", title: "Change windows and freezes", body: "Deployments outside a window or during a freeze are refused.", href: "/docs/releaseops", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/runbooks.webp", title: "Runbooks", body: "Reviewed, versioned operational procedures the Agent can follow.", href: "/docs/releaseops", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/insights.webp", title: "Delivery insights", body: "Lead time, change failure rate and where releases get blocked.", href: "/docs/workspaces", wide: true, focus: "center 20%" },
  { src: "/docs/cockpit/delivery-health.webp", title: "Delivery health", body: "Which services ship smoothly and which keep getting stuck.", href: "/docs/workspaces", wide: false, focus: "center 20%" },
];
export function OperateScreens() {
  return <ScreenGallery id="operate-screens-title" eyebrow="Run releases at scale" title="The release desk, on screen" lead="Catalog, lifecycles, configuration, windows, runbooks and insights in the web cockpit. Sample workspace data." tiles={OPERATE_TILES} />;
}

export const DESKTOP_TILES: readonly ScreenTile[] = [
  { src: "/docs/desktop/home.webp", title: "Home", body: "What needs you today: approvals, releases and anything blocked.", href: "/docs/desktop-install", wide: true, focus: "center 15%" },
  { src: "/docs/desktop/agent.webp", title: "Agent", body: "Works freely in dev; merges, deploys and production wait for a person.", href: "/docs/agent-gateway", wide: false, focus: "center 15%" },
  { src: "/docs/desktop/deployments.webp", title: "Deployments", body: "Every gate in view before anything ships.", href: "/docs/releaseops", wide: false, focus: "center 15%" },
  { src: "/docs/desktop/repositories.webp", title: "Repositories", body: "Your local and connected repositories, reviewed in place.", href: "/docs/source-modes", wide: false, focus: "center 15%" },
  { src: "/docs/desktop/tickets.webp", title: "Tickets", body: "Jira and ServiceNow tickets kept in step with what shipped.", href: "/docs/integration-setup", wide: false, focus: "center 15%" },
];
export function DesktopScreens() {
  return <ScreenGallery id="desktop-screens-title" eyebrow="The desktop app" title="What you are installing" lead="The V19 desktop app on macOS, Windows and Linux, shown with a sample workspace." tiles={DESKTOP_TILES} />;
}

export const CONNECT_TILES: readonly ScreenTile[] = [
  { src: "/docs/cockpit/integrations.webp", title: "Integrations", body: "Connect source control, clouds, CI, tickets and alerts, each with its own scopes.", href: "/docs/integration-setup", wide: true, focus: "center 20%" },
  { src: "/docs/cockpit/webhooks.webp", title: "Signed webhooks", body: "Send release and gate events to your own systems, signed and retried.", href: "/docs/integration-setup", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/mcp-servers.webp", title: "MCP servers", body: "Give the Agent reviewed tools from your own MCP servers.", href: "/docs/mcp-tools", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/plugins.webp", title: "Plugins", body: "Extend V19 with reviewed plugins and a published manifest.", href: "/docs/plugins", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/agent-gateway.webp", title: "Agent gateway", body: "Bring your own agents; every action they request goes through the same policy and approvals.", href: "/docs/agent-gateway", wide: false, focus: "center 20%" },
];
export function ConnectScreens() {
  return <ScreenGallery id="connect-screens-title" eyebrow="In the product" title="Connections, on screen" lead="How integrations, webhooks, MCP servers and plugins look in the cockpit. Sample workspace data." tiles={CONNECT_TILES} />;
}

export const TRUST_TILES: readonly ScreenTile[] = [
  { src: "/docs/cockpit/members.webp", title: "Members and roles", body: "Who belongs to the workspace and what each role can do.", href: "/docs/members", wide: true, focus: "center 20%" },
  { src: "/docs/cockpit/governance.webp", title: "Governance policy", body: "Policy as code with two-person approval for changes.", href: "/docs/governance-approvals", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/audit-security.webp", title: "Audit and security events", body: "The record your SIEM can read through the audit API.", href: "/docs/audit-logs", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/api-keys.webp", title: "Scoped, expiring API keys", body: "Keys carry only the scopes you choose and always expire.", href: "/docs/api-keys", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/custom-roles.webp", title: "Custom roles that only remove", body: "A custom role can never grant more than the built-in role it starts from.", href: "/docs/permissions-model", wide: false, focus: "center 20%" },
];
export function TrustScreens() {
  return <ScreenGallery id="trust-screens-title" eyebrow="In the product" title="Where these controls live" lead="The pages a security reviewer will want to see. Sample workspace data." tiles={TRUST_TILES} />;
}

export const PLAN_TILES: readonly ScreenTile[] = [
  { src: "/docs/cockpit/usage-billing.webp", title: "Usage and billing", body: "Prepaid AI credits with the exact rate per model and the cost shown before each action.", href: "/docs/usage-billing", wide: true, focus: "center 20%" },
  { src: "/docs/cockpit/workspaces.webp", title: "Workspaces", body: "Free to start; invite your team when you are ready.", href: "/docs/workspaces", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/overview.webp", title: "Cockpit overview", body: "Releases, approvals and spend at a glance.", href: "/docs/getting-started", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/ai-agents.webp", title: "AI agents", body: "Choose which models your workspace may use.", href: "/docs/agent-gateway", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/settings.webp", title: "Workspace settings", body: "Budgets, providers and limits under your control.", href: "/docs/settings", wide: false, focus: "center 20%" },
];
export function PlanScreens() {
  return <ScreenGallery id="plan-screens-title" eyebrow="What you get" title="Everything included, on screen" lead="Every workspace gets the whole product. You prepay only for AI and, from July 2027, production services. Sample workspace data." tiles={PLAN_TILES} />;
}

export const FLOW_TILES: readonly ScreenTile[] = [
  { src: "/docs/desktop/agent.webp", title: "Ask the Agent", body: "Describe the change; the Agent plans it and explains why.", href: "/docs/agent-gateway", wide: true, focus: "center 15%" },
  { src: "/docs/desktop/saved-tasks.webp", title: "Review the plan", body: "Runbooks keep the exact proposal for review.", href: "/docs/approval-workflow", wide: false, focus: "center 15%" },
  { src: "/docs/desktop/deployments.webp", title: "Approve and deploy", body: "A person approves; every gate is checked before it ships.", href: "/docs/releaseops", wide: false, focus: "center 15%" },
  { src: "/docs/desktop/batches.webp", title: "Run many at once", body: "Batches apply the same reviewed change across repositories.", href: "/docs/releaseops", wide: false, focus: "center 15%" },
  { src: "/docs/desktop/apps-and-skills.webp", title: "Extend with skills", body: "Reviewed skills and apps the Agent can use.", href: "/docs/plugins", wide: false, focus: "center 15%" },
];
export function FlowScreens() {
  return <ScreenGallery id="flow-screens-title" eyebrow="In the desktop app" title="The council's work, on screen" lead="Where each step of the flow shows up in the V19 desktop app. Sample workspace data." tiles={FLOW_TILES} />;
}

export const COMPARE_TILES: readonly ScreenTile[] = [
  { src: "/docs/cockpit/checks.webp", title: "Checks on every stage", body: "Evidence your CI reports, decided by V19 rather than the pipeline.", href: "/docs/releaseops", wide: true, focus: "center 20%" },
  { src: "/docs/cockpit/policy-requests.webp", title: "Two-person policy", body: "A different admin approves every policy change.", href: "/docs/governance-approvals", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/agent-gateway.webp", title: "Agent gateway", body: "Any agent's actions pass the same policy and approvals.", href: "/docs/agent-gateway", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/deployment-freeze.webp", title: "Windows and freezes", body: "Deploys outside a window are refused, not just warned.", href: "/docs/releaseops", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/audit-security.webp", title: "Audit you can export", body: "Every decision and outcome, readable by your SIEM.", href: "/docs/audit-logs", wide: false, focus: "center 20%" },
];
export function CompareScreens() {
  return <ScreenGallery id="compare-screens-title" eyebrow="Evidence to inspect" title="What to look for, on screen" lead="The screens behind the questions above. Sample workspace data." tiles={COMPARE_TILES} />;
}

export const ENTERPRISE_TILES: readonly ScreenTile[] = [
  { src: "/docs/cockpit/members.webp", title: "Members, SSO and SCIM", body: "Company sign-in per workspace and directory provisioning; access ends when the directory says so.", href: "/docs/members", wide: true, focus: "center 20%" },
  { src: "/docs/cockpit/governance.webp", title: "Policy as code", body: "Limits and approvers, visible before anything runs.", href: "/docs/governance-approvals", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/audit-security.webp", title: "Audit for your SIEM", body: "A read-only API with every decision and outcome.", href: "/docs/audit-logs", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/api-keys.webp", title: "Scoped, expiring keys", body: "Only the scopes a key needs, never longer than 90 days.", href: "/docs/api-keys", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/trust-tools.webp", title: "Trust tools", body: "Verify the audit log and preview a rule before it applies.", href: "/docs/trust-tools", wide: false, focus: "center 20%" },
];
export function EnterpriseScreens() {
  return <ScreenGallery id="enterprise-screens-title" eyebrow="For your security review" title="The evidence, on screen" lead="Where each control lives in the cockpit, so you can inspect it yourself. Sample workspace data." tiles={ENTERPRISE_TILES} />;
}

export const GUIDE_TILES: readonly ScreenTile[] = [
  { src: "/docs/desktop/home.webp", title: "Your first release", body: "Install, sign in and send a complete deployment request for review.", href: "/docs/getting-started", wide: true, focus: "center 15%" },
  { src: "/docs/cockpit/lifecycles.webp", title: "Release operations", body: "Readiness, approval, validation and recovery in one model.", href: "/docs/releaseops", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/integrations.webp", title: "Connect your tools", body: "Source control, clouds, CI and tickets, each with its own scopes.", href: "/docs/integration-setup", wide: false, focus: "center 20%" },
  { src: "/docs/desktop/documentation.webp", title: "Docs in the app", body: "Every guide is also available inside the desktop app.", href: "/docs/desktop-install", wide: false, focus: "center 15%" },
  { src: "/docs/cockpit/variables.webp", title: "Roll back with confidence", body: "Configuration travels with the release, so recovery restores it too.", href: "/docs/rollback", wide: false, focus: "center 20%" },
];
export function GuideScreens() {
  return <ScreenGallery id="guide-screens-title" eyebrow="See it first" title="The guides, on screen" lead="What each guide walks you through, in the desktop app and the cockpit. Sample workspace data." tiles={GUIDE_TILES} />;
}

export const BELIEF_TILES: readonly ScreenTile[] = [
  { src: "/docs/desktop/agent.webp", title: "Human authority stays explicit", body: "The Agent proposes; a person decides before anything changes.", href: "/docs/approval-workflow", wide: true, focus: "center 15%" },
  { src: "/docs/cockpit/policy-requests.webp", title: "No one approves their own change", body: "A different admin approves every policy change.", href: "/docs/governance-approvals", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/checks.webp", title: "Evidence over claims", body: "Checks report against the exact commit that ships.", href: "/docs/releaseops", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/usage-billing.webp", title: "Costs you see first", body: "The price of each AI action, shown before it runs.", href: "/docs/usage-billing", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/audit-security.webp", title: "A record you can read", body: "Who acted, what was decided and what happened.", href: "/docs/audit-logs", wide: false, focus: "center 20%" },
];
export function BeliefScreens() {
  return <ScreenGallery id="belief-screens-title" eyebrow="In the product" title="What these beliefs look like" lead="Each belief above, as it shows up in V19. Sample workspace data." tiles={BELIEF_TILES} />;
}

export const DESIGN_TILES: readonly ScreenTile[] = [
  { src: "/docs/desktop/home.webp", title: "Hierarchy", body: "What needs you today comes first; everything else waits.", href: "/docs/surfaces", wide: true, focus: "center 15%" },
  { src: "/docs/desktop/deployments.webp", title: "Density", body: "Every gate visible without a second screen.", href: "/docs/surfaces", wide: false, focus: "center 15%" },
  { src: "/docs/desktop/repositories.webp", title: "Repetition", body: "The same lists, panels and actions in every view.", href: "/docs/surfaces", wide: false, focus: "center 15%" },
  { src: "/docs/desktop/settings.webp", title: "Restraint", body: "Settings that say what they do and nothing more.", href: "/docs/settings", wide: false, focus: "center 15%" },
  { src: "/docs/cockpit/overview.webp", title: "Honesty", body: "Unknown states are shown as unknown, never as healthy.", href: "/docs/surfaces", wide: false, focus: "center 20%" },
];
export function DesignScreens() {
  return <ScreenGallery id="design-screens-title" eyebrow="Applied" title="The principles, on screen" lead="How these rules shape the desktop app and the cockpit. Sample workspace data." tiles={DESIGN_TILES} />;
}

export const BUILD_TILES: readonly ScreenTile[] = [
  { src: "/docs/cockpit/lifecycles.webp", title: "State machines you can see", body: "Every release moves through named stages with checks on each.", href: "/docs/architecture", wide: true, focus: "center 20%" },
  { src: "/docs/cockpit/checks.webp", title: "Approval-gated deploys", body: "Nothing ships until the checks and a person say so.", href: "/docs/approval-workflow", wide: false, focus: "center 20%" },
  { src: "/docs/cockpit/audit-security.webp", title: "Audit as a feature", body: "The record is part of the product, not a log file.", href: "/docs/audit-logs", wide: false, focus: "center 20%" },
  { src: "/docs/desktop/batches.webp", title: "Capped batches", body: "Large changes are split and capped before they run.", href: "/docs/execution-plans", wide: false, focus: "center 15%" },
  { src: "/docs/cockpit/webhooks.webp", title: "Signed events", body: "Every outbound event is signed and retried.", href: "/docs/integration-setup", wide: false, focus: "center 20%" },
];
export function BuildScreens() {
  return <ScreenGallery id="build-screens-title" eyebrow="Practice, shipped" title="The handbook, on screen" lead="Where these engineering practices show up in the product. Sample workspace data." tiles={BUILD_TILES} />;
}
