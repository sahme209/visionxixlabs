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
  approval_requested: "A deployment needs my approval",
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
