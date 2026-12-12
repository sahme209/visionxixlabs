/**
 * Account insights (pure): for one workspace, the single next best action for the founder and one
 * timeline of everything that happened to it, newest first. Built from the workspace profile, so it
 * never reads anything the profile does not already show.
 */
import type { WorkspaceProfile } from "./workspaceLookup";
import { usageDropText, usageRiseText } from "./usageDrop";
import type { WorkspaceFeatures, WorkspaceFeatureUse } from "./featureAdoption";

const DAY = 86_400_000;
const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export interface NextAction {
  id: string;
  tone: "urgent" | "opportunity" | "steady";
  title: string;
  detail: string;
  /** Where to act: a page in the console, Stripe, or an email to the owner. */
  href: string | null;
  hrefLabel: string | null;
  /** For an email action: the note itself, written from the account's own records, ready to send or edit. */
  draft?: { to: string; subject: string; body: string };
}

function owner(p: WorkspaceProfile) {
  return p.members.find((m) => m.role === "owner" && m.accepted) ?? p.members.find((m) => m.accepted) ?? null;
}

/** "Hi Dana," from the owner's first name when recorded, else a plain "Hi,". */
function greeting(p: WorkspaceProfile): string {
  const first = owner(p)?.name?.trim().split(/\s+/)[0];
  return first ? `Hi ${first},` : "Hi,";
}

/** An email action with its draft. Short, personal, only facts from the account; the founder's mail client adds the signature. */
function mail(p: WorkspaceProfile, subject: string, lines: string[]): Pick<NextAction, "href" | "hrefLabel" | "draft"> {
  const to = owner(p)?.email;
  if (!to) return { href: null, hrefLabel: null };
  const body = [greeting(p), "", ...lines, "", "Thanks,"].join("\n");
  return { href: `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`, hrefLabel: `Email ${to}`, draft: { to, subject, body } };
}

const n = (k: number, one: string) => `${k} ${one}${k === 1 ? "" : "s"}`;

/** Records a feature needs in the 30 days before to count as "stopped" when the last 30 days have none. */
export const STOPPED_FEATURE_MIN_PREV = 3;

/** The feature this account used most in the 30 days before and not at all in the last 30, if any. */
export function stoppedFeature(features: WorkspaceFeatures | null | undefined): WorkspaceFeatureUse | null {
  if (!features) return null;
  let best: WorkspaceFeatureUse | null = null;
  for (const f of features.used) if (f.last30 === 0 && f.prev30 >= STOPPED_FEATURE_MIN_PREV && (!best || f.prev30 > best.prev30)) best = f;
  return best;
}

/** The (at most two) features this account used most in the last 30 days; empty when features were not read or none were used. */
export function topFeatures(features: WorkspaceFeatures | null | undefined, max = 2): WorkspaceFeatureUse[] {
  if (!features) return [];
  return features.used.filter((f) => f.last30 > 0).sort((a, b) => b.last30 - a.last30 || a.label.localeCompare(b.label)).slice(0, max);
}

/** Records a feature needs in the last 30 days, and at least twice the 30 before, to count as the one that grew. */
export const GROWN_FEATURE_MIN = 6;

/** The feature whose use grew most in the last 30 days against the 30 before (at least doubled, at least GROWN_FEATURE_MIN records), if any. */
export function grownFeature(features: WorkspaceFeatures | null | undefined): WorkspaceFeatureUse | null {
  if (!features) return null;
  let best: WorkspaceFeatureUse | null = null;
  for (const f of features.used) {
    if (f.last30 < GROWN_FEATURE_MIN || f.last30 < 2 * f.prev30) continue;
    if (!best || f.last30 - f.prev30 > best.last30 - best.prev30 || (f.last30 - f.prev30 === best.last30 - best.prev30 && f.label < best.label)) best = f;
  }
  return best;
}

const listLabels = (labels: string[]) => (labels.length < 2 ? labels.join("") : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`);

/**
 * The one thing most worth the founder's time on this account, most urgent first.
 * `features` (from the account's own feature records) is optional: without it the feature rule is skipped, never guessed.
 */
export function nextBestAction(p: WorkspaceProfile, now: Date, features?: WorkspaceFeatures | null): NextAction {
  const h = p.health;
  const overdue = p.invoices.filter((i) => i.overdue);
  if (p.plan?.status === "past_due" || overdue.length > 0) {
    return { id: "payment", tone: "urgent", title: "Get the failed payment fixed", detail: `${overdue.length ? `${overdue.length} invoice${overdue.length === 1 ? " is" : "s are"} overdue. ` : ""}V19 already sent the automatic failed-payment notice; a short personal note usually settles it.`, href: overdue[0]?.stripeUrl ?? p.plan?.stripeUrl ?? null, hrefLabel: overdue[0]?.stripeUrl || p.plan?.stripeUrl ? "Open in Stripe" : null };
  }
  if (p.plan?.cancelAtPeriodEnd) {
    const end = p.plan.currentPeriodEndsAt ? ` before ${shortDate(p.plan.currentPeriodEndsAt)}` : "";
    return { id: "cancel", tone: "urgent", title: `Ask why they are leaving${end}`, detail: "The plan is set to cancel. One honest question about what fell short often saves the account, and always teaches something.", ...mail(p, "Before you go: what could V19 do better?", [
      `I saw your V19 plan is set to end${end ? end.replace(" before", " on") : ""}. Before it does, could you tell me what fell short? Even one line helps.`,
      "If something is broken or missing, I will look at it myself.",
    ]) };
  }
  const waiting = p.support.find((c) => c.waitingOnYou);
  if (waiting) return { id: "support", tone: "urgent", title: "Answer the support conversation waiting on you", detail: `${waiting.email} wrote about ${waiting.topic ?? "something V19 Support passed to you"}.`, href: `/founder/support/${waiting.id}`, hrefLabel: "Open the conversation" };
  if (p.openIncidents.length > 0) return { id: "incident", tone: "urgent", title: "Check in about the open incident", detail: `"${p.openIncidents[0].title}" is still open. A note that you are watching it builds trust.`, ...mail(p, `About "${p.openIncidents[0].title}"`, [
    `I am following "${p.openIncidents[0].title}" personally and will write again when it is resolved.`,
    "If it is holding up a release on your side, reply here and I will look at it straight away.",
  ]) };
  const trialEnds = p.plan?.status === "trialing" && p.plan.trialEndsAt ? Date.parse(p.plan.trialEndsAt) : NaN;
  if (Number.isFinite(trialEnds) && trialEnds - now.getTime() <= 7 * DAY && trialEnds >= now.getTime()) {
    return { id: "trial", tone: "opportunity", title: `Trial ends ${shortDate(p.plan!.trialEndsAt!)}: help them decide`, detail: h.deployments30 > 0 ? `They ran ${h.deployments30} deployment${h.deployments30 === 1 ? "" : "s"} this month, so they have seen it work.` : "They have not deployed yet. Offer a 15-minute setup call.", ...mail(p, "Your V19 trial", h.deployments30 > 0 ? [
      `Your V19 trial ends on ${shortDate(p.plan!.trialEndsAt!)}. Your team ran ${n(h.deployments30, "deployment")} this month.`,
      "Is there anything you want answered before you decide? Happy to help.",
    ] : [
      `Your V19 trial ends on ${shortDate(p.plan!.trialEndsAt!)}, and I noticed you have not run a deployment yet.`,
      "Would a 15-minute call help? I can walk your team through the first governed deployment.",
    ]) };
  }
  if (p.deployments.length === 0) return { id: "activate", tone: "opportunity", title: "Help them run their first deployment", detail: "No deployment yet. V19 sends the automatic setup reminders; a personal offer to help converts better for larger teams.", ...mail(p, "Getting your first V19 deployment out", [
    "Thanks for setting up V19. I noticed your first deployment has not gone out yet.",
    "Would a 15-minute call help? I can walk your team through it, approvals included.",
  ]) };
  const idleDays = h.lastActiveAt ? Math.floor((now.getTime() - Date.parse(h.lastActiveAt)) / DAY) : Infinity;
  const since = h.lastActiveAt ? ` since ${shortDate(h.lastActiveAt)}` : " in a while";
  if (h.paying && idleDays > 14) return { id: "quiet-paying", tone: "urgent", title: "Paying but quiet: reach out before the next invoice", detail: `No deployment or AI use for ${Number.isFinite(idleDays) ? `${idleDays} days` : "a long time"}. Ask what changed.`, ...mail(p, "Checking in from V19", [
    `I noticed your team has not deployed or used V19's AI${since}. Did something change, or get in the way?`,
    "If anything is blocking you, reply and I will look at it myself.",
  ]) };
  if (h.paying && p.activity?.falling) return { id: "falling-use", tone: "urgent", title: "Paying, use falling: ask what changed", detail: `${usageDropText(p.activity)}. Too large to be chance, but not proof they are leaving.`, ...mail(p, "A quick check-in from V19", [
    "I noticed your team has been using V19 a lot less over the last few weeks. Did something change, or get in the way?",
    "If anything is slowing you down, reply and I will look at it myself.",
  ]) };
  const stopped = h.paying ? stoppedFeature(features) : null;
  if (stopped) return { id: "feature-stopped", tone: "urgent", title: `Paying, stopped using ${stopped.label}: ask why`, detail: `${n(stopped.prev30, "record")} in the 30 days before, none in the last 30 (last on ${shortDate(stopped.lastAt)}). Something may have broken or been replaced; it is not proof they are leaving.`, ...mail(p, `${stopped.label} in V19`, [
    `I noticed your team has not used ${stopped.label} in V19 for the last few weeks, after using it regularly before.`,
    "Did something stop working, or did you move it elsewhere? Reply and I will look at it myself.",
  ]) };
  if (!h.paying && idleDays > 14) return { id: "quiet", tone: "opportunity", title: "Find out why they stopped", detail: `They deployed with V19, then went quiet ${Number.isFinite(idleDays) ? `${idleDays} days ago` : ""}. Offer help with the next release.`.replace(/\s+\./, "."), ...mail(p, "Can V19 help with your next release?", [
    `Your team deployed with V19, then went quiet${since}. Was something missing?`,
    "If you have a release coming up, I am happy to help set it up.",
  ]) };
  if (!h.paying) {
    const top = topFeatures(features);
    const uses = top.length ? ` Uses ${listLabels(top.map((f) => f.label))} most.` : "";
    const usedLine = top.length ? `, and used ${listLabels(top.map((f) => f.label))}` : "";
    return { id: "upgrade", tone: "opportunity", title: "Upgrade prospect: show what a paid plan adds", detail: `Active on the free plan with ${h.deployments30} deployment${h.deployments30 === 1 ? "" : "s"} this month and ${p.members.length} member${p.members.length === 1 ? "" : "s"}.${uses}`, ...mail(p, "What the paid V19 plan adds for your team", [
      `Your team ran ${n(h.deployments30, "deployment")} with V19 this month${usedLine}. Thank you for using it.`,
      "If it would help, I can show what the paid plan adds for a team your size. Reply and I will send a short walkthrough.",
    ]) };
  }
  if (p.activity?.rising) {
    const grew = grownFeature(features);
    const grewText = grew ? ` ${grew.label} grew most: ${n(grew.last30, "record")} in the last 30 days, ${grew.prev30} in the 30 before.` : "";
    return { id: "growing-use", tone: "opportunity", title: "Use is growing: ask what they are building", detail: `${usageRiseText(p.activity)}.${grewText} A team growing into V19 is the right moment to offer help with more environments or approvers, and to ask for a reference.`, ...mail(p, "Your team's growing use of V19", [
      `I noticed your team has been using V19 a lot more over the last few weeks${grew ? `, ${grew.label} most of all` : ""}. Thank you.`,
      "What are you rolling out? If more environments, approvers or a setup review would help, reply and I will set it up with you.",
    ]) };
  }
  return { id: "reference", tone: "steady", title: "Healthy paying customer: ask for a reference", detail: "They pay and use V19 every month. A quote, a logo or a short case study helps win the next regulated buyer.", ...mail(p, "Would you share how your team uses V19?", [
    "Thank you for using V19 every month.",
    "Would you be open to a short quote about how your team uses it? I would draft it for you to approve, and nothing is published without your yes.",
  ]) };
}

export type TimelineKind = "joined" | "deployment" | "payment" | "invoice" | "support" | "automatic" | "incident";
export interface TimelineEvent { at: string; kind: TimelineKind; text: string; tone: "good" | "bad" | "neutral"; href: string | null }

/** One timeline of the account, newest first. */
export function accountTimeline(p: WorkspaceProfile, limit = 30): TimelineEvent[] {
  const out: TimelineEvent[] = [];
  const joined = [...p.members].sort((a, b) => a.joinedAt.localeCompare(b.joinedAt));
  joined.forEach((m, i) => out.push({ at: m.joinedAt, kind: "joined", text: i === 0 ? `Workspace created by ${m.email}` : `${m.email} joined as ${m.role.replace(/_/g, " ")}${m.accepted ? "" : " (invited)"}`, tone: "neutral", href: null }));
  for (const d of p.deployments) out.push({ at: d.at, kind: "deployment", text: `Deployment of ${d.repository} ${d.conclusion === "success" ? "succeeded" : d.conclusion === "failure" ? "failed" : (d.conclusion ?? d.status)}`, tone: d.conclusion === "success" ? "good" : d.conclusion === "failure" ? "bad" : "neutral", href: null });
  for (const x of p.payments) out.push({ at: x.at, kind: "payment", text: `Paid ${(x.cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" })} · ${x.what}${x.refundedCents ? ` (${(x.refundedCents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" })} refunded)` : ""}`, tone: "good", href: null });
  for (const inv of p.invoices) if (inv.overdue) out.push({ at: inv.dueAt, kind: "invoice", text: `Invoice of ${(inv.amountCents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" })} became overdue`, tone: "bad", href: inv.stripeUrl });
  for (const c of p.support) out.push({ at: c.lastAt, kind: "support", text: `${c.email} wrote to V19 Support about ${c.topic ?? "an unclassified topic"} · ${c.status}`, tone: c.waitingOnYou ? "bad" : "neutral", href: `/founder/support/${c.id}` });
  for (const a of p.automatic) out.push({ at: a.at, kind: "automatic", text: `V19: ${a.text}`, tone: a.failed ? "bad" : "neutral", href: null });
  for (const x of p.openIncidents) out.push({ at: x.at, kind: "incident", text: `Incident opened: ${x.title} (${x.severity})`, tone: "bad", href: null });
  return out.filter((e) => Number.isFinite(Date.parse(e.at))).sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}
