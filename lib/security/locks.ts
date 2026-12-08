/**
 * Locks: the workspace's security settings read as a row of locks, closed or open, with the ones worth
 * closing next ranked by how much they protect. It replaces reading seven separate panels to work out
 * what is on. Pure: no I/O. Every fact may be null when it couldn't be read, and an unread lock is shown
 * as unknown, never as closed. Drawn by components/cockpit/SecurityLocks.tsx.
 */

export type LockState = "on" | "partial" | "off" | "unknown";
export type LockId = "company_sign_in" | "two_step" | "alert_emails" | "session_limits" | "time_limited_access" | "access_reviews" | "audit_copy" | "email_domains" | "network" | "provisioning";

export interface LockFacts {
  /** none = no company sign-in connected; connected = people may use it; enforced = they must. */
  sso: "none" | "connected" | "enforced" | null;
  /** SCIM provisioning verdict, when a directory is connected; "none" when it isn't. */
  scim: "none" | "ok" | "attention" | null;
  requireTwoStep: boolean | null;
  sessionLimit: boolean | null;
  network: "off" | "monitor" | "enforce" | null;
  alertEmails: boolean | null;
  emailDomains: boolean | null;
  timeLimitedAccess: boolean | null;
  accessReviews: boolean | null;
  auditCopy: boolean | null;
}

export interface Lock {
  id: LockId; label: string; state: LockState; weight: number;
  /** What it stops, in one plain sentence. */
  why: string;
  /** What "on" means here, or what is missing. */
  status: string;
  /** The one step that closes it. */
  next: string;
  /** Where that step is: a section of Settings → Security or another cockpit page. */
  href: string;
}

export interface LocksScene { locks: Lock[]; closed: number; total: number; next: Lock[]; headline: string; sub: string }

const SEC = "/control/settings?section=security";

function state(v: boolean | null): LockState { return v === null ? "unknown" : v ? "on" : "off"; }

export function buildLocks(f: LockFacts): LocksScene {
  const locks: Lock[] = [
    { id: "company_sign_in", label: "Company sign-in", weight: 10, href: `${SEC}#company-sign-in-heading`,
      state: f.sso === null ? "unknown" : f.sso === "enforced" ? "on" : f.sso === "connected" ? "partial" : "off",
      why: "Leavers lose access the moment IT turns off their company account.",
      status: f.sso === "enforced" ? "Required for everyone" : f.sso === "connected" ? "Connected, but passwords still work" : "Not connected",
      next: f.sso === "connected" ? "Require company sign-in" : "Connect your identity provider" },
    { id: "two_step", label: "Two-step sign-in", weight: 9, href: `${SEC}#session-policy-heading`, state: state(f.requireTwoStep),
      why: "A stolen password alone can't open the workspace.",
      status: f.requireTwoStep ? "Required for password sign-ins" : "Optional", next: "Require two-step sign-in" },
    { id: "alert_emails", label: "Security alert emails", weight: 8, href: `${SEC}#security-alerts`, state: state(f.alertEmails),
      why: "Owners and admins hear about sensitive changes within minutes.",
      status: f.alertEmails ? "Owners and admins are emailed" : "Switched off", next: "Turn alert emails back on" },
    { id: "provisioning", label: "Directory sync", weight: 7, href: `${SEC}#company-sign-in-heading`,
      state: f.scim === null ? "unknown" : f.scim === "ok" ? "on" : f.scim === "attention" ? "partial" : "off",
      why: "People join and leave V19 when your directory says so, with no one to remember.",
      status: f.scim === "ok" ? "Syncing" : f.scim === "attention" ? "Needs attention" : "Not connected", next: f.scim === "attention" ? "Fix directory sync" : "Connect SCIM provisioning" },
    { id: "session_limits", label: "Session limits", weight: 6, href: `${SEC}#session-policy-heading`, state: state(f.sessionLimit),
      why: "A laptop left signed in stops working after a set time.",
      status: f.sessionLimit ? "Sessions end on a limit" : "Default 30 days", next: "Set a session limit" },
    { id: "time_limited_access", label: "Time-limited admin", weight: 6, href: "/control/access?tab=policy", state: state(f.timeLimitedAccess),
      why: "Higher roles are lent for hours and taken back, instead of held forever.",
      status: f.timeLimitedAccess ? "On" : "Off", next: "Turn on time-limited access" },
    { id: "access_reviews", label: "Recurring access reviews", weight: 5, href: "/control/access?tab=reviews", state: state(f.accessReviews),
      why: "Every quarter someone confirms who should still be here.",
      status: f.accessReviews ? "Scheduled" : "Not scheduled", next: "Schedule access reviews" },
    { id: "audit_copy", label: "Audit copy outside V19", weight: 5, href: "/control/audit-security#audit-streams-heading", state: state(f.auditCopy),
      why: "Your audit trail survives even if V19 doesn't.",
      status: f.auditCopy ? "Streaming to your own system" : "Kept in V19 only", next: "Stream the audit log" },
    { id: "email_domains", label: "Allowed email domains", weight: 4, href: "/control/members#email-domains", state: state(f.emailDomains),
      why: "Invitations can't go to a personal or mistyped address.",
      status: f.emailDomains ? "Invitations limited to your domains" : "Any address", next: "Limit invitations to your domains" },
    { id: "network", label: "Network allow list", weight: 4, href: `${SEC}#network-policy-heading`,
      state: f.network === null ? "unknown" : f.network === "enforce" ? "on" : f.network === "monitor" ? "partial" : "off",
      why: "Only your offices and VPN can reach the workspace.",
      status: f.network === "enforce" ? "Enforced" : f.network === "monitor" ? "Watching, not blocking" : "Any address", next: f.network === "monitor" ? "Start enforcing the allow list" : "Add your office and VPN ranges" },
  ];
  // Directory sync only matters once company sign-in is connected; without it, it isn't a lock to close yet.
  const shown = f.sso === "connected" || f.sso === "enforced" ? locks : locks.filter((l) => l.id !== "provisioning");
  const closed = shown.filter((l) => l.state === "on").length;
  // Something switched off that is on by default (alert emails) comes first, then by weight; half-closed before open.
  const next = shown.filter((l) => l.state === "off" || l.state === "partial")
    .sort((a, b) => (b.id === "alert_emails" ? 1 : 0) - (a.id === "alert_emails" ? 1 : 0) || b.weight - a.weight || (a.state === "partial" ? -1 : 0) - (b.state === "partial" ? -1 : 0))
    .slice(0, 3);
  const unknown = shown.filter((l) => l.state === "unknown").length;
  const headline = closed === shown.length ? "Every lock is closed" : `${closed} of ${shown.length} locks are closed`;
  const sub = next.length === 0
    ? (unknown > 0 ? `${unknown} couldn't be read just now. Refresh to check again.` : "Nothing needs you here.")
    : `Close ${next[0].label.toLowerCase()} next: ${next[0].why.charAt(0).toLowerCase()}${next[0].why.slice(1)}`;
  return { locks: shown, closed, total: shown.length, next, headline, sub };
}
