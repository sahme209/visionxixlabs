import type { LucideIcon } from "lucide-react";
import { Home, ShieldCheck, Bot, Plug, CreditCard, Users, Settings, ScrollText, BookOpen, LayoutGrid, Workflow, LineChart, SlidersHorizontal, ListChecks, Boxes, Webhook, Import, Activity, Building2, GitCompareArrows, Ticket, Server, Code2, KeyRound, Cpu, HeartPulse, ToggleRight, Siren, LockKeyhole, CalendarClock, ListOrdered } from "lucide-react";

/**
 * Single source of truth for the V19 cockpit navigation. The sidebar, the
 * ⌘K command menu and the "g then letter" go-to shortcuts all read this list,
 * so a destination can never appear in one place and be missing in another.
 * `goKey` letters must stay unique (enforced by cockpitCommandMenu tests).
 */
export type CockpitNavItem = { href: string; label: string; icon: LucideIcon; goKey?: string; keywords?: string };
export type CockpitNavGroup = { label: string; items: CockpitNavItem[] };

/**
 * Grouped in the order a workspace is used: deliver changes under your rules, build and run code and
 * agents, prove what happened to an auditor, connect your tools, and run the organization.
 */
export const COCKPIT_NAV_GROUPS: CockpitNavGroup[] = [
  { label: "Delivery", items: [
    { href: "/control", label: "Overview", icon: Home, goKey: "o", keywords: "home dashboard first deploy setup guide onboarding" },
    { href: "/control/runs", label: "Runs", icon: Activity, goKey: "r", keywords: "pipeline deployments history run map who is deploying lane queue lock one at a time concurrent timeline" },
    { href: "/control/governance", label: "Governance", icon: ShieldCheck, goKey: "g", keywords: "approvals policy environments freeze" },
    { href: "/control/tickets", label: "Tickets", icon: Ticket, goKey: "t", keywords: "issues jira linear release draft change tickets change requests v19 approve" },
    { href: "/control/on-call", label: "On-call", icon: Siren, keywords: "pager paging rotation schedule escalation incident opsgenie pagerduty acknowledge override" },
    { href: "/control/changes", label: "Changes", icon: GitCompareArrows, goKey: "c", keywords: "change tickets diff" },
    { href: "/control/flags", label: "Flags", icon: ToggleRight, keywords: "feature flags openfeature ofrep toggles rollout launchdarkly unleash" },
    { href: "/control/checks", label: "Checks", icon: ListChecks, goKey: "k", keywords: "controls gates verification" },
    { href: "/control/variables", label: "Variables", icon: SlidersHorizontal, goKey: "v", keywords: "configuration settings values" },
    { href: "/control/secrets", label: "Secrets", icon: LockKeyhole, keywords: "secrets vault rotation credentials passwords api keys doppler 1password aws secrets manager versions" },
    { href: "/control/services", label: "Services", icon: Boxes, goKey: "s", keywords: "catalog components" },
    { href: "/control/processes", label: "Deploy processes", icon: ListOrdered, keywords: "deploy process steps octopus harness pipeline stages parallel rolling manual intervention step templates output variables" },
    { href: "/control/runbooks", label: "Runbooks", icon: BookOpen, goKey: "b", keywords: "saved tasks automation" },
    { href: "/control/tenants", label: "Tenants", icon: Building2, keywords: "customers multi tenant" },
  ] },
  { label: "Build and run", items: [
    { href: "/control/code", label: "Code", icon: Code2, keywords: "repositories pull requests github review approve merge diff checks merge-check forgejo v19 code git" },
    { href: "/control/runners", label: "Runners", icon: Cpu, keywords: "ci tests runner actions build own server v19/tests speed" },
    { href: "/control/hosting", label: "Hosting", icon: Server, keywords: "servers self host oracle docker domains tls" },
    { href: "/control/batch", label: "Batch flows", icon: CalendarClock, keywords: "v19 batch flows jobs schedule cron etl backfill sla retry run on v19" },
    { href: "/control/watch", label: "Watch", icon: HeartPulse, keywords: "v19 watch release health uptime http checks status page rollback monitoring latency errors" },
    { href: "/control/ai-agents", label: "AI & Agents", icon: Bot, goKey: "a", keywords: "models agents ai" },
    { href: "/control/agent-gateway", label: "Agent gateway", icon: Bot, keywords: "agent requests approvals mcp" },
  ] },
  { label: "Evidence", items: [
    { href: "/control/audit-security", label: "Audit & Security", icon: ScrollText, goKey: "l", keywords: "audit log evidence regulator pack sox dora soc auditor room access review streams retention" },
    { href: "/control/insights", label: "Insights", icon: LineChart, goKey: "i", keywords: "dora metrics charts delivery error budgets" },
    { href: "/control/trust-tools", label: "Trust tools", icon: ShieldCheck, keywords: "vendor questionnaire security" },
  ] },
  { label: "Connect", items: [
    { href: "/control/integrations", label: "Integrations", icon: Plug, goKey: "n", keywords: "connections providers github aws" },
    { href: "/control/plugins", label: "Apps & Skills", icon: LayoutGrid, goKey: "p", keywords: "plugins mcp skills" },
    { href: "/control/airflow", label: "Airflow & schedulers", icon: Workflow, keywords: "airflow dags batches control-m databricks prefect dagster argo schedulers" },
    { href: "/control/import", label: "Import", icon: Import, keywords: "harness octopus migrate" },
    { href: "/control/api-keys", label: "API keys", icon: Settings, keywords: "tokens credentials" },
    { href: "/control/webhooks", label: "Webhooks", icon: Webhook, keywords: "events notifications" },
  ] },
  { label: "Organization", items: [
    { href: "/control/members", label: "Members", icon: Users, goKey: "m", keywords: "people roles invite team" },
    { href: "/control/access", label: "Privileged access", icon: KeyRound, goKey: "j", keywords: "just in time elevation break glass access review certify revoke pam" },
    { href: "/control/usage-billing", label: "Usage & billing", icon: CreditCard, goKey: "u", keywords: "credits invoices plan payment" },
    { href: "/control/settings", label: "Settings & sessions", icon: Settings, goKey: "e", keywords: "preferences sessions devices sign out" },
    { href: "/account/help", label: "Help", icon: BookOpen, goKey: "h", keywords: "support docs contact" },
  ] },
];

export const COCKPIT_NAV_ITEMS: CockpitNavItem[] = COCKPIT_NAV_GROUPS.flatMap(group => group.items);

/**
 * The tab row under the cockpit's top bar: the destinations people use every day, in this order,
 * with Settings last (like a repository's Settings tab). Everything else stays one click away in
 * the ☰ menu, and an open page that is not a tab shows as an extra tab so you always see where you are.
 */
export const COCKPIT_TAB_HREFS = [
  "/control", "/control/runs", "/control/governance", "/control/tickets", "/control/changes",
  "/control/code", "/control/insights", "/control/services", "/control/integrations", "/control/settings",
] as const;

/** Shorter tab names where the menu label is long. */
const TAB_LABELS: Record<string, string> = { "/control/settings": "Settings" };

export const COCKPIT_TABS: CockpitNavItem[] = COCKPIT_TAB_HREFS.map(href => {
  const item = COCKPIT_NAV_ITEMS.find(entry => entry.href === href);
  if (!item) throw new Error(`Cockpit tab ${href} is missing from COCKPIT_NAV_GROUPS`);
  return { ...item, label: TAB_LABELS[href] ?? item.label };
});

/** True when `pathname` is `href` or a page under it (Overview matches only itself). */
export function cockpitPathActive(pathname: string, href: string): boolean {
  if (href === "/control") return pathname === href;
  const under = (base: string) => pathname === base || pathname.startsWith(`${base}/`);
  // GitHub pull requests open under /control/pulls but belong to Code.
  return under(href) || (href === "/control/code" && under("/control/pulls"));
}
