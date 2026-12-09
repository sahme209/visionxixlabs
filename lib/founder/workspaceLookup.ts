/**
 * One workspace on one page for the founder (pure): find it by part of its id or a member's email,
 * then see its plan, people, money, activity and what V19 did for it automatically.
 */
import { usageChange, type UsageChange, type WindowCounts } from "./usageDrop";
import { stripeLink } from "./billingFollowUps";
import { workspaceHealth, type WorkspaceHealth } from "./operations";
import { automationSummary, type AuditRow, type AutomationEntry } from "./automationLog";
import { SOURCE_TEXT, type MoneySource } from "./monthlyMoney";
import { STATUS_TEXT, type Conversation } from "./supportOverview";

export type LookupQuery = { kind: "email"; value: string } | { kind: "id"; value: string };

/** A search box value, or null when it cannot be a workspace id fragment or an email. */
export function parseLookupQuery(raw: string | null | undefined): LookupQuery | null {
  const q = (raw ?? "").trim().replace(/^Workspace\s*/i, "").replace(/^…/, "").trim();
  if (q.length < 3 || q.length > 120) return null;
  if (q.includes("@")) return /^[^\s@]+@[^\s@]*$/.test(q) ? { kind: "email", value: q.toLowerCase() } : null;
  return /^[A-Za-z0-9_-]{4,64}$/.test(q) ? { kind: "id", value: q } : null;
}

/** Workspace ids are opaque tokens; anything else in the URL is refused before a read. */
export const isWorkspaceId = (id: string) => /^[A-Za-z0-9_-]{1,64}$/.test(id);

export interface ProfileInput {
  organizationId: string;
  plan: { tier: string; status: string; trialEndsAt: string | null; currentPeriodEndsAt: string | null; cancelAtPeriodEnd: boolean; stripeCustomerId: string | null } | null;
  members: Array<{ email: string; name: string | null; role: string; joinedAt: string; accepted: boolean }>;
  invoices: Array<{ amountCents: number; status: string; dueAt: string; paidAt: string | null; stripeInvoiceId: string; livemode: boolean }>;
  deployments: Array<{ repository: string; conclusion: string | null; status: string; at: string }>;
  deployments30: number; failedDeployments30: number;
  aiCalls30: number; lastActiveAt: string | null;
  openIncidents: Array<{ title: string; severity: string; at: string }>;
  negativeFeedback30: number;
  /** System audit rows that name this workspace; described with the same wording as the Done automatically page. */
  automatic: AuditRow[];
  testMode: boolean;
  /** Payments from this workspace, any order; refunds already known on each. Optional for older callers. */
  payments?: Array<{ source: MoneySource; at: string; cents: number; refundedCents: number }>;
  /** V19 Support conversations started by this workspace's members. */
  support?: Conversation[];
  /** Counted activity (usage events plus deployments) in the last 28 days and the 28 before. */
  activity?: WindowCounts;
}

export interface WorkspaceProfile {
  organizationId: string;
  health: WorkspaceHealth;
  plan: ProfileInput["plan"] & { stripeUrl: string | null } | null;
  members: ProfileInput["members"];
  invoices: Array<ProfileInput["invoices"][number] & { overdue: boolean; stripeUrl: string | null }>;
  owedCents: number;
  deployments: ProfileInput["deployments"];
  openIncidents: ProfileInput["openIncidents"];
  automatic: AutomationEntry[];
  /** Net paid over the last 12 months, and the latest payments, newest first. */
  paid12mCents: number;
  payments: Array<{ what: string; at: string; cents: number; refundedCents: number }>;
  support: Array<{ id: string; email: string; topic: string | null; status: string; lastAt: string; waitingOnYou: boolean }>;
  /** Last 4 weeks against the 4 before, when it was read. */
  activity?: UsageChange | null;
}

const ROLE_ORDER = ["owner", "admin", "operator", "security_reviewer", "finance_viewer", "read_only"];

export function workspaceProfile(i: ProfileInput, now: Date): WorkspaceProfile {
  const firstJoined = i.members.reduce<string | null>((min, m) => (!min || m.joinedAt < min ? m.joinedAt : min), null);
  const health = workspaceHealth({
    organizationId: i.organizationId, tier: i.plan?.tier ?? null, planStatus: i.plan?.status ?? null, cancelAtPeriodEnd: i.plan?.cancelAtPeriodEnd ?? false, trialEndsAt: i.plan?.trialEndsAt ?? null,
    members: i.members.length, createdAt: firstJoined ?? now.toISOString(), lastActiveAt: i.lastActiveAt,
    deployments30: i.deployments30, failedDeployments30: i.failedDeployments30, aiCalls30: i.aiCalls30,
    openIncidents: i.openIncidents.length, negativeFeedback30: i.negativeFeedback30,
  }, now);
  const invoices = i.invoices.map((inv) => ({
    ...inv,
    overdue: inv.status === "open" && Date.parse(inv.dueAt) < now.getTime(),
    stripeUrl: stripeLink({ stripeInvoiceId: inv.stripeInvoiceId }, !inv.livemode),
  }));
  return {
    organizationId: i.organizationId,
    health,
    plan: i.plan ? { ...i.plan, stripeUrl: stripeLink({ stripeCustomerId: i.plan.stripeCustomerId }, i.testMode) } : null,
    members: [...i.members].sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || a.joinedAt.localeCompare(b.joinedAt)),
    invoices,
    owedCents: invoices.filter((inv) => inv.status === "open").reduce((sum, inv) => sum + inv.amountCents, 0),
    deployments: i.deployments,
    openIncidents: i.openIncidents,
    automatic: automationSummary(i.automatic, now, 20).entries,
    paid12mCents: (i.payments ?? []).filter((x) => Date.parse(x.at) >= now.getTime() - 365 * 86_400_000).reduce((t, x) => t + x.cents - Math.min(x.refundedCents, x.cents), 0),
    payments: [...(i.payments ?? [])].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 10).map((x) => ({ what: SOURCE_TEXT[x.source], at: x.at, cents: x.cents, refundedCents: Math.min(x.refundedCents, x.cents) })),
    support: [...(i.support ?? [])].sort((a, b) => b.lastAt.localeCompare(a.lastAt)).slice(0, 10).map((c) => ({ id: c.id, email: c.email, topic: c.topic, status: c.status === "escalated" && !c.waitingOnYou ? "Passed to you · answered" : STATUS_TEXT[c.status], lastAt: c.lastAt, waitingOnYou: c.waitingOnYou })),
    activity: i.activity ? usageChange(i.activity) : null,
  };
}
