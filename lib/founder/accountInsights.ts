/**
 * Account insights (pure): for one workspace, the single next best action for the founder and one
 * timeline of everything that happened to it, newest first. Built from the workspace profile, so it
 * never reads anything the profile does not already show.
 */
import type { WorkspaceProfile } from "./workspaceLookup";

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
}

function ownerEmail(p: WorkspaceProfile): string | null {
  return p.members.find((m) => m.role === "owner" && m.accepted)?.email ?? p.members.find((m) => m.accepted)?.email ?? null;
}

function mail(p: WorkspaceProfile, subject: string): { href: string | null; hrefLabel: string | null } {
  const to = ownerEmail(p);
  return to ? { href: `mailto:${to}?subject=${encodeURIComponent(subject)}`, hrefLabel: `Email ${to}` } : { href: null, hrefLabel: null };
}

/** The one thing most worth the founder's time on this account, most urgent first. */
export function nextBestAction(p: WorkspaceProfile, now: Date): NextAction {
  const h = p.health;
  const overdue = p.invoices.filter((i) => i.overdue);
  if (p.plan?.status === "past_due" || overdue.length > 0) {
    return { id: "payment", tone: "urgent", title: "Get the failed payment fixed", detail: `${overdue.length ? `${overdue.length} invoice${overdue.length === 1 ? " is" : "s are"} overdue. ` : ""}V19 already sent the automatic failed-payment notice; a short personal note usually settles it.`, href: overdue[0]?.stripeUrl ?? p.plan?.stripeUrl ?? null, hrefLabel: overdue[0]?.stripeUrl || p.plan?.stripeUrl ? "Open in Stripe" : null };
  }
  if (p.plan?.cancelAtPeriodEnd) {
    const end = p.plan.currentPeriodEndsAt ? ` before ${shortDate(p.plan.currentPeriodEndsAt)}` : "";
    return { id: "cancel", tone: "urgent", title: `Ask why they are leaving${end}`, detail: "The plan is set to cancel. One honest question about what fell short often saves the account, and always teaches something.", ...mail(p, "Before you go: what could V19 do better?") };
  }
  const waiting = p.support.find((c) => c.waitingOnYou);
  if (waiting) return { id: "support", tone: "urgent", title: "Answer the support conversation waiting on you", detail: `${waiting.email} wrote about ${waiting.topic ?? "something V19 Support passed to you"}.`, href: `/founder/support/${waiting.id}`, hrefLabel: "Open the conversation" };
  if (p.openIncidents.length > 0) return { id: "incident", tone: "urgent", title: "Check in about the open incident", detail: `"${p.openIncidents[0].title}" is still open. A note that you are watching it builds trust.`, ...mail(p, `About "${p.openIncidents[0].title}"`) };
  const trialEnds = p.plan?.status === "trialing" && p.plan.trialEndsAt ? Date.parse(p.plan.trialEndsAt) : NaN;
  if (Number.isFinite(trialEnds) && trialEnds - now.getTime() <= 7 * DAY && trialEnds >= now.getTime()) {
    return { id: "trial", tone: "opportunity", title: `Trial ends ${shortDate(p.plan!.trialEndsAt!)}: help them decide`, detail: h.deployments30 > 0 ? `They ran ${h.deployments30} deployment${h.deployments30 === 1 ? "" : "s"} this month, so they have seen it work.` : "They have not deployed yet. Offer a 15-minute setup call.", ...mail(p, "Your V19 trial") };
  }
  if (p.deployments.length === 0) return { id: "activate", tone: "opportunity", title: "Help them run their first deployment", detail: "No deployment yet. V19 sends the automatic setup reminders; a personal offer to help converts better for larger teams.", ...mail(p, "Getting your first V19 deployment out") };
  const idleDays = h.lastActiveAt ? Math.floor((now.getTime() - Date.parse(h.lastActiveAt)) / DAY) : Infinity;
  if (h.paying && idleDays > 14) return { id: "quiet-paying", tone: "urgent", title: "Paying but quiet: reach out before the next invoice", detail: `No deployment or AI use for ${Number.isFinite(idleDays) ? `${idleDays} days` : "a long time"}. Ask what changed.`, ...mail(p, "Checking in from V19") };
  if (!h.paying && idleDays > 14) return { id: "quiet", tone: "opportunity", title: "Find out why they stopped", detail: `They deployed with V19, then went quiet ${Number.isFinite(idleDays) ? `${idleDays} days ago` : ""}. Offer help with the next release.`.replace(/\s+\./, "."), ...mail(p, "Can V19 help with your next release?") };
  if (!h.paying) return { id: "upgrade", tone: "opportunity", title: "Upgrade prospect: show what a paid plan adds", detail: `Active on the free plan with ${h.deployments30} deployment${h.deployments30 === 1 ? "" : "s"} this month and ${p.members.length} member${p.members.length === 1 ? "" : "s"}.`, ...mail(p, "What the paid V19 plan adds for your team") };
  return { id: "reference", tone: "steady", title: "Healthy paying customer: ask for a reference", detail: "They pay and use V19 every month. A quote, a logo or a short case study helps win the next regulated buyer.", ...mail(p, "Would you share how your team uses V19?") };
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
