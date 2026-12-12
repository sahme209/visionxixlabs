/**
 * What V19 did on its own (pure): turns the system audit records written by V19's automatic jobs into
 * plain sentences for the founder. Only known record types are described; customer text, emails and
 * user ids are never shown, and workspaces appear by the end of their id.
 */
export type AutomationArea = "billing" | "support" | "status" | "onboarding" | "marketing";
export interface AuditRow { action: string; createdAt: string; metadata: unknown }
export interface AutomationEntry { at: string; area: AutomationArea; text: string; failed: boolean }
export interface AutomationSummary { entries: AutomationEntry[]; byArea: Record<AutomationArea, { last7: number; last30: number; failed7: number }>; other30: number }

export const AREA_LABEL: Record<AutomationArea, string> = { billing: "Billing emails", support: "Customer support", status: "Status page", onboarding: "Onboarding", marketing: "Marketing posts" };

const meta = (m: unknown): Record<string, unknown> => (m && typeof m === "object" && !Array.isArray(m) ? (m as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === "string" && v.length <= 120 ? v : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const ws = (v: unknown) => (typeof v === "string" && v.length >= 6 ? `Workspace …${v.slice(-6)}` : "a workspace");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const words = (v: unknown) => (str(v) ?? "").replace(/[_-]+/g, " ").trim();

const BILLING_KIND: Record<string, string> = { trial_ending: "the trial ending", payment_failed: "a failed card payment", cancellation_scheduled: "the scheduled cancellation", payment_recovered: "their failed payment going through" };

const CHANNEL_NAME: Record<string, string> = { linkedin: "LinkedIn", x: "X", instagram: "Instagram", devto: "DEV" };

type Describer = { area: AutomationArea; describe: (m: Record<string, unknown>) => string; failed?: (m: Record<string, unknown>) => boolean };
export const AUTOMATION_ACTIONS: Record<string, Describer> = {
  billing_notice_sent: { area: "billing", describe: (m) => `Emailed ${num(m.recipients) ? plural(num(m.recipients) as number, "owner") : "the owners"} of ${ws(m.organizationId)} about ${BILLING_KIND[str(m.kind) ?? ""] ?? "their billing"}.` },
  activation_nudge_sent: { area: "onboarding", describe: (m) => `Reminded the owner${num(m.recipients) !== null && (num(m.recipients) as number) > 1 ? "s" : ""} of ${ws(m.organizationId)} ${m.kind === "no_deployment" ? "to run their first deployment" : m.kind === "no_approver" ? "to add a second approver" : "to connect a repository"}.` },
  onboarding_nudge_sent: { area: "onboarding", describe: (m) => (m.kind === "no_workspace" ? "Reminded a new sign-up who has not created a workspace yet." : "Sent an onboarding reminder.") },
  status_incident_auto_opened: { area: "status", describe: (m) => `Opened a status page incident${str(m.componentId) ? ` for ${words(m.componentId)}` : ""}${str(m.impact) ? ` (${words(m.impact)} impact)` : ""}.` },
  status_incident_auto_updated: { area: "status", describe: (m) => `Updated a status page incident${str(m.status) ? ` to ${words(m.status)}` : ""}.` },
  status_incident_auto_resolved: { area: "status", describe: () => "Resolved a status page incident once checks recovered." },
  status_webhooks_queued: { area: "status", describe: (m) => { const q = num(m.workspaces) ?? 0; const f = num(m.failed) ?? 0; const k = num(m.skipped) ?? 0; return `Queued a status ${m.kind === "status.maintenance_updated" ? "maintenance" : "incident"} webhook for ${plural(q, "workspace")}${f > 0 ? `; ${f} could not be queued` : ""}${k > 0 ? `; ${plural(k, "workspace")} over the limit were not` : ""}.`; }, failed: (m) => (num(m.failed) ?? 0) > 0 || (num(m.skipped) ?? 0) > 0 },
  status_webhooks_unread: { area: "status", describe: (m) => `Couldn't read every webhook endpoint for a status ${m.kind === "status.maintenance_updated" ? "maintenance" : "incident"} notice, so some workspaces may not have got it${num(m.workspaces) ? `; ${plural(num(m.workspaces) as number, "workspace")} read before the failure did` : ""}.`, failed: () => true },
  status_subscribers_notified: { area: "status", describe: (m) => { const what = typeof m.kind === "string" && m.kind.startsWith("maintenance_") ? "a maintenance window" : "an incident"; const sent = num(m.sent) ?? 0; const f = num(m.failed) ?? 0; const k = num(m.skipped) ?? 0; return `Emailed ${plural(sent, "status subscriber")} about ${what}${f > 0 ? `; ${f} could not be sent` : ""}${k > 0 ? `; ${plural(k, "subscriber")} left out (over the limit or out of time)` : ""}.`; }, failed: (m) => (num(m.failed) ?? 0) > 0 || (num(m.skipped) ?? 0) > 0 },
  status_subscribers_unread: { area: "status", describe: (m) => (m.unreadPart === "incident" ? "Couldn't read an incident to email its subscribers, so nobody was emailed about that update." : `Couldn't read every status subscriber, so some may not have been emailed${num(m.sent) ? `; ${plural(num(m.sent) as number, "subscriber")} read before the failure were emailed` : ""}.`), failed: () => true },
  status_maintenance_unread: { area: "status", describe: () => "Couldn't read the maintenance windows, so none were started, completed or reminded this run; the next run in 5 minutes tries again.", failed: () => true },
  status_maintenance_notice_failed: { area: "status", describe: (m) => `${m.notice === "started" ? "A maintenance window started" : m.notice === "completed" ? "A maintenance window completed" : "A maintenance window starts within the hour"}, but its notice couldn't be sent, so subscribers and webhooks may not have been told. V19 won't send it again by itself, because some may already have it.`, failed: () => true },
  status_sample_step_failed: { area: "status", describe: (m) => { const steps = Array.isArray(m.steps) ? m.steps : []; const parts = [steps.includes("previous") ? "couldn't read the check before it, so no incident was opened or resolved" : "", steps.includes("record") ? "its reading couldn't be saved, so this hour is missing from the uptime history" : "", steps.includes("autopilot") ? "the incident autopilot failed, so status page incidents weren't opened, updated or resolved" : "", steps.includes("follow_ups") ? "the \"it's fixed\" emails to customers V19 Support had told about a problem couldn't be sent" : ""].filter(Boolean); return `The hourly status check ran, but ${parts.length > 0 ? parts.join("; ") : "part of it failed"}. The next hourly check tries again.`; }, failed: () => true },
  status_incident_auto_action_failed: { area: "status", describe: (m) => { const what = m.kind === "open" ? "open" : m.kind === "update" ? "update" : "resolve"; return m.step === "notify" ? `Changed a status page incident (${what}), but its emails and webhooks to subscribers may not have gone out; not retried, because some subscribers may already have it.` : `Couldn't ${what} a status page incident; the page did not change and the next hourly check tries again.`; }, failed: () => true },
  status_incident_auto_open_held: { area: "status", describe: (m) => { const n = Array.isArray(m.componentIds) ? m.componentIds.length : 0; return `Held back ${n > 0 ? plural(n, "status page incident") : "a status page incident"} for an hour because the maintenance windows couldn't be read.`; } },
  support_turn: { area: "support", describe: (m) => `Answered a customer${str(m.channel) ? ` by ${words(m.channel)}` : ""}${m.delivered === false ? "; the reply could not be delivered" : ""}.`, failed: (m) => m.delivered === false },
  support_escalated: { area: "support", describe: (m) => `Passed a request to you${str(m.reason) ? `: ${words(m.reason)}` : ""}.` },
  support_refund_offered: { area: "support", describe: (m) => `Offered a refund${num(m.amountCents) !== null ? ` of ${usd(num(m.amountCents) as number)}` : ""} within the refund policy.` },
  support_password_reset_sent: { area: "support", describe: (m) => (m.delivered === false ? "Tried to send a password reset link; it could not be delivered." : "Sent a password reset link."), failed: (m) => m.delivered === false },
  support_verification_resent: { area: "support", describe: (m) => (m.delivered === false ? "Tried to resend an email verification link; it could not be delivered." : "Resent an email verification link."), failed: (m) => m.delivered === false },
  support_data_export_sent: { area: "support", describe: () => "Emailed a customer a copy of their personal data, to their own account address." },
  support_bug_reported: { area: "support", describe: () => "Logged a bug a customer reported." },
  support_inbound_skipped: { area: "support", describe: (m) => (m.reason === "automated_sender" ? "Skipped an automated email sent to support." : "Skipped a support email it could not read the sender of.") },
  "marketing.post_published": { area: "marketing", describe: (m) => `Posted on ${CHANNEL_NAME[str(m.channel) ?? ""] ?? "a channel"}${m.writer === "v19-ai" ? ", written by V19 AI" : ""}.` },
  "marketing.post_failed": { area: "marketing", describe: (m) => `A post on ${CHANNEL_NAME[str(m.channel) ?? ""] ?? "a channel"} was refused by the channel.`, failed: () => true },
  "marketing.post_unknown": { area: "marketing", describe: (m) => `A post on ${CHANNEL_NAME[str(m.channel) ?? ""] ?? "a channel"} may not have gone out; it was not retried.`, failed: () => true },
  "marketing.v19ai_rewrite_used": { area: "marketing", describe: (m) => `V19 AI rewrote the next ${CHANNEL_NAME[str(m.channel) ?? ""] ?? ""} post.` },
  support_job_failed: { area: "support", describe: (m) => (m.retry === true ? "A support reply failed and will be retried." : "A support reply failed after its retries."), failed: () => true },
};

/** Latest entries first, with 7- and 30-day counts per area. Unknown record types are only counted. */
export function automationSummary(rows: readonly AuditRow[], now: Date, limit = 60): AutomationSummary {
  const d7 = now.getTime() - 7 * 86_400_000, d30 = now.getTime() - 30 * 86_400_000;
  const byArea = Object.fromEntries((Object.keys(AREA_LABEL) as AutomationArea[]).map((a) => [a, { last7: 0, last30: 0, failed7: 0 }])) as AutomationSummary["byArea"];
  const entries: AutomationEntry[] = [];
  let other30 = 0;
  for (const r of [...rows].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))) {
    const t = Date.parse(r.createdAt);
    if (Number.isNaN(t) || t < d30) continue;
    const d = AUTOMATION_ACTIONS[r.action];
    if (!d) { other30 += 1; continue; }
    const m = meta(r.metadata);
    const failed = d.failed?.(m) ?? false;
    const counts = byArea[d.area];
    counts.last30 += 1;
    if (t >= d7) { counts.last7 += 1; if (failed) counts.failed7 += 1; }
    if (entries.length < limit) entries.push({ at: r.createdAt, area: d.area, text: d.describe(m), failed });
  }
  return { entries, byArea, other30 };
}
