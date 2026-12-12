/**
 * Release email notifications. A workspace member subscribes their own verified email address to
 * deploy outcomes and approval requests, for every environment or one. V19 never mails an address
 * that isn't a verified member's, so a subscription can't be used to send mail to outsiders.
 *
 * Pure: no I/O. Delivery lives in releaseEmailNotificationsServer.ts.
 */

import { approvalKind, changeApprovalWhat } from "./approvalQueueKernel";

export const RELEASE_EMAIL_EVENTS = ["deploy_succeeded", "deploy_failed", "approval_requested"] as const;
export type ReleaseEmailEvent = (typeof RELEASE_EMAIL_EVENTS)[number];

export const RELEASE_EMAIL_EVENT_LABELS: Record<ReleaseEmailEvent, string> = {
  deploy_succeeded: "A deployment succeeds",
  deploy_failed: "A deployment fails or is cancelled",
  approval_requested: "A deployment or change ticket needs my approval",
};

/** "" means every environment. */
export const ALL_ENVIRONMENTS = "";
export const MAX_EMAIL_SUBSCRIPTIONS_PER_USER = 50;
/** At most this many emails for one event, however many people subscribed. */
export const MAX_RECIPIENTS_PER_EVENT = 50;

export interface ReleaseEmailSubscription { userId: string; environmentId: string; events: readonly string[] }

/** The recognised events from form or JSON input, deduplicated, in catalogue order. */
export function parseEmailEvents(values: readonly unknown[]): ReleaseEmailEvent[] {
  return RELEASE_EMAIL_EVENTS.filter((e) => values.includes(e));
}

/** The users subscribed to `event` in this environment, each once. */
export function subscribersFor(subscriptions: readonly ReleaseEmailSubscription[], event: ReleaseEmailEvent, environmentId: string): string[] {
  const users = new Set<string>();
  for (const s of subscriptions) {
    if ((s.environmentId === ALL_ENVIRONMENTS || s.environmentId === environmentId) && s.events.includes(event)) users.add(s.userId);
  }
  return [...users];
}

/** The once-per-person key for one email: retries and repeated announcements never send twice. */
export function emailDeliveryKey(event: ReleaseEmailEvent, subjectId: string): string {
  return `${event}:${subjectId}`.slice(0, 200);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Only https links go into an email. */
function safeLink(url: string | null | undefined): string | null {
  if (!url) return null;
  try { const u = new URL(url); return u.protocol === "https:" ? u.toString() : null; } catch { return null; }
}

export interface RenderedEmail { subject: string; text: string; html: string }

function render(subject: string, lines: string[], links: Array<[string, string | null | undefined]>): RenderedEmail {
  const safe = links.map(([label, url]) => [label, safeLink(url)] as const).filter((l): l is readonly [string, string] => l[1] !== null);
  const text = [...lines, "", ...safe.map(([label, url]) => `${label}: ${url}`), "", "You get this because you subscribed to V19 release emails. Change it in the cockpit under Services, Email notifications."].join("\n");
  const html = `${lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("")}${safe.map(([label, url]) => `<p><a href="${escapeHtml(url)}">${escapeHtml(label)}</a></p>`).join("")}<p style="color:#666;font-size:12px">You get this because you subscribed to V19 release emails. Change it in the cockpit under Services, Email notifications.</p>`;
  return { subject: subject.replace(/[\r\n]+/g, " ").slice(0, 200), text, html };
}

export function renderDeployOutcomeEmail(input: { repositoryFullName: string; environmentName: string; commitSha: string | null; ref: string | null; conclusion: string | null; workflowUrl?: string | null; cockpitUrl: string }): RenderedEmail {
  const succeeded = input.conclusion === "success";
  const what = `${input.repositoryFullName}${input.ref ? `@${input.ref}` : ""}${input.commitSha ? ` (${input.commitSha.slice(0, 12)})` : ""}`;
  return render(
    `${succeeded ? "Deployed" : "Deployment failed"}: ${input.repositoryFullName} to ${input.environmentName}`,
    [succeeded ? `${what} deployed to ${input.environmentName}.` : `The deployment of ${what} to ${input.environmentName} ended with ${input.conclusion ?? "no recorded result"}.`],
    [["Workflow run", input.workflowUrl], ["Open in V19", input.cockpitUrl]],
  );
}

export function renderApprovalRequestEmail(input: { repositoryFullName: string; environmentName: string; commitSha: string; reason: string; requesterName: string; cockpitUrl: string }): RenderedEmail {
  // A secret, flag or settings change asks through the same approvals, under a "change:<kind>:<key>" name:
  // say what it is instead of the internal name, and never call it a deploy.
  if (approvalKind(null, input.repositoryFullName) === "change") {
    const what = changeApprovalWhat(input.repositoryFullName);
    return render(
      `Approval needed: a ${what} change in ${input.environmentName}`,
      [`${input.requesterName} asked to make a ${what} change in ${input.environmentName}.`, `What: ${input.reason.slice(0, 500)}`, "Approve or decline it in the V19 desktop app (Deployments, Approvals) or the cockpit under Governance. Nothing changes until the environment's approvers agree, and nothing is deployed."],
      [["Review the request", input.cockpitUrl]],
    );
  }
  return render(
    `Approval needed: ${input.repositoryFullName} to ${input.environmentName}`,
    [`${input.requesterName} asked to deploy ${input.repositoryFullName} (${input.commitSha.slice(0, 12)}) to ${input.environmentName}.`, `Reason: ${input.reason.slice(0, 500)}`, "Approve or decline it in the V19 cockpit under Governance. Nothing deploys until the environment's approvers agree."],
    [["Review the request", input.cockpitUrl]],
  );
}

/** "Mon 14 Dec, 14:00 to 15:30 UTC": an email can't know the reader's time zone, so it says UTC. */
export function utcWindowText(start: Date, end: Date): string {
  const day = (d: Date) => d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const time = (d: Date) => d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" });
  return day(start) === day(end) ? `${day(start)}, ${time(start)} to ${time(end)} UTC` : `${day(start)}, ${time(start)} to ${day(end)}, ${time(end)} UTC`;
}

export interface TicketEmailFacts {
  key: string; title: string; environmentName: string; windowStart: Date; windowEnd: Date;
  risk: string; requiredApprovals: number; approvalsSoFar: number; emergencyReason: string | null; requesterName: string; cockpitUrl: string;
}

/**
 * A V19 change ticket waiting for an approver. `soon` is the one follow-up sent when the window is
 * about to open (or has opened) and it is still waiting; "moved" is sent when its window was moved
 * and it needs approval for the new one.
 */
export function renderTicketApprovalEmail(t: TicketEmailFacts, mode: boolean | "moved" = false): RenderedEmail {
  const soon = mode === true, moved = mode === "moved";
  const emergency = !!t.emergencyReason;
  const left = Math.max(1, t.requiredApprovals - t.approvalsSoFar);
  const subject = soon ? `Still waiting for approval: ${t.key} in ${t.environmentName}` : moved ? `Window moved, approval needed: ${t.key} in ${t.environmentName}` : `${emergency ? "Emergency change needs approval" : "Approval needed"}: ${t.key} in ${t.environmentName}`;
  return render(subject, [
    soon
      ? `${t.key} "${t.title}" still needs ${left} approval${left === 1 ? "" : "s"}, and its window is ${utcWindowText(t.windowStart, t.windowEnd)}. If nobody approves before the window ends, it closes as not implemented.`
      : moved ? `${t.key} "${t.title}" for ${t.environmentName} was moved to a new window, so approvals given for the old one no longer count.`
      : `${t.requesterName} raised ${emergency ? "the emergency change" : "the change ticket"} ${t.key} "${t.title}" for ${t.environmentName}.`,
    ...(emergency ? [`What is broken: ${t.emergencyReason!.slice(0, 500)}`] : []),
    ...(soon ? [] : [`Window: ${utcWindowText(t.windowStart, t.windowEnd)}. Risk: ${t.risk}. It needs ${left} approval${left === 1 ? "" : "s"}.`]),
    "Approve or reject it in the V19 desktop app (Tickets, Change requests) or the cockpit under Tickets. Nothing can be deployed under it until it is approved.",
  ], [["Open the change tickets", t.cockpitUrl]]);
}

/** Tells the person who raised a ticket how it was decided. Sent to them only, because it is their ticket. */
export function renderTicketDecisionEmail(t: Pick<TicketEmailFacts, "key" | "title" | "environmentName" | "windowStart" | "windowEnd" | "cockpitUrl"> & { approved: boolean; deciderName: string; note: string | null }): RenderedEmail {
  const lines = t.approved
    ? [`${t.key} "${t.title}" is approved for ${t.environmentName}. ${t.deciderName} gave the last approval.`, `Deploy under it in its window: ${utcWindowText(t.windowStart, t.windowEnd)}. In the V19 desktop app, Deploy under it opens Deploy with the ticket filled in.`]
    : [`${t.deciderName} rejected ${t.key} "${t.title}" for ${t.environmentName}. Its slot on the deploy calendar was released.`, "Raise a new change ticket when the concern is dealt with."];
  if (t.note) lines.splice(1, 0, `Their note: ${t.note.slice(0, 500)}`);
  const safe = safeLink(t.cockpitUrl);
  const why = "You get this because you raised this change ticket.";
  const text = [...lines, "", ...(safe ? [`Open the change tickets: ${safe}`, ""] : []), why].join("\n");
  const html = `${lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("")}${safe ? `<p><a href="${escapeHtml(safe)}">Open the change tickets</a></p>` : ""}<p style="color:#666;font-size:12px">${why}</p>`;
  return { subject: `${t.approved ? "Approved" : "Rejected"}: ${t.key} in ${t.environmentName}`.replace(/[\r\n]+/g, " ").slice(0, 200), text, html };
}
