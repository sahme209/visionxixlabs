/**
 * Workspace health in one place: one line per enterprise check an owner or admin would otherwise have to
 * visit page by page (company sign-in, privileged access, custom roles, approvers, audit trail, webhooks,
 * API keys, desktop sessions, people who left, security alerts). Pure: no I/O. Drawn by components/cockpit/WorkspaceHealth.tsx at the top of
 * cockpit Audit & security; each area's own rules stay in its own kernel, this only counts what they say.
 *
 * Honesty rules:
 *   - An area whose facts couldn't be read is "Not known right now" and listed apart, never "clear".
 *   - The overall line is never "all clear" while any area is unknown.
 *   - Counts come from the area's own findings; nothing is re-judged here.
 */

export type WhsAreaId = "sign_in" | "privileged_access" | "custom_roles" | "approvers" | "audit_trail" | "webhooks" | "api_keys" | "desktop_sessions" | "left_behind" | "security_alerts";
export type WhsTone = "ok" | "wait" | "bad" | "unknown";

/** The shape every area's scene shares. `null` means the facts couldn't be read. */
export interface WhsScene { tone: "ok" | "wait" | "bad"; headline: string; needs: ReadonlyArray<{ tone: "bad" | "wait" }> }

export interface WhsInput {
  sign_in: WhsScene | null;
  privileged_access: WhsScene | null;
  custom_roles: WhsScene | null;
  approvers: WhsScene | null;
  audit_trail: WhsScene | null;
  webhooks: WhsScene | null;
  api_keys: WhsScene | null;
  desktop_sessions: WhsScene | null;
  left_behind: WhsScene | null;
  /** Unchecked security alerts in the alert window, or null when unread. */
  security_alerts: { total: number; high: number } | null;
}

export interface WhsLine { id: WhsAreaId; label: string; tone: WhsTone; headline: string; bad: number; wait: number; href: string }

export interface WorkspaceHealthScene { tone: WhsTone; headline: string; sub: string; lines: WhsLine[]; unknown: string[] }

/**
 * Each area's page. `href` opens its health card, which only shows while there is something to look at;
 * `quiet` opens the same page at a section that is always there.
 */
export const AREAS: ReadonlyArray<{ id: WhsAreaId; label: string; href: string; quiet: string }> = [
  { id: "sign_in", label: "Company sign-in", href: "/control/settings?section=security#company-sign-in-health", quiet: "/control/settings?section=security#company-sign-in-heading" },
  { id: "privileged_access", label: "Privileged access", href: "/control/access#privileged-access-health", quiet: "/control/access" },
  { id: "custom_roles", label: "Custom roles", href: "/control/members#custom-role-health", quiet: "/control/members#custom-roles-heading" },
  { id: "approvers", label: "Approvers", href: "/control/governance#approver-coverage", quiet: "/control/governance#approver-groups-heading" },
  { id: "audit_trail", label: "Audit trail", href: "#audit-trail-health", quiet: "#audit-events-heading" },
  { id: "webhooks", label: "Webhooks", href: "/control/webhooks#webhook-health", quiet: "/control/webhooks" },
  { id: "api_keys", label: "API keys", href: "/control/api-keys", quiet: "/control/api-keys" },
  // The session health card is drawn after the panel loads, so link its heading, which is there at once and opens the tab.
  { id: "desktop_sessions", label: "Desktop sessions", href: "#organization-sessions-heading", quiet: "#organization-sessions-heading" },
  { id: "left_behind", label: "People who left", href: "/control/members#left-behind", quiet: "/control/members" },
  { id: "security_alerts", label: "Security alerts", href: "/control/settings?section=security#security-alerts", quiet: "/control/settings?section=security#security-alerts" },
];

/** The cockpit page a line opens: anchors on Audit & security itself are made absolute for links from elsewhere (the desktop app). */
export const AUDIT_SECURITY_PATH = "/control/audit-security";
export function cockpitPath(href: string): string {
  return href.startsWith("#") ? `${AUDIT_SECURITY_PATH}${href}` : href;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function sceneLine(id: WhsAreaId, label: string, href: string, quiet: string, s: WhsScene | null): WhsLine {
  if (!s) return { id, label, href: quiet, tone: "unknown", headline: "Not known right now", bad: 0, wait: 0 };
  const bad = s.needs.filter((n) => n.tone === "bad").length;
  const wait = s.needs.filter((n) => n.tone === "wait").length;
  return { id, label, href: s.tone === "ok" ? quiet : href, tone: s.tone, headline: s.headline, bad, wait };
}

function alertsLine(label: string, href: string, a: WhsInput["security_alerts"]): WhsLine {
  if (!a) return { id: "security_alerts", label, href, tone: "unknown", headline: "Not known right now", bad: 0, wait: 0 };
  if (a.total <= 0) return { id: "security_alerts", label, href, tone: "ok", headline: "Every security alert has been checked", bad: 0, wait: 0 };
  const rest = a.total - a.high;
  return {
    id: "security_alerts", label, href,
    tone: a.high > 0 ? "bad" : "wait",
    headline: `${plural(a.total, "security alert")} not checked yet${a.high ? `, ${a.high} high` : ""}`,
    bad: a.high, wait: rest,
  };
}

const RANK: Record<WhsTone, number> = { bad: 0, wait: 1, unknown: 2, ok: 3 };

export function workspaceHealth(input: WhsInput): WorkspaceHealthScene {
  const lines = AREAS.map(({ id, label, href, quiet }) => (id === "security_alerts" ? alertsLine(label, href, input.security_alerts) : sceneLine(id, label, href, quiet, input[id])));
  // Most urgent first; the fixed area order breaks ties so the list doesn't jump around.
  const order = new Map(AREAS.map((a, i) => [a.id, i]));
  lines.sort((a, b) => RANK[a.tone] - RANK[b.tone] || (order.get(a.id)! - order.get(b.id)!));

  const bad = lines.filter((l) => l.tone === "bad");
  const wait = lines.filter((l) => l.tone === "wait");
  const unknown = lines.filter((l) => l.tone === "unknown").map((l) => l.label);
  const clear = lines.length - bad.length - wait.length - unknown.length;

  const tone: WhsTone = bad.length ? "bad" : wait.length ? "wait" : unknown.length ? "unknown" : "ok";
  const headline = bad.length || wait.length
    ? [bad.length ? `${plural(bad.length, "area")} need${bad.length === 1 ? "s" : ""} you now` : "", wait.length ? `${plural(wait.length, "area")} worth a look` : ""].filter(Boolean).join(", ")
    : unknown.length ? `No problems found, but ${plural(unknown.length, "check")} couldn't be read` : "Every workspace check is clear";
  const sub = [
    `${clear} of ${lines.length} clear.`,
    unknown.length ? `Not known right now: ${unknown.join(", ")}. V19 never counts an unread check as clear.` : "",
  ].filter(Boolean).join(" ");
  return { tone, headline, sub, lines, unknown };
}
