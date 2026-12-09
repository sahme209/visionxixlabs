/** Cockpit pages the V19 AI helper may offer to open (one list for the panel and the route). */
import { COCKPIT_NAV_ITEMS } from "@/components/cockpit/cockpitNavigation";
import type { HelperPage } from "./helperKernel";

/** What each main cockpit page is for, in a sentence (the helper's "what can I do here" answer and the model's page hint). */
const PURPOSE: Record<string, string> = {
  "/control": "See your workspace at a glance and follow the setup guide to your first deploy",
  "/control/runs": "See every pipeline and deployment run, who is deploying and what is queued",
  "/control/governance": "Set approval rules, environments, change windows and freezes",
  "/control/tickets": "Raise, approve and track change tickets and linked issues",
  "/control/on-call": "Set up on-call rotations, escalation and paging, and see how noisy pages are",
  "/control/changes": "Review production changes, including ones made outside V19",
  "/control/flags": "Manage feature flags and their rollouts",
  "/control/checks": "Manage the checks and gates a release must pass",
  "/control/variables": "Manage configuration values per environment",
  "/control/secrets": "Store and rotate secrets, with every version kept",
  "/control/services": "Keep the catalog of your services and components",
  "/control/runbooks": "Save reusable tasks the Agent and your team can run",
  "/control/code": "Review pull requests, their checks and the V19 merge check, and merge",
  "/control/runners": "Run your tests on V19 Runner servers and see their results",
  "/control/hosting": "Host apps on your own servers with V19 Hosting: deploys, domains and logs",
  "/control/watch": "Watch release health with HTTPS checks tied to the release that was live, and set up the production guard",
  "/control/ai-agents": "Choose the Agent's models and turn its abilities on or off",
  "/control/agent-gateway": "Approve or reject what AI agents ask to do",
  "/control/audit-security": "Read the audit log, export evidence packs and run access reviews",
  "/control/insights": "See delivery metrics such as DORA numbers and error budgets",
  "/control/integrations": "Connect GitHub, your clouds and other tools",
  "/control/members": "Invite people and manage their roles",
  "/control/access": "Grant just-in-time access and run access reviews",
  "/control/usage-billing": "See usage, buy AI credits and manage invoices",
};

export const COCKPIT_HELPER_PAGES: HelperPage[] = COCKPIT_NAV_ITEMS.map(item => ({
  id: item.href,
  label: item.label,
  ...(PURPOSE[item.href] ? { hint: PURPOSE[item.href] } : item.keywords ? { hint: item.keywords.split(" ").slice(0, 6).join(" ") } : {}),
}));

/** The listed page for a cockpit path: the longest listed href the path starts with. */
export function cockpitHelperPage(pathname: string): HelperPage {
  const match = COCKPIT_HELPER_PAGES
    .filter(p => pathname === p.id || pathname.startsWith(`${p.id}/`))
    .sort((a, b) => b.id.length - a.id.length)[0];
  return match ?? { id: pathname, label: "this page" };
}
