import Link from "next/link";
import { HEALTH_LABEL, type HealthBand } from "@/lib/founder/operations";
import { workspaceLabel } from "@/lib/founder/business";
import type { WorkspaceProfile } from "@/lib/founder/workspaceLookup";
import { accountTimeline, nextBestAction, type NextAction, type TimelineEvent } from "@/lib/founder/accountInsights";
import { ACTION_TONE, ActionButton, DraftEmail } from "./DraftEmail";
import { WeeklyBars } from "./WeeklyBars";
import type { WorkspaceFeatures } from "@/lib/founder/featureAdoption";

const BAND_TONE: Record<HealthBand, string> = { healthy: "bg-emerald-400/15 text-emerald-200", watch: "bg-white/[0.04] text-zinc-100", at_risk: "bg-rose-400/15 text-rose-100", new: "bg-sky-400/15 text-sky-100" };
const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }) : "Never");
const ROLE_TEXT: Record<string, string> = { owner: "Owner", admin: "Admin", operator: "Operator", security_reviewer: "Security reviewer", finance_viewer: "Finance viewer", read_only: "Read only" };
const STATUS_TEXT: Record<string, string> = { active: "Active", trialing: "Trial", past_due: "Card payment failed", canceled: "Cancelled", incomplete: "Not finished", unpaid: "Unpaid" };
const link = "text-zinc-200 underline decoration-white/20 underline-offset-4 hover:decoration-white/60";

function Card({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
      <h2 id={id} className="text-base font-medium text-zinc-50">{title}</h2>
      {children}
    </section>
  );
}

/** Everything the founder needs about one workspace, in one place. */
/** `features` undefined leaves the card out; null says the records could not be read. */
export function WorkspaceProfileView({ p, features, notes, now = new Date() }: { p: WorkspaceProfile; features?: WorkspaceFeatures | null; notes?: React.ReactNode; now?: Date }) {
  const h = p.health;
  const action = nextBestAction(p, now, features);
  const timeline = accountTimeline(p);
  return (
    <div className="space-y-5 pb-10">
      <div>
        <Link href="/founder/workspaces" className="text-xs text-zinc-400 hover:text-white">← All workspaces</Link>
        <h1 className="mt-1 flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-tight">{workspaceLabel(p.organizationId)}<span className={`rounded px-2 py-0.5 text-xs font-normal ${BAND_TONE[h.band]}`}>{HEALTH_LABEL[h.band]}{h.band === "new" ? "" : ` · ${h.score}`}</span></h1>
        <p className="mt-1 font-mono text-xs text-zinc-500">{p.organizationId}</p>
        {h.reasons.length > 0 && <p className="mt-1 text-sm text-zinc-300">{h.reasons.join(" · ")}</p>}
      </div>

      <NextActionCard a={action} />

      {notes}

      <div className="grid gap-5 xl:grid-cols-2">
        <Card id="plan-heading" title="Plan and money">
          {p.plan ? (
            <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
              <div><dt className="text-xs text-zinc-500">Plan</dt><dd className="capitalize text-zinc-100">{p.plan.tier}</dd></div>
              <div><dt className="text-xs text-zinc-500">Status</dt><dd className="text-zinc-100">{STATUS_TEXT[p.plan.status] ?? p.plan.status}{p.plan.cancelAtPeriodEnd ? " · set to cancel" : ""}</dd></div>
              {p.plan.trialEndsAt && <div><dt className="text-xs text-zinc-500">Trial ends</dt><dd className="text-zinc-100">{date(p.plan.trialEndsAt)}</dd></div>}
              {p.plan.currentPeriodEndsAt && <div><dt className="text-xs text-zinc-500">Current period ends</dt><dd className="text-zinc-100">{date(p.plan.currentPeriodEndsAt)}</dd></div>}
              <div><dt className="text-xs text-zinc-500">Invoices waiting</dt><dd className={p.owedCents > 0 ? "text-zinc-300" : "text-zinc-100"}>{usd(p.owedCents)}</dd></div>
              <div><dt className="text-xs text-zinc-500">In Stripe</dt><dd>{p.plan.stripeUrl ? <a href={p.plan.stripeUrl} target="_blank" rel="noreferrer" className={link}>Open customer</a> : <span className="text-zinc-400">No Stripe customer</span>}</dd></div>
            </dl>
          ) : <p className="mt-3 text-sm text-zinc-400">Free workspace: no paid plan on record.</p>}
          {p.invoices.length > 0 && (
            <table className="mt-4 w-full text-left text-xs">
              <thead className="text-zinc-500"><tr><th className="py-1 font-normal">Due</th><th className="py-1 font-normal">Amount</th><th className="py-1 font-normal">Status</th><th className="py-1"><span className="sr-only">Stripe</span></th></tr></thead>
              <tbody className="divide-y divide-white/[0.06]">{p.invoices.map((inv) => (
                <tr key={inv.stripeInvoiceId}>
                  <td className="py-1.5 text-zinc-300">{date(inv.dueAt)}</td>
                  <td className="py-1.5 text-zinc-200">{usd(inv.amountCents)}</td>
                  <td className={`py-1.5 ${inv.overdue ? "text-rose-200" : "text-zinc-300"}`}>{inv.status === "paid" ? `Paid ${date(inv.paidAt)}` : inv.overdue ? "Overdue" : inv.status === "open" ? "Waiting" : inv.status}{inv.livemode ? "" : " (test)"}</td>
                  <td className="py-1.5 text-right">{inv.stripeUrl && <a href={inv.stripeUrl} target="_blank" rel="noreferrer" className={link}>Open in Stripe</a>}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </Card>

        <Card id="people-heading" title={`People (${p.members.length})`}>
          {p.members.length === 0 ? <p className="mt-3 text-sm text-zinc-400">No members on record.</p> : (
            <ul className="mt-3 space-y-1.5 text-sm">{p.members.map((m, i) => (
              <li key={i} className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="min-w-0 truncate text-zinc-100">{m.name ? `${m.name} · ` : ""}<a href={`mailto:${m.email}`} className={link}>{m.email}</a>{!m.accepted && m.role !== "owner" && <span className="ml-2 text-xs text-zinc-500">invited, not joined</span>}</span>
                <span className="text-xs text-zinc-400">{ROLE_TEXT[m.role] ?? m.role} · joined {date(m.joinedAt)}</span>
              </li>
            ))}</ul>
          )}
        </Card>

        <Card id="activity-heading" title="Activity, last 30 days">
          <dl className="mt-3 grid grid-cols-3 gap-3 text-sm">
            <div><dt className="text-xs text-zinc-500">Deployments</dt><dd className="text-zinc-100">{h.deployments30}</dd></div>
            <div><dt className="text-xs text-zinc-500">AI requests</dt><dd className="text-zinc-100">{h.aiCalls30}</dd></div>
            <div><dt className="text-xs text-zinc-500">Last active</dt><dd className="text-zinc-100">{date(h.lastActiveAt)}</dd></div>
          </dl>
          {p.deployments.length > 0 && (
            <ul className="mt-4 space-y-1 text-xs">{p.deployments.map((d, i) => (
              <li key={i} className="flex justify-between gap-2"><span className="truncate text-zinc-300">{d.repository}</span><span className={d.conclusion === "failure" ? "text-rose-200" : "text-zinc-400"}>{d.conclusion ?? d.status} · {date(d.at)}</span></li>
            ))}</ul>
          )}
          {p.openIncidents.length > 0 && (
            <div className="mt-4"><h3 className="text-xs text-zinc-500">Open incidents</h3>
              <ul className="mt-1 space-y-1 text-xs">{p.openIncidents.map((x, i) => <li key={i} className="text-zinc-100">{x.title} <span className="text-zinc-500">({x.severity}, {date(x.at)})</span></li>)}</ul>
            </div>
          )}
        </Card>

        <Card id="payments-heading" title="Payments">
          <p className="mt-2 text-sm text-zinc-300">Net paid in the last 12 months: <span className="font-medium text-zinc-50">{usd(p.paid12mCents)}</span></p>
          {p.payments.length === 0 ? <p className="mt-3 text-sm text-zinc-400">No payments on record.</p> : (
            <ul className="mt-3 space-y-1 text-xs">{p.payments.map((x, i) => (
              <li key={i} className="flex justify-between gap-3"><span className="text-zinc-300">{x.what}</span><span className="shrink-0 text-zinc-400">{usd(x.cents)}{x.refundedCents ? <span className="text-zinc-100"> · {usd(x.refundedCents)} refunded</span> : null} · {date(x.at)}</span></li>
            ))}</ul>
          )}
          <p className="mt-3 text-[11px] text-zinc-500">AI credit and add-on purchases, and usage billing sent to Stripe. All workspaces by month: <Link href="/founder/money" className={link}>Money by month</Link>.</p>
        </Card>

        <Card id="support-heading" title="Support conversations">
          {p.support.length === 0 ? <p className="mt-3 text-sm text-zinc-400">No member wrote to V19 Support in the last 90 days.</p> : (
            <ul className="mt-3 space-y-1.5 text-xs">{p.support.map((c) => (
              <li key={c.id} className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
                <span className="min-w-0 truncate"><Link href={`/founder/support/${c.id}`} className={link}>{c.topic ?? "Not classified"}</Link> <span className="text-zinc-500">from {c.email}</span></span>
                <span className={`shrink-0 ${c.waitingOnYou ? "text-zinc-100" : "text-zinc-400"}`}>{c.status} · {date(c.lastAt)}</span>
              </li>
            ))}</ul>
          )}
          <p className="mt-3 text-[11px] text-zinc-500">Conversations from this workspace&apos;s members in the last 90 days, matched by email address.</p>
        </Card>

        {features !== undefined && <FeaturesCard f={features} />}

        <Card id="automatic-heading" title="Done automatically for this workspace">
          {p.automatic.length === 0 ? <p className="mt-3 text-sm text-zinc-400">Nothing recorded in the last 30 days.</p> : (
            <ul className="mt-3 space-y-1.5 text-xs">{p.automatic.map((a, i) => (
              <li key={i} className="flex justify-between gap-3"><span className={a.failed ? "text-rose-200" : "text-zinc-200"}>{a.text}</span><span className="shrink-0 text-zinc-500">{date(a.at)}</span></li>
            ))}</ul>
          )}
          <p className="mt-3 text-[11px] text-zinc-500">The same records as the Done automatically page, for this workspace only.</p>
        </Card>
      </div>

      <Timeline events={timeline} />
    </div>
  );
}


/** Which V19 features this workspace used in the last 60 days, from its own feature records. */
function FeaturesCard({ f }: { f: WorkspaceFeatures | null }) {
  return (
    <Card id="features-heading" title="Features in use">
      {f === null ? <p className="mt-3 text-sm text-zinc-400">These records could not be read right now, so nothing here means unused.</p> : (
        <>
          {f.used.length === 0 ? <p className="mt-3 text-sm text-zinc-400">None of the tracked features used in the last 60 days.</p> : (
            <ul className="mt-3 space-y-1.5 text-xs">{f.used.map((u) => {
              const change = u.last30 === 0 ? { text: "stopped this month", cls: "text-rose-200" } : u.prev30 === 0 ? { text: "new this month", cls: "text-emerald-200" } : u.last30 > u.prev30 ? { text: `up from ${u.prev30}`, cls: "text-emerald-200" } : u.last30 < u.prev30 ? { text: `down from ${u.prev30}`, cls: "text-rose-200" } : { text: "same as before", cls: "text-zinc-400" };
              return (
                <li key={u.id} className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
                  <span className="min-w-0 text-zinc-100">{u.label} <span className="text-zinc-500">{u.last30} in 30 days</span></span>
                  <span className="flex shrink-0 items-center gap-2">{u.weekly && <WeeklyBars weekly={u.weekly} unit="use" />}<span><span className={change.cls}>{change.text}</span><span className="text-zinc-500"> · last {date(u.lastAt)}</span></span></span>
                </li>
              );
            })}</ul>
          )}
          {f.unused.length > 0 && <p className="mt-3 text-xs text-zinc-400">Not used in 60 days: {f.unused.join(", ")}.</p>}
          {f.notRead.length > 0 && <p className="mt-1 text-xs text-zinc-400">Not read: {f.notRead.join(", ")}.</p>}
        </>
      )}
      <p className="mt-3 text-[11px] text-zinc-500">Counts are records each feature writes when used (a secret read, a flag switched, a slot booked); the small bars show uses per week over the last 8 weeks. Across all workspaces: <Link href="/founder/usage#adoption-heading" className={link}>Feature adoption</Link>.</p>
    </Card>
  );
}

/** The one thing most worth doing on this account, with the place to do it. */
function NextActionCard({ a }: { a: NextAction }) {
  const t = ACTION_TONE[a.tone];
  return (
    <section aria-labelledby="next-action-heading" className={`rounded-2xl border bg-white/[0.02] p-5 ${t.cls}`}>
      <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-[0.12em] text-zinc-400"><span aria-hidden className={`h-1.5 w-1.5 rounded-full ${t.dot}`} />Next best action · {t.label}</p>
      <h2 id="next-action-heading" className="mt-1 text-lg font-semibold tracking-tight text-zinc-50">{a.title}</h2>
      <p className="mt-1 max-w-3xl text-sm text-zinc-300">{a.detail}</p>
      {a.draft && <DraftEmail draft={a.draft} />}
      <ActionButton a={a} />
    </section>
  );
}

const DOT: Record<TimelineEvent["tone"], string> = { good: "bg-emerald-300", bad: "bg-rose-300", neutral: "bg-zinc-500" };

/** Everything that happened to the account, newest first. */
function Timeline({ events }: { events: TimelineEvent[] }) {
  return (
    <section aria-labelledby="timeline-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
      <h2 id="timeline-heading" className="text-base font-medium text-zinc-50">Timeline</h2>
      {events.length === 0 ? <p className="mt-3 text-sm text-zinc-400">Nothing recorded yet.</p> : (
        <ol className="relative mt-4 space-y-3 border-l border-white/10 pl-5">{events.map((e, i) => (
          <li key={i} className="relative text-sm">
            <span aria-hidden className={`absolute -left-[23.5px] top-1.5 h-2 w-2 rounded-full ring-4 ring-[#0f0f0f] ${DOT[e.tone]}`} />
            <p className="text-zinc-200">{e.href ? <a href={e.href} className={link}>{e.text}</a> : e.text}</p>
            <p className="text-[11px] text-zinc-500">{date(e.at)}</p>
          </li>
        ))}</ol>
      )}
    </section>
  );
}
