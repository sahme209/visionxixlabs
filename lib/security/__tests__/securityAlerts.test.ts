import { describe, expect, it } from "vitest";
import { ALERT_AUDIT_EVENT_KINDS, DIGEST_MAX_ITEMS, securityAlertDigest, securityAlertRule, toSecurityAlert, type AuditRecordInput } from "../securityAlerts";

const ev = (kind: string, summary = "", detail: unknown = null, extra: Partial<AuditRecordInput> = {}): AuditRecordInput => ({
  source: "audit_event", id: "e1", organizationId: "org", kind, summary, actorUserId: "u1", occurredAt: new Date("2027-01-04T10:00:00Z"), detail, ...extra,
});

describe("security alert rules", () => {
  it("alerts when someone becomes an owner or admin, or stops being one, but not for other role changes", () => {
    expect(securityAlertRule(ev("workspace.member_role_changed", "Changed workspace role from member to owner"))).toMatchObject({ id: "made_owner", severity: "high" });
    expect(securityAlertRule(ev("workspace.member_role_changed", "Changed workspace role from viewer to admin"))).toMatchObject({ id: "made_admin", severity: "high" });
    expect(securityAlertRule(ev("workspace.member_role_changed", "Changed workspace role from admin to member"))).toMatchObject({ id: "privileged_role_removed", severity: "medium" });
    expect(securityAlertRule(ev("workspace.member_role_changed", "Changed workspace role from viewer to member"))).toBeNull();
    expect(securityAlertRule(ev("workspace.member_role_changed", "Changed workspace role from admin to admin"))).toBeNull();
  });

  it("alerts when an admin signs someone out, high when everyone is signed out", () => {
    expect(securityAlertRule(ev("workspace.member_signed_out"))).toMatchObject({ id: "member_signed_out", severity: "medium" });
    expect(securityAlertRule(ev("workspace.everyone_signed_out"))).toMatchObject({ id: "everyone_signed_out", severity: "high" });
    expect(ALERT_AUDIT_EVENT_KINDS).toEqual(expect.arrayContaining(["workspace.member_signed_out", "workspace.everyone_signed_out"]));
  });

  it("alerts when the allowed email domains for invitations change", () => {
    expect(securityAlertRule(ev("workspace.email_domains_changed"))).toMatchObject({ id: "email_domains_changed", severity: "medium" });
    expect(ALERT_AUDIT_EVENT_KINDS).toContain("workspace.email_domains_changed");
  });

  it("treats weakening company sign-in and the audit trail as high", () => {
    for (const k of ["identity.sso_revoked", "identity.sso_enforcement_removed", "audit.retention_policy_changed", "audit.legal_hold_released", "audit_stream.disabled", "audit_stream.removed", "privileged_access.break_glass", "governance.outage_fallback_issued"]) {
      expect(securityAlertRule(ev(k))?.severity, k).toBe("high");
    }
    expect(securityAlertRule(ev("identity.sso_enforced"))?.severity).toBe("medium");
  });

  it("knows when the network allow list was turned off versus changed", () => {
    expect(securityAlertRule(ev("security.network_policy_updated", "", { before: { mode: "enforce" }, after: { mode: "off" } }))).toMatchObject({ id: "network_list_off", severity: "high" });
    expect(securityAlertRule(ev("security.network_policy_updated", "", { before: null, after: { mode: "monitor" } }))).toMatchObject({ id: "network_list_changed", severity: "medium" });
    expect(securityAlertRule(ev("security.network_policy_updated", "", { before: null, after: { mode: "off" } }))).toMatchObject({ id: "network_list_changed" });
  });

  it("alerts when alert emails are switched off, not when they're switched on", () => {
    expect(securityAlertRule(ev("security.alert_settings_updated", "", { emailEnabled: false }))).toMatchObject({ id: "alert_emails_off", severity: "high" });
    expect(securityAlertRule(ev("security.alert_settings_updated", "", { emailEnabled: true }))).toBeNull();
  });

  it("reads new API keys and session rule changes from the secure audit log only", () => {
    expect(securityAlertRule({ ...ev("workforce.api_key_created"), source: "secure_audit" })).toMatchObject({ id: "api_key_created" });
    expect(securityAlertRule(ev("workforce.api_key_created"))).toBeNull();
    expect(securityAlertRule({ ...ev("governance.update"), source: "secure_audit", entityRef: "session_policy" })).toMatchObject({ id: "session_policy_changed" });
    expect(securityAlertRule({ ...ev("governance.update"), source: "secure_audit", entityRef: "pipeline:1" })).toBeNull();
  });

  it("ignores failed or refused attempts and ordinary activity", () => {
    expect(securityAlertRule(ev("identity.sso_revoked", "", null, { outcome: "error" }))).toBeNull();
    expect(securityAlertRule(ev("release.transition"))).toBeNull();
    expect(securityAlertRule(ev("api_key.revoked"))).toBeNull();
  });

  it("every audit kind the scan reads can produce an alert", () => {
    for (const k of ALERT_AUDIT_EVENT_KINDS) {
      const sample = k === "workspace.member_role_changed" ? ev(k, "from member to owner") : k === "security.alert_settings_updated" ? ev(k, "", { emailEnabled: false }) : ev(k);
      expect(securityAlertRule(sample), k).not.toBeNull();
    }
  });

  it("builds a stable source key and trims the summary", () => {
    const a = toSecurityAlert(ev("member.removed", "  Member   removed\n now "));
    expect(a).toMatchObject({ sourceKey: "audit_event:e1", kind: "member_removed", summary: "Member removed now", organizationId: "org" });
  });
});

describe("security alert digest", () => {
  const at = new Date("2027-01-04T10:05:00Z");
  it("names a single alert in the subject", () => {
    const d = securityAlertDigest({ workspaceName: "Acme", link: "https://x/control/settings#security-alerts", alerts: [{ severity: "high", title: "Someone was made an owner", summary: "Changed workspace role from member to owner", occurredAt: at, who: "a@acme.test" }] });
    expect(d.subject).toBe("Security alert in Acme: Someone was made an owner");
    expect(d.text).toContain("[High] Someone was made an owner");
    expect(d.text).toContain("By a@acme.test, 2027-01-04 10:05 UTC");
    expect(d.text).toContain("https://x/control/settings#security-alerts");
  });

  it("lists high alerts first and caps the list", () => {
    const alerts = Array.from({ length: DIGEST_MAX_ITEMS + 3 }, (_, i) => ({ severity: (i === 5 ? "high" : "medium") as "high" | "medium", title: `T${i}`, summary: "s", occurredAt: new Date(at.getTime() + i), who: "x" }));
    const d = securityAlertDigest({ workspaceName: "Acme", link: "l", alerts });
    expect(d.subject).toBe(`${DIGEST_MAX_ITEMS + 3} security alerts in Acme`);
    expect(d.text.indexOf("[High] T5")).toBeLessThan(d.text.indexOf("T0"));
    expect(d.text).toContain("…and 3 more.");
  });
});
