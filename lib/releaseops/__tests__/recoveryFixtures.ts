import type { RecoveryData } from "../recovery";

/** A month of incidents for the Recovery tests and previews. Now = 2026-12-09T15:00:00Z. */
export const RC_NOW = new Date("2026-12-09T15:00:00.000Z");

export const RC_DATA: RecoveryData = {
  days: 30, readAt: RC_NOW.toISOString(),
  incidents: [
    { id: "inc_01", title: "Checkout returns 502 for card payments", severity: "critical", status: "open", releaseId: "rel_41", releaseTag: "v2.41.0", reportedAt: "2026-12-09T14:22:10.000Z", reportedBy: "Dana Park", owner: "M. Ortiz", ownerSetAt: "2026-12-09T14:24:02.000Z", summary: "Card payments fail at the gateway call since the 14:10 deploy.", updates: [{ at: "2026-12-09T14:31:40.000Z", by: "M. Ortiz", body: "Gateway timeout raised from 2 s to 5 s did not help. Rolling back v2.41.0." }, { at: "2026-12-09T14:52:05.000Z", by: "M. Ortiz", body: "Rollback is waiting for the second approver." }] },
    { id: "inc_02", title: "Search results stale after reindex", severity: "medium", status: "mitigated", releaseId: "rel_40", releaseTag: "v2.40.2", reportedAt: "2026-12-08T09:05:00.000Z", reportedBy: "Priya N.", mitigatedAt: "2026-12-08T10:17:30.000Z", mitigatedBy: "Priya N.", owner: "Priya N.", ownerSetAt: "2026-12-08T09:06:10.000Z", updates: [{ at: "2026-12-08T09:40:00.000Z", by: "Priya N.", body: "Reindex job restarted with the old mapping." }] },
    { id: "inc_03", title: "Login redirect loop on Safari", severity: "high", status: "resolved", releaseId: "rel_39", releaseTag: "v2.40.0", reportedAt: "2026-12-04T16:02:00.000Z", reportedBy: "Dana Park", mitigatedAt: "2026-12-04T16:40:20.000Z", mitigatedBy: "Sam Lee", resolvedAt: "2026-12-05T11:00:00.000Z", resolvedBy: "Sam Lee", owner: "Sam Lee", ownerSetAt: "2026-12-04T16:03:00.000Z", updates: [{ at: "2026-12-04T16:20:00.000Z", by: "Sam Lee", body: "Cookie SameSite change is the cause. Reverting that commit." }] },
    { id: "inc_04", title: "Nightly export job missed", severity: "low", status: "resolved", releaseId: "rel_37", releaseTag: "v2.39.1", reportedAt: "2026-11-28T07:00:00.000Z", reportedBy: "Priya N.", resolvedAt: "2026-11-28T15:30:00.000Z", resolvedBy: "Priya N." },
    { id: "inc_05", title: "API p95 latency doubled", severity: "high", status: "resolved", releaseId: "rel_36", releaseTag: "v2.39.0", reportedAt: "2026-11-24T13:10:00.000Z", reportedBy: "M. Ortiz", mitigatedAt: "2026-11-24T13:22:45.000Z", mitigatedBy: "M. Ortiz", resolvedAt: "2026-11-24T18:00:00.000Z", resolvedBy: "M. Ortiz", owner: "M. Ortiz", ownerSetAt: "2026-11-24T13:11:00.000Z" },
    { id: "inc_06", title: "Wrong currency on invoices (EU)", severity: "medium", status: "wont_fix", releaseId: "rel_35", releaseTag: "v2.38.4", reportedAt: "2026-11-20T10:00:00.000Z", reportedBy: "Dana Park", mitigatedAt: "2026-11-20T12:05:00.000Z", mitigatedBy: "Sam Lee", resolvedAt: "2026-11-27T09:00:00.000Z", resolvedBy: "Sam Lee" },
    { id: "inc_07", title: "Old incident outside the window", severity: "low", status: "resolved", releaseId: "rel_20", reportedAt: "2026-10-01T10:00:00.000Z", mitigatedAt: "2026-10-01T10:30:00.000Z", resolvedAt: "2026-10-01T12:00:00.000Z" },
  ],
};
