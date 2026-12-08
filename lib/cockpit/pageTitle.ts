import { COCKPIT_NAV_ITEMS } from "@/components/cockpit/cockpitNavigation";

/**
 * The browser-tab title for a cockpit page ("Members · V19"), so tabs, history and bookmarks
 * name the page instead of repeating the site tagline. Pages that export their own metadata
 * still win; this is the default the cockpit layout gives every other page.
 */
const EXTRA_LABELS: Record<string, string> = {
  "/control/ai-agents/calls": "AI calls",
  "/control/code/board": "Code board",
  "/control/code/search": "Code search",
  "/control/connection-return": "Connecting",
  "/control/desktop": "Desktop app",
  "/control/first-deploy": "Your first deploy",
  "/control/hosting/new": "New app",
  "/control/integrations/forgejo": "Forgejo",
  "/control/integrations/gitlab": "GitLab",
  "/control/mcp": "MCP servers",
  "/control/plans": "Plans",
  "/control/releases": "Release",
  "/control/releases/record": "Release record",
  "/control/setup": "Set up V19",
  "/control/pulls": "Pull requests",
  "/control/usage-billing/automatic-top-up": "Automatic top-up",
  "/control/workspaces": "Workspaces",
};

export function cockpitPageLabel(path: string | null | undefined): string {
  const pathname = (path ?? "/control").split(/[?#]/)[0].replace(/\/+$/, "") || "/control";
  const known: Array<[string, string]> = [...Object.entries(EXTRA_LABELS), ...COCKPIT_NAV_ITEMS.map(i => [i.href, i.label] as [string, string])];
  let best: [string, string] | null = null;
  for (const [href, label] of known) {
    const matches = pathname === href || (href !== "/control" && pathname.startsWith(href + "/"));
    if (matches && (!best || href.length > best[0].length)) best = [href, label];
  }
  return best ? best[1] : pathname === "/control" ? "Overview" : "Cockpit";
}

export function cockpitPageTitle(path: string | null | undefined): string {
  return `${cockpitPageLabel(path)} · V19`;
}
