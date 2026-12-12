/**
 * Security alerts (pure kernel, no I/O).
 *
 * Owners and admins hear about sensitive changes right away instead of finding them in the audit log
 * later: someone made an owner or admin, company sign-in removed or no longer required, audit
 * retention shortened, a legal hold released, an audit stream switched off, break-glass access, the
 * network allow list changed, an outage fallback issued, a new API key, sign-in rules changed, or
 * alert emails switched off, or the allowed email domains for invitations changed. The kernel decides which audit records are alerts and how the email
 * digest reads; lib/security/securityAlertService.ts finds the records and sends the digest.
 *
 * Producers don't change: alerts are derived from the audit records they already write, so a new
 * sensitive action only needs a rule here.
 */

export type SecurityAlertSeverity = "high" | "medium";

export interface SecurityAlertRule { id: string; title: string; severity: SecurityAlertSeverity }

/** One audit record, from either audit store, in the shape the rules read. */
export interface AuditRecordInput {
  source: "audit_event" | "secure_audit";
  id: string;
  organizationId: string;
  /** AuditEvent.kind, or SecureAuditRecord.action */
  kind: string;
  summary: string;
  actorUserId: string | null;
  occurredAt: Date;
  /** AuditEvent.detailJson, or SecureAuditRecord.detail */
  detail: unknown;
  /** SecureAuditRecord.entityRef */
  entityRef?: string | null;
  outcome?: string | null;
}

export interface SecurityAlertDraft {
  sourceKey: string;
  organizationId: string;
  kind: string;
  severity: SecurityAlertSeverity;
  title: string;
  summary: string;
  actorUserId: string | null;
  occurredAt: Date;
}

const ALWAYS: Record<string, SecurityAlertRule> = {
  "identity.sso_configured": { id: "sso_configured", title: "Company sign-in was set up or changed", severity: "medium" },
  "identity.sso_activated": { id: "sso_activated", title: "Company sign-in was turned on", severity: "medium" },
  "identity.sso_revoked": { id: "sso_removed", title: "Company sign-in was removed", severity: "high" },
  "identity.sso_enforced": { id: "sso_enforced", title: "Company sign-in is now required", severity: "medium" },
  "identity.sso_enforcement_removed": { id: "sso_not_required", title: "Company sign-in is no longer required", severity: "high" },
  "member.removed": { id: "member_removed", title: "A member was removed", severity: "medium" },
  "workspace.member_signed_out": { id: "member_signed_out", title: "A member was signed out everywhere", severity: "medium" },
  "workspace.email_domains_changed": { id: "email_domains_changed", title: "Allowed email domains for invitations were changed", severity: "medium" },
  "workspace.everyone_signed_out": { id: "everyone_signed_out", title: "Everyone was signed out of the workspace", severity: "high" },
  "workspace.deletion_scheduled": { id: "deletion_scheduled", title: "This workspace was scheduled for deletion", severity: "high" },
  "workspace.deletion_cancelled": { id: "deletion_cancelled", title: "A scheduled workspace deletion was cancelled", severity: "medium" },
  "account.deletion_scheduled": { id: "account_deletion_scheduled", title: "A person scheduled deletion of their V19 account", severity: "high" },
  "account.deletion_cancelled": { id: "account_deletion_cancelled", title: "A scheduled account deletion was cancelled", severity: "medium" },
  "customer_key.configured": { id: "customer_key_configured", title: "Secrets are now encrypted with the workspace's own AWS KMS key", severity: "high" },
  "customer_key.removed": { id: "customer_key_removed", title: "The workspace's own encryption key was removed", severity: "high" },
  "customer_key.unreachable": { id: "customer_key_unreachable", title: "V19 can't reach the workspace's own encryption key", severity: "high" },
  "customer_key.reachable_again": { id: "customer_key_reachable_again", title: "The workspace's own encryption key can be reached again", severity: "medium" },
  "audit.retention_policy_changed": { id: "audit_retention_changed", title: "Audit log retention was changed", severity: "high" },
  "audit.legal_hold_released": { id: "legal_hold_released", title: "A legal hold on the audit log was released", severity: "high" },
  "audit_stream.disabled": { id: "audit_stream_off", title: "An audit stream was switched off", severity: "high" },
  "audit_stream.removed": { id: "audit_stream_removed", title: "An audit stream was removed", severity: "high" },
  "privileged_access.break_glass": { id: "break_glass", title: "Someone used break-glass access", severity: "high" },
  "privileged_access.approved": { id: "elevation_approved", title: "Temporary elevated access was approved", severity: "medium" },
  "privileged_access.policy_updated": { id: "elevation_policy_changed", title: "Privileged access rules were changed", severity: "medium" },
  "governance.outage_fallback_issued": { id: "outage_fallback", title: "An outage fallback was issued", severity: "high" },
  "governance.emergency_change": { id: "emergency_change", title: "A change was made under the outage fallback rule", severity: "high" },
  "guard.switched_off": { id: "production_guard_off", title: "The production guard was switched off", severity: "high" },
  "guard.coverage_hold_off": { id: "guard_coverage_hold_off", title: "Production deploys no longer wait for On-call gaps to be covered", severity: "medium" },
  "deploy_calendar.slot_rule_off": { id: "slot_rule_off", title: "An environment no longer needs a booked slot to deploy", severity: "medium" },
  "approval_handoff.switched_on": { id: "approval_handoffs_on", title: "Approvers may now hand deploy approvals to the Agent", severity: "medium" },
  "approval_handoff.fresh_tap_removed": { id: "fresh_tap_removed", title: "An environment no longer requires a live decision for every approval", severity: "medium" },
  "governance.agent_identity_removed": { id: "agent_identity_removed", title: "An AI coding agent identity was removed", severity: "medium" },
  "api_key.policy_loosened": { id: "api_key_policy_loosened", title: "The workspace's API key policy was loosened", severity: "medium" },
  "api_key.allow_list_removed": { id: "api_key_allow_list_removed", title: "An API key can now be used from any address", severity: "medium" },
  "member.admin_promotion_approved": { id: "admin_promotion_approved", title: "Someone was made an admin after a second person approved", severity: "medium" },
  "service_account.created": { id: "service_account_created", title: "A service account that can own API keys was made", severity: "medium" },
  "workforce.api_key_created": { id: "api_key_created", title: "A new API key was made", severity: "medium" },
};

/** Audit kinds the scan reads from each store. Kept as lists so the database query stays indexed. */
export const ALERT_AUDIT_EVENT_KINDS: readonly string[] = [
  ...Object.keys(ALWAYS).filter((k) => !k.startsWith("workforce.")),
  "workspace.member_role_changed", "security.network_policy_updated", "security.alert_settings_updated",
];
export const ALERT_SECURE_AUDIT_ACTIONS: readonly string[] = ["workforce.api_key_created", "governance.update"];

const POWERFUL = new Set(["owner", "admin"]);

function roleChange(summary: string): { from: string; to: string } | null {
  const m = /from\s+([a-z_]+)\s+to\s+([a-z_]+)/i.exec(summary);
  return m ? { from: m[1].toLowerCase(), to: m[2].toLowerCase() } : null;
}

function modeOf(v: unknown): string | null {
  return v && typeof v === "object" && typeof (v as { mode?: unknown }).mode === "string" ? (v as { mode: string }).mode : null;
}

/** The rule this record matches, or null when it isn't an alert. */
export function securityAlertRule(r: Pick<AuditRecordInput, "source" | "kind" | "summary" | "detail" | "entityRef" | "outcome">): SecurityAlertRule | null {
  if (r.outcome && ["failure", "blocked", "rejected", "error"].includes(r.outcome) && r.kind !== "governance.emergency_change") return null;
  if (r.source === "secure_audit") {
    if (r.kind === "workforce.api_key_created") return ALWAYS[r.kind];
    if (r.kind === "governance.update" && r.entityRef === "session_policy") return { id: "session_policy_changed", title: "Sign-in and session rules were changed", severity: "medium" };
    return null;
  }
  if (r.kind === "workforce.api_key_created") return null;
  if (r.kind === "workspace.member_role_changed") {
    const c = roleChange(r.summary);
    if (!c) return null;
    if (POWERFUL.has(c.to) && c.from !== c.to) return { id: c.to === "owner" ? "made_owner" : "made_admin", title: `Someone was made ${c.to === "owner" ? "an owner" : "an admin"}`, severity: "high" };
    if (POWERFUL.has(c.from) && c.from !== c.to) return { id: "privileged_role_removed", title: `Someone is no longer ${c.from === "owner" ? "an owner" : "an admin"}`, severity: "medium" };
    return null;
  }
  if (r.kind === "security.network_policy_updated") {
    const d = (r.detail && typeof r.detail === "object" ? r.detail : {}) as { before?: unknown; after?: unknown };
    const before = modeOf(d.before) ?? "off";
    const after = modeOf(d.after);
    if (after === "off" && before !== "off") return { id: "network_list_off", title: "The network allow list was turned off", severity: "high" };
    return { id: "network_list_changed", title: "The network allow list was changed", severity: "medium" };
  }
  if (r.kind === "security.alert_settings_updated") {
    const d = (r.detail && typeof r.detail === "object" ? r.detail : {}) as { emailEnabled?: unknown };
    return d.emailEnabled === false ? { id: "alert_emails_off", title: "Security alert emails were switched off", severity: "high" } : null;
  }
  return ALWAYS[r.kind] ?? null;
}

export function toSecurityAlert(r: AuditRecordInput): SecurityAlertDraft | null {
  const rule = securityAlertRule(r);
  if (!rule) return null;
  return {
    sourceKey: `${r.source}:${r.id}`, organizationId: r.organizationId, kind: rule.id, severity: rule.severity,
    title: rule.title, summary: r.summary.replace(/\s+/g, " ").trim().slice(0, 500), actorUserId: r.actorUserId, occurredAt: r.occurredAt,
  };
}

export const DIGEST_MAX_ITEMS = 20;

export interface DigestAlert { severity: SecurityAlertSeverity; title: string; summary: string; occurredAt: Date; who: string }

/** The email for one workspace. High-severity alerts come first; at most 20 are listed. */
export function securityAlertDigest(input: { workspaceName: string; alerts: DigestAlert[]; link: string }): { subject: string; text: string } {
  const alerts = [...input.alerts].sort((a, b) => (a.severity === b.severity ? a.occurredAt.getTime() - b.occurredAt.getTime() : a.severity === "high" ? -1 : 1));
  const n = alerts.length;
  const subject = n === 1
    ? `Security alert in ${input.workspaceName}: ${alerts[0].title}`
    : `${n} security alerts in ${input.workspaceName}`;
  const lines = alerts.slice(0, DIGEST_MAX_ITEMS).map((a) => {
    const when = a.occurredAt.toISOString().replace("T", " ").slice(0, 16) + " UTC";
    return `${a.severity === "high" ? "[High] " : ""}${a.title}\n  ${a.summary}\n  By ${a.who}, ${when}`;
  });
  const more = n > DIGEST_MAX_ITEMS ? `\n\n…and ${n - DIGEST_MAX_ITEMS} more.` : "";
  const text = `These sensitive changes were just made in ${input.workspaceName}:\n\n${lines.join("\n\n")}${more}\n\nIf you didn't expect them, check the audit log and the people involved: ${input.link}\n\nYou're getting this because you're an owner or admin of this V19 workspace. An owner can switch these emails off under Control → Settings → Security; the alerts stay listed there.`;
  return { subject, text };
}
