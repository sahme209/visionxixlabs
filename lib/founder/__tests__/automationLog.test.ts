import { describe, expect, it } from "vitest";
import { automationSummary } from "../automationLog";

const now = new Date("2026-12-01T12:00:00.000Z");
const ago = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();

describe("automation log", () => {
  it("describes known records in plain words, newest first, without customer details", () => {
    const s = automationSummary([
      { action: "billing_notice_sent", createdAt: ago(1), metadata: { organizationId: "org_abcdef123456", kind: "trial_ending", key: "trial:2026-12-03", recipients: 2 } },
      { action: "support_turn", createdAt: ago(0.5), metadata: { channel: "support_email", delivered: true, intent: "billing" } },
      { action: "support_bug_reported", createdAt: ago(2), metadata: { excerpt: "my secret token is abc" } },
      { action: "status_incident_auto_opened", createdAt: ago(3), metadata: { incidentId: "i1", componentId: "website", impact: "major" } },
      { action: "onboarding_nudge_sent", createdAt: ago(4), metadata: { userId: "user_1", kind: "no_workspace" } },
      { action: "support_refund_offered", createdAt: ago(5), metadata: { amountCents: 4_900, organizationId: "org_x" } },
      { action: "support_data_export_sent", createdAt: ago(6), metadata: { userId: "user_2", hash: "h", counts: { workspaces: 1 } } },
    ], now);
    expect(s.entries.map((e) => e.text)).toEqual([
      "Answered a customer by support email.",
      "Emailed 2 owners of Workspace …123456 about the trial ending.",
      "Logged a bug a customer reported.",
      "Opened a status page incident for website (major impact).",
      "Reminded a new sign-up who has not created a workspace yet.",
      "Offered a refund of $49.00 within the refund policy.",
      "Emailed a customer a copy of their personal data, to their own account address.",
    ]);
    expect(JSON.stringify(s)).not.toMatch(/secret|user_1|user_2/);
  });
  it("counts per area for 7 and 30 days, flags failures and only counts unknown records", () => {
    const s = automationSummary([
      { action: "support_job_failed", createdAt: ago(1), metadata: { retry: false } },
      { action: "support_password_reset_sent", createdAt: ago(2), metadata: { delivered: false } },
      { action: "support_turn", createdAt: ago(10), metadata: {} },
      { action: "support_turn", createdAt: ago(40), metadata: {} },
      { action: "drift_detected", createdAt: ago(3), metadata: {} },
      { action: "billing_notice_sent", createdAt: "not a date", metadata: {} },
    ], now);
    expect(s.byArea.support).toEqual({ last7: 2, last30: 3, failed7: 2 });
    expect(s.byArea.billing).toEqual({ last7: 0, last30: 0, failed7: 0 });
    expect(s.other30).toBe(1);
    expect(s.entries[0]).toMatchObject({ failed: true, text: "A support reply failed after its retries." });
  });
  it("tolerates missing or odd metadata", () => {
    const s = automationSummary([{ action: "billing_notice_sent", createdAt: ago(1), metadata: null }, { action: "status_incident_auto_updated", createdAt: ago(1), metadata: ["x"] }], now);
    expect(s.entries.map((e) => e.text).sort()).toEqual(["Emailed the owners of a workspace about their billing.", "Updated a status page incident."]);
  });
  it("keeps at most the limit of entries but counts them all", () => {
    const rows = Array.from({ length: 80 }, (_, i) => ({ action: "support_turn", createdAt: ago(i / 100), metadata: {} }));
    const s = automationSummary(rows, now);
    expect(s.entries).toHaveLength(60);
    expect(s.byArea.support.last7).toBe(80);
  });
  it("says when an incident was held back for unreadable maintenance windows", () => {
    const s = automationSummary([{ action: "status_incident_auto_open_held", createdAt: ago(1), metadata: { componentIds: ["website", "billing_plane"], reason: "maintenance_unreadable" } }], now);
    expect(s.entries.map((e) => e.text)).toEqual(["Held back 2 status page incidents for an hour because the maintenance windows couldn't be read."]);
  });
  it("describes status webhook runs and marks unread or partial ones as failed", () => {
    const s = automationSummary([
      { action: "status_webhooks_queued", createdAt: ago(1), metadata: { kind: "status.incident_updated", workspaces: 3, queued: 3, failed: 0, skipped: 0 } },
      { action: "status_webhooks_queued", createdAt: ago(2), metadata: { kind: "status.maintenance_updated", workspaces: 1000, queued: 999, failed: 1, skipped: 4 } },
      { action: "status_webhooks_unread", createdAt: ago(3), metadata: { kind: "status.incident_updated", workspaces: 0 } },
    ], now);
    expect(s.entries.map((e) => [e.text, e.failed])).toEqual([
      ["Queued a status incident webhook for 3 workspaces.", false],
      ["Queued a status maintenance webhook for 1000 workspaces; 1 could not be queued; 4 workspaces over the limit were not.", true],
      ["Couldn't read every webhook endpoint for a status incident notice, so some workspaces may not have got it.", true],
    ]);
  });
  it("describes status subscriber emails and marks left-out or unread ones as failed", () => {
    const s = automationSummary([
      { action: "status_subscribers_notified", createdAt: ago(1), metadata: { incidentId: "i", kind: "opened", sent: 12, failed: 0, skipped: 0 } },
      { action: "status_subscribers_notified", createdAt: ago(2), metadata: { maintenanceId: "m", kind: "maintenance_reminder", sent: 2000, failed: 1, skipped: 40 } },
      { action: "status_subscribers_unread", createdAt: ago(3), metadata: { incidentId: "i", kind: "updated", unreadPart: "subscribers", sent: 7 } },
      { action: "status_subscribers_unread", createdAt: ago(4), metadata: { incidentId: "i", kind: "updated", unreadPart: "incident", sent: 0 } },
    ], now);
    expect(s.entries.map((e) => [e.text, e.failed])).toEqual([
      ["Emailed 12 status subscribers about an incident.", false],
      ["Emailed 2000 status subscribers about a maintenance window; 1 could not be sent; 40 subscribers left out (over the limit or out of time).", true],
      ["Couldn't read every status subscriber, so some may not have been emailed; 7 subscribers read before the failure were emailed.", true],
      ["Couldn't read an incident to email its subscribers, so nobody was emailed about that update.", true],
    ]);
  });
  it("describes failed maintenance runs and notices as failed", () => {
    const s = automationSummary([
      { action: "status_maintenance_unread", createdAt: ago(1), metadata: {} },
      { action: "status_maintenance_notice_failed", createdAt: ago(2), metadata: { maintenanceId: "m", notice: "started" } },
      { action: "status_maintenance_notice_failed", createdAt: ago(3), metadata: { maintenanceId: "m", notice: "reminder" } },
    ], now);
    expect(s.entries.map((e) => [e.text, e.failed])).toEqual([
      ["Couldn't read the maintenance windows, so none were started, completed or reminded this run; the next run in 5 minutes tries again.", true],
      ["A maintenance window started, but its notice couldn't be sent, so subscribers and webhooks may not have been told. V19 won't send it again by itself, because some may already have it.", true],
      ["A maintenance window starts within the hour, but its notice couldn't be sent, so subscribers and webhooks may not have been told. V19 won't send it again by itself, because some may already have it.", true],
    ]);
  });

  it("describes a status check with failed parts as failed", () => {
    const s = automationSummary([
      { action: "status_sample_step_failed", createdAt: ago(1), metadata: { steps: ["autopilot"], recorded: true } },
      { action: "status_sample_step_failed", createdAt: ago(2), metadata: { steps: ["previous", "follow_ups"], recorded: true } },
    ], now);
    expect(s.entries.map((e) => [e.text, e.failed])).toEqual([
      ["The hourly status check ran, but the incident autopilot failed, so status page incidents weren't opened, updated or resolved. The next hourly check tries again.", true],
      ["The hourly status check ran, but couldn't read the check before it, so no incident was opened or resolved; the \"it's fixed\" emails to customers V19 Support had told about a problem couldn't be sent. The next hourly check tries again.", true],
    ]);
  });
  it("describes a failed automatic incident write and a failed notice as failures", () => {
    const s = automationSummary([
      { action: "status_incident_auto_action_failed", createdAt: ago(1), metadata: { kind: "open", step: "write" } },
      { action: "status_incident_auto_action_failed", createdAt: ago(2), metadata: { kind: "resolve", step: "notify" } },
    ], now);
    expect(s.entries[0]?.text).toContain("Couldn't open a status page incident");
    expect(s.entries[1]?.text).toContain("may not have gone out");
    expect(s.entries.every((e) => e.failed)).toBe(true);
  });
});
