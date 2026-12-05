/**
 * Just-in-time privileged access (pure kernel, no I/O).
 *
 * A member asks for a higher built-in role for a limited time, with a reason. Another owner or admin
 * approves it (never the requester), and the role applies to that person's interactive sessions until
 * the grant ends. Nothing about the membership row changes: the elevated role is read from the active
 * grant at request time, so expiry needs no job to run and a failed lookup simply means no elevation.
 * Break-glass, when the workspace allows it, activates at once for a short time and must be reviewed
 * afterwards. API keys never inherit an elevation.
 */

export const ELEVATABLE_ROLES = ["admin", "operator", "security_reviewer", "finance_viewer"] as const;
export type ElevatableRole = (typeof ELEVATABLE_ROLES)[number];

export const GRANT_STATUSES = ["pending", "active", "denied", "cancelled", "expired", "revoked", "lapsed"] as const;
export type GrantStatus = (typeof GRANT_STATUSES)[number];

/** A pending request nobody decided within this long lapses. */
export const PENDING_LAPSE_MS = 24 * 60 * 60 * 1000;
/** Break-glass grants are capped at this length whatever the policy allows. */
export const BREAK_GLASS_MAX_MINUTES = 60;
export const MIN_MINUTES = 15;
export const POLICY_MAX_MINUTES = 24 * 60;

export interface PrivilegedAccessPolicyView {
  enabled: boolean;
  /** Longest grant an approver can give, in minutes. */
  maxMinutes: number;
  /** Roles a member may ask for. */
  allowedRoles: ElevatableRole[];
  /** Whether a member may activate break-glass access without an approver. */
  breakGlass: boolean;
  /** Whether a ticket reference is required on every request. */
  requireTicket: boolean;
}

export const DEFAULT_POLICY: PrivilegedAccessPolicyView = { enabled: false, maxMinutes: 240, allowedRoles: ["operator", "security_reviewer", "finance_viewer"], breakGlass: false, requireTicket: false };

/** Rough authority order, used only to refuse asking for a role that is not higher than the one held. */
const RANK: Record<string, number> = { read_only: 0, finance_viewer: 1, security_reviewer: 1, operator: 2, admin: 3, owner: 4 };

export function isElevatableRole(value: unknown): value is ElevatableRole {
  return typeof value === "string" && (ELEVATABLE_ROLES as readonly string[]).includes(value);
}

export type PolicyCheck = { ok: true; policy: PrivilegedAccessPolicyView } | { ok: false; error: "invalid_max_minutes" | "invalid_roles" };

export function normalizePolicy(input: Partial<PrivilegedAccessPolicyView>): PolicyCheck {
  const maxMinutes = input.maxMinutes ?? DEFAULT_POLICY.maxMinutes;
  if (!Number.isInteger(maxMinutes) || maxMinutes < MIN_MINUTES || maxMinutes > POLICY_MAX_MINUTES) return { ok: false, error: "invalid_max_minutes" };
  const roles = input.allowedRoles ?? DEFAULT_POLICY.allowedRoles;
  if (!Array.isArray(roles) || roles.length === 0 || !roles.every(isElevatableRole)) return { ok: false, error: "invalid_roles" };
  return { ok: true, policy: { enabled: Boolean(input.enabled), maxMinutes, allowedRoles: ELEVATABLE_ROLES.filter((r) => roles.includes(r)), breakGlass: Boolean(input.breakGlass), requireTicket: Boolean(input.requireTicket) } };
}

export interface ElevationRequestInput { role: unknown; minutes: unknown; reason: unknown; ticket?: unknown; breakGlass?: unknown }

export type RequestDecision =
  | { ok: true; role: ElevatableRole; minutes: number; reason: string; ticket: string | null; breakGlass: boolean }
  | { ok: false; error: "privileged_access_disabled" | "role_not_allowed" | "role_not_higher" | "invalid_duration" | "reason_required" | "ticket_required" | "break_glass_disabled" | "already_privileged" };

/** Validates a member's request against the workspace policy and the role they hold now. */
export function decideElevationRequest(policy: PrivilegedAccessPolicyView, currentRole: string, input: ElevationRequestInput): RequestDecision {
  if (!policy.enabled) return { ok: false, error: "privileged_access_disabled" };
  if (currentRole === "owner" || currentRole === "admin") return { ok: false, error: "already_privileged" };
  if (!isElevatableRole(input.role) || !policy.allowedRoles.includes(input.role)) return { ok: false, error: "role_not_allowed" };
  if ((RANK[input.role] ?? 0) <= (RANK[currentRole] ?? 0)) return { ok: false, error: "role_not_higher" };
  const breakGlass = input.breakGlass === true;
  if (breakGlass && !policy.breakGlass) return { ok: false, error: "break_glass_disabled" };
  const cap = breakGlass ? Math.min(BREAK_GLASS_MAX_MINUTES, policy.maxMinutes) : policy.maxMinutes;
  const minutes = typeof input.minutes === "number" ? input.minutes : Number.NaN;
  if (!Number.isInteger(minutes) || minutes < MIN_MINUTES || minutes > cap) return { ok: false, error: "invalid_duration" };
  const reason = typeof input.reason === "string" ? input.reason.trim().replace(/\s+/g, " ") : "";
  if (reason.length < 10 || reason.length > 500) return { ok: false, error: "reason_required" };
  const ticket = typeof input.ticket === "string" && input.ticket.trim() ? input.ticket.trim().slice(0, 120) : null;
  if (policy.requireTicket && !ticket) return { ok: false, error: "ticket_required" };
  return { ok: true, role: input.role, minutes, reason, ticket, breakGlass };
}

export interface GrantLike {
  status: string;
  userId: string;
  role: string;
  breakGlass: boolean;
  requestedAt: Date;
  expiresAt: Date | null;
}

/** The status a stored grant really has now: an active grant past its end is expired, an old request lapsed. */
export function effectiveStatus(g: Pick<GrantLike, "status" | "requestedAt" | "expiresAt">, now: Date): GrantStatus {
  if (g.status === "active" && g.expiresAt && g.expiresAt.getTime() <= now.getTime()) return "expired";
  if (g.status === "pending" && now.getTime() - g.requestedAt.getTime() >= PENDING_LAPSE_MS) return "lapsed";
  return (GRANT_STATUSES as readonly string[]).includes(g.status) ? (g.status as GrantStatus) : "revoked";
}

export type DecisionCheck = { ok: true } | { ok: false; error: "not_pending" | "self_approval_refused" | "approver_not_admin" | "invalid_duration" };

/** Who may approve or deny: a current owner or admin other than the requester, while the request is pending. */
export function checkDecision(g: GrantLike & { minutes?: number }, approver: { userId: string; role: string | null }, now: Date, policy: PrivilegedAccessPolicyView, minutes?: number): DecisionCheck {
  if (effectiveStatus(g, now) !== "pending") return { ok: false, error: "not_pending" };
  if (approver.userId === g.userId) return { ok: false, error: "self_approval_refused" };
  if (approver.role !== "owner" && approver.role !== "admin") return { ok: false, error: "approver_not_admin" };
  // Only an owner can approve someone into admin.
  if (g.role === "admin" && approver.role !== "owner") return { ok: false, error: "approver_not_admin" };
  if (minutes !== undefined && (!Number.isInteger(minutes) || minutes < MIN_MINUTES || minutes > policy.maxMinutes)) return { ok: false, error: "invalid_duration" };
  return { ok: true };
}

/** The role a person acts with: the grant's role while it is active, otherwise the membership's. */
export function effectiveRole(baseRole: string | null, grant: Pick<GrantLike, "status" | "role" | "requestedAt" | "expiresAt"> | null, now: Date): string | null {
  if (!baseRole) return null;
  if (!grant || effectiveStatus(grant, now) !== "active" || !isElevatableRole(grant.role)) return baseRole;
  return (RANK[grant.role] ?? 0) > (RANK[baseRole] ?? 0) ? grant.role : baseRole;
}

/** Break-glass grants that ended or are running and nobody has reviewed yet. */
export function needsReview(g: { breakGlass: boolean; status: string; reviewedAt: Date | null }): boolean {
  return g.breakGlass && g.status !== "pending" && g.status !== "denied" && g.status !== "cancelled" && !g.reviewedAt;
}

export function minutesLeft(expiresAt: Date | null, now: Date): number {
  return expiresAt ? Math.max(0, Math.ceil((expiresAt.getTime() - now.getTime()) / 60_000)) : 0;
}

/** Plain-language text for the error codes, shared by the cockpit and the desktop app. */
export function privilegedAccessErrorText(error: string | undefined): string {
  switch (error) {
    case "privileged_access_disabled": return "Time-limited access isn't turned on for this workspace. An owner or admin can turn it on.";
    case "role_not_allowed": return "This workspace doesn't allow asking for that role.";
    case "role_not_higher": return "You already have that role or a higher one.";
    case "invalid_duration": return "Choose a length the workspace allows.";
    case "reason_required": return "Say why you need it (at least 10 characters).";
    case "ticket_required": return "This workspace requires a ticket or change reference.";
    case "break_glass_disabled": return "Break-glass access isn't allowed in this workspace.";
    case "already_privileged": return "Owners and admins already have full access.";
    case "request_already_open": return "You already have an open or active request.";
    case "not_pending": return "This request was already decided or has lapsed.";
    case "self_approval_refused": return "You can't approve your own request. Another admin has to.";
    case "approver_not_admin": return "Only an owner can approve admin access; owners and admins approve other roles.";
    case "not_active": return "This access isn't active any more.";
    case "not_reviewable": return "Only break-glass access that hasn't been reviewed can be reviewed.";
    case "workspace_admin_required": return "Only workspace owners and admins can do that.";
    case "membership_required": return "You need to be a member of this workspace.";
    default: return "Time-limited access is unavailable right now. Try again shortly.";
  }
}
