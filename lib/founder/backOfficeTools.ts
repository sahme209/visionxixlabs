/**
 * The older admin tools, listed for the founder console so there is one place to start. Each entry
 * says in plain words what the page is for. All of them use the same founder-only sign-in check.
 */
export interface BackOfficeTool { href: string; title: string; what: string }
export interface BackOfficeGroup { title: string; tools: BackOfficeTool[] }

export const BACK_OFFICE_TOOLS: readonly BackOfficeGroup[] = [
  { title: "Customers and sales", tools: [
    { href: "/admin/leads", title: "Leads", what: "Every contact request and website lead, with search and status." },
    { href: "/admin/enterprise-dashboard", title: "Sales signals", what: "Cloud operator leads with deal signals, a light sales tracker." },
    { href: "/admin/plan-debug", title: "Plan and Stripe lookup", what: "Follow one workspace's plan through its Stripe events when billing looks wrong." },
  ] },
  { title: "Money", tools: [
    { href: "/admin/profitability", title: "Profitability", what: "Gross margin per workspace for this month's usage." },
    { href: "/admin/billing-alerts", title: "Budget alerts", what: "Workspaces that crossed 70, 90 or 100% of their AI budget." },
  ] },
  { title: "Product and platform", tools: [
    { href: "/admin/status", title: "Status page incidents", what: "Open, update and resolve incidents customers see on the status page." },
    { href: "/admin/flags", title: "Feature flags", what: "Turn features on or off for one workspace." },
    { href: "/admin/github-app", title: "GitHub App", what: "Set up and check the V19 GitHub App." },
    { href: "/admin/self-diagnostic", title: "Self-check", what: "A local health check of the agent loop; useful after each deploy." },
    { href: "/admin/cron-health", title: "Scheduled jobs", what: "Recent runs of scheduled jobs on the server that answered the page." },
  ] },
  { title: "Agents and marketing", tools: [
    { href: "/admin/workforce-audit", title: "Agent workforce", what: "Every AI engineer, customer-facing and internal, with gaps and duplicates." },
    { href: "/admin/charters", title: "Agent charters", what: "What each workspace allows its agents to do on their own." },
    { href: "/admin/eval-runs", title: "AI coding tests", what: "Results of the AI coding test suite, run by run." },
    { href: "/admin/marketing", title: "Marketing", what: "V19's own LinkedIn and X posts, drafted by agents." },
    { href: "/admin/growth", title: "Growth automation", what: "V19's internal growth automations." },
  ] },
];
