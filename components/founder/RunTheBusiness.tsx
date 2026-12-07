import Link from "next/link";
import type { FounderOperations } from "@/lib/founder/founderOperations";
import { HEALTH_LABEL, attentionItems, type HealthBand } from "@/lib/founder/operations";
import { workspaceLabel } from "@/lib/founder/business";
import { checklistProgress } from "@/lib/founder/ownerChecklist";
import { KIND_LABEL, describeWhen } from "@/lib/founder/billingFollowUps";
import { AutoRefresh } from "./AutoRefresh";
import { OwnerChecklist } from "./OwnerChecklist";
import { ContactRequests } from "./ContactRequests";
import { SecurityChecks } from "./SecurityChecks";
import { securityAttention, type SecurityPosture } from "@/lib/founder/securityPosture";
import { engineAttention } from "@/lib/engine/engineStatus";
import type { EngineOverview } from "@/lib/engine/engineOverview.server";

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: cents < 10_000 ? 2 : 0 }).format(cents / 100);
const num = (n: number) => n.toLocaleString("en-US");

function Section({ id, title, intro, children, unavailable }: { id: string; title: string; intro: string; children: React.ReactNode; unavailable: boolean }) {
  return (
    <section aria-labelledby={id} id={id.replace(/-heading$/, "")} className="scroll-mt-4 rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
      <h2 id={id} className="text-base font-medium text-zinc-50">{title}</h2>
      <p className="mt-0.5 text-xs text-zinc-500">{intro}</p>
      {unavailable ? <p role="status" className="mt-4 text-sm text-zinc-300">These records could not be read right now. Nothing is shown rather than an estimate.</p> : children}
    </section>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "failure" | "attention" | null }) {
  return (
    <div>
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className={`tabular-nums ${tone === "failure" ? "text-rose-300" : tone === "attention" ? "text-zinc-300" : "text-zinc-50"}`}>{value}</dd>
      {sub && <dd className="text-[11px] text-zinc-500">{sub}</dd>}
    </div>
  );
}

const AREA_TEXT = { money: "Money", platform: "Platform", customers: "Customers", owner: "Your list", security: "Security", engine: "Engine" } as const;
const BAND_TONE: Record<HealthBand, string> = { healthy: "bg-emerald-400/15 text-emerald-200", watch: "bg-white/[0.04] text-zinc-100", at_risk: "bg-rose-400/15 text-rose-100", new: "bg-sky-400/15 text-sky-100" };
const ago = (iso: string | null, now: Date) => { if (!iso) return "Never"; const d = Math.floor((now.getTime() - Date.parse(iso)) / 86_400_000); return d <= 0 ? "Today" : d === 1 ? "Yesterday" : `${d} days ago`; };

/** The founder's operations page: what needs attention, money, platform health and the owner's own list. */
/** One line on how far a release has reached installed apps through in-app updates. */
const STRIPE_EVENT_TEXT: Record<string, string> = {
  "invoice.paid": "invoices paid", "invoice.payment_failed": "payments failed", "invoice.payment_succeeded": "payments succeeded", "invoice.finalized": "invoices issued",
  "checkout.session.completed": "checkouts completed", "customer.subscription.created": "plans started", "customer.subscription.updated": "plans changed",
  "customer.subscription.deleted": "plans ended", "customer.subscription.trial_will_end": "trials ending", "charge.refunded": "refunds", "charge.dispute.created": "disputes opened",
};
/** Stripe event names in plain words; unknown names fall back to the name itself with dots and underscores as spaces. */
export function stripeEventText(type: string): string {
  return STRIPE_EVENT_TEXT[type] ?? type.replace(/[._]/g, " ");
}

export function rolloutText(rollout: FounderOperations["updateRollout"], version: string): string {
  if (!rollout) return "Not available right now";
  const state = rollout[version];
  if (!state) return "Download only";
  if (state.status === "pulled") return `Withdrawn${state.reason ? `: ${state.reason}` : ""}`;
  if (state.status === "paused") return `Paused${state.reason ? `: ${state.reason}` : ""}`;
  if (state.percent >= 100) return "Everyone";
  const next = state.nextStepAt && state.nextStepPercent !== null ? `, ${state.nextStepPercent}% from ${new Date(state.nextStepAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : "";
  return `${state.percent}% of installs${next}`;
}

export function RunTheBusiness({ data, security, engine }: { data: FounderOperations; security?: SecurityPosture | null; engine?: Pick<EngineOverview, "jobs" | "recorded"> | null }) {
  const { money: m, platform: p, checklist, customers: cu, releases: rel, updateRollout, website, costs, leads, billing } = data;
  const now = new Date(data.generatedAt);
  const progress = checklist ? checklistProgress(checklist.state, now) : null;
  const attention = [...attentionItems(m, p, progress, now, cu?.payingAtRisk ?? 0, leads?.waitingOverDay ?? 0), ...(security ? securityAttention(security) : []), ...engineAttention(engine ?? null)]
    .sort((a, b) => (a.tone === b.tone ? 0 : a.tone === "failure" ? -1 : 1));
  return (
    <div className="space-y-5 pb-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-semibold tracking-tight">Run the business</h1><p className="mt-1 text-sm text-zinc-400">Money coming in and at risk, how the platform is holding up, and the few things only you can do.</p></div>
        <AutoRefresh generatedAt={data.generatedAt} />
      </div>

      <section aria-labelledby="attention-heading" className="rounded-2xl border border-white/10 bg-white/[0.04] p-5">
        <h2 id="attention-heading" className="text-base font-medium text-zinc-50">Needs attention</h2>
        {attention.length === 0 ? <p className="mt-2 text-sm text-emerald-300">Nothing needs you right now.</p> : (
          <ul className="mt-2 space-y-1.5">{attention.map((a, i) => (
            <li key={i} className="flex items-start gap-2 text-sm">
              <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${a.tone === "failure" ? "bg-rose-400" : "bg-amber-300"}`} aria-hidden="true" />
              <span><span className="mr-1.5 text-xs text-zinc-500">{AREA_TEXT[a.area]}</span>{a.href ? <a href={a.href} className="text-zinc-100 underline decoration-white/20 underline-offset-4 hover:decoration-white/60" {...(a.href.startsWith("http") ? { target: "_blank", rel: "noreferrer" } : {})}>{a.text}</a> : <span className="text-zinc-100">{a.text}</span>}</span>
            </li>
          ))}</ul>
        )}
      </section>

      <div className="grid gap-5 xl:grid-cols-2">
        <Section id="money-heading" title="Money operations" intro="From the billing records Stripe sends V19: invoices waiting to be paid, failed card payments, refunds and disputes." unavailable={m === null}>
          {m && <>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <Stat label="Open invoices" value={num(m.openInvoices)} sub={usd(m.openInvoiceCents)} />
              <Stat label="Past due" value={num(m.overdueInvoices)} sub={usd(m.overdueInvoiceCents)} tone={m.overdueInvoices ? "failure" : null} />
              <Stat label="Failed card payments" value={num(m.pastDuePlans)} sub="Workspaces past due" tone={m.pastDuePlans ? "attention" : null} />
              <Stat label="Trials ending in 7 days" value={num(m.trialsEndingSoon)} />
              <Stat label="Set to cancel" value={num(m.cancellingPlans)} tone={m.cancellingPlans ? "attention" : null} />
              <Stat label="Refunds, 30 days" value={num(m.refunds30)} sub={usd(m.refunds30Cents)} />
              <Stat label="Open card disputes" value={num(m.openDisputes)} sub={m.openDisputes ? usd(m.openDisputeCents) : undefined} tone={m.openDisputes ? "failure" : null} />
              <Stat label="Disputes lost, all time" value={num(m.lostDisputes)} />
              <Stat label="Stripe events, 7 days" value={num(m.stripeEvents7)} sub={m.lastStripeEventAt ? `Last ${new Date(m.lastStripeEventAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : "None received yet"} />
            </dl>
            {m.stripeEventTypes7.length > 0 && <p className="mt-3 text-[11px] text-zinc-500">Stripe this week: {m.stripeEventTypes7.map((t) => `${stripeEventText(t.type)} ${num(t.count)}`).join(" · ")}</p>}
          </>}
        </Section>

        <Section id="platform-heading" title="Platform health" intro="Every customer workspace over the last 7 days: deployments, incidents, webhooks sent to customers and audit log streams." unavailable={p === null}>
          {p && <>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <Stat label="Deployments, 7 days" value={num(p.deployments7)} sub={p.deploymentFailurePct === null ? "None finished" : `${p.deploymentFailurePct}% failed`} tone={p.deploymentFailurePct !== null && p.deploymentFailurePct >= 20 ? "attention" : null} />
              <Stat label="Open status incidents" value={num(p.openStatusIncidents)} tone={p.openStatusIncidents ? "failure" : null} />
              <Stat label="Open deployment incidents" value={num(p.openDeploymentIncidents.reduce((t, x) => t + x.count, 0))} sub={p.openDeploymentIncidents.map((x) => `${num(x.count)} ${x.severity}`).join(" · ") || undefined} />
              <Stat label="Webhooks delivered, 7 days" value={p.webhookAttempts7 ? `${num(p.webhookDelivered7)} of ${num(p.webhookAttempts7)}` : "None sent"} sub="Delivery attempts, counting retries" />
              <Stat label="Webhooks given up" value={num(p.webhookGaveUp7)} tone={p.webhookGaveUp7 ? "attention" : null} />
              <Stat label="Audit log streams" value={num(p.auditStreams)} sub={p.auditStreamsFailing ? `${num(p.auditStreamsFailing)} failing` : "All delivering"} tone={p.auditStreamsFailing ? "attention" : null} />
            </dl>
            {p.byConclusion7.length > 0 && <p className="mt-3 text-[11px] text-zinc-500">Deployment results: {p.byConclusion7.map((c) => `${c.conclusion.replaceAll("_", " ")} ${num(c.count)}`).join(" · ")}</p>}
            <p className="mt-2 text-[11px] text-zinc-500">Uptime and incidents customers see are on the <Link href="/status" className="underline underline-offset-4">status page</Link>.</p>
          </>}
        </Section>
      </div>

      <Section id="billing-follow-ups-heading" title="Billing follow-ups" intro="The invoices, failed card payments, trials and cancellations behind the money totals above, most urgent first. Each row says what is already happening automatically, and says so plainly when nothing is yet." unavailable={billing === null}>
        {billing && (billing.length === 0 ? <p className="mt-3 text-sm text-emerald-300">Nothing in progress: no overdue invoices, failed cards, trials ending this week or cancellations.</p> : <>
          <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[640px] text-left text-xs">
            <caption className="sr-only">Billing follow-ups, most urgent first</caption>
            <thead className="text-zinc-500"><tr>{["What", "Workspace", "Amount", "When", "Handled automatically", ""].map((h, i) => <th key={i} scope="col" className={`pb-1.5 pr-3 font-normal ${i === 2 ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-white/[0.06]">{billing.map((f, i) => (
              <tr key={`${f.kind}-${f.organizationId}-${i}`} className="align-top">
                <td className={`py-1.5 pr-3 ${f.kind === "overdue_invoice" ? "text-rose-300" : f.kind === "failed_payment" || f.kind === "cancelling" ? "text-zinc-300" : "text-zinc-200"}`}>{KIND_LABEL[f.kind]}</td>
                <td className="py-1.5 pr-3 text-zinc-300"><Link href={`/founder/workspaces/${f.organizationId}`} className="hover:text-white hover:underline">{workspaceLabel(f.organizationId)}</Link></td>
                <td className="py-1.5 pr-3 text-right tabular-nums text-zinc-200">{f.amountCents !== undefined ? usd(f.amountCents) : ""}</td>
                <td className="py-1.5 pr-3 text-zinc-400">{describeWhen(f)}</td>
                <td className={`py-1.5 pr-3 ${f.automatic ? "text-zinc-400" : "text-zinc-300"}`}>{f.handled}</td>
                <td className="py-1.5 text-right">{f.stripeUrl && <a href={f.stripeUrl} target="_blank" rel="noreferrer" className="whitespace-nowrap text-zinc-200 underline decoration-white/20 underline-offset-4 hover:decoration-white/60">Open in Stripe</a>}</td>
              </tr>
            ))}</tbody>
          </table></div>
          <p className="mt-2 text-[11px] text-zinc-500">Showing up to 50. Workspaces are shown by the end of their id; open one to see its people, invoices and activity.</p>
        </>)}
      </Section>

      {security !== undefined && (
        <Section id="security-checks-heading" title="Security checks" intro="The checks V19 runs on itself automatically: daily configuration checks, hourly sealing of the audit trail, and whether the signing and encryption keys are set." unavailable={security === null}>
          {security && <SecurityChecks data={security} />}
        </Section>
      )}

      <Section id="costs-heading" title="Monthly costs and margin" intro="What running the company costs each month against what it collects. Tools and paid time come from the operations map, where you enter them; AI provider cost and revenue are recorded." unavailable={costs === null}>
        {costs && (() => {
          const spend = costs.mappedToolsCents + costs.mappedLaborCents + costs.aiProviderCost30Cents;
          const net = costs.revenue30Cents - spend;
          return <>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
              <Stat label="Revenue, 30 days" value={usd(costs.revenue30Cents)} />
              <Stat label="Tools, per month" value={usd(costs.mappedToolsCents)} sub="From the operations map" />
              <Stat label="Paid time, per month" value={usd(costs.mappedLaborCents)} sub="From the operations map" />
              <Stat label="AI provider cost, 30 days" value={usd(costs.aiProviderCost30Cents)} sub="Recorded per call" />
              <Stat label="Net, per month" value={`${net < 0 ? "−" : ""}${usd(Math.abs(net))}`} sub={net < 0 ? "Spending more than collected" : "Collecting more than spent"} tone={net < 0 ? "attention" : null} />
            </dl>
            {!costs.mapSaved && <p className="mt-2 text-[11px] text-zinc-300">The operations map has not been saved yet, so tools and paid time show the starting draft. Add real costs on the <Link href="/founder/blueprint" className="underline underline-offset-4">operations map</Link>.</p>}
            {costs.mapSaved && costs.mappedToolsCents === 0 && <p className="mt-2 text-[11px] text-zinc-500">No tool costs entered yet. Add hosting, database and other subscriptions on the <Link href="/founder/blueprint" className="underline underline-offset-4">operations map</Link>.</p>}
          </>;
        })()}
      </Section>

      <Section id="releases-heading" title="V19 releases" intro="What customers install and run: the website build that is live now, the desktop releases on the public download page with how often each was downloaded, and how far each release has reached installed apps through in-app updates." unavailable={false}>
        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <Stat label="Live website build" value={website.commit ?? "Not reported"} sub={website.commit ? `From ${website.ref ?? "an unnamed branch"}` : "Only shown on the hosted site"} />
          {rel ? <>
            <Stat label="Latest desktop version" value={rel.latest ? rel.latest.version : "None published"} sub={rel.daysSinceLatest === null ? undefined : rel.daysSinceLatest === 0 ? "Published today" : `Published ${rel.daysSinceLatest} day${rel.daysSinceLatest === 1 ? "" : "s"} ago`} tone={rel.daysSinceLatest !== null && rel.daysSinceLatest > 30 ? "attention" : null} />
            <Stat label="Desktop releases, 30 days" value={num(rel.releases30)} />
            <Stat label="Installer downloads, all time" value={num(rel.downloadsAllTime)} sub="Direct downloads only; Microsoft Store installs are counted by Microsoft" />
          </> : <div className="col-span-3"><dt className="text-xs text-zinc-500">Desktop releases</dt><dd role="status" className="text-sm text-zinc-300">The public release list could not be read right now.</dd></div>}
        </dl>
        {rel && rel.recent.length > 0 && <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[480px] text-left text-xs">
          <caption className="sr-only">Recent desktop releases and installer downloads</caption>
          <thead className="text-zinc-500"><tr><th scope="col" className="pb-1.5 pr-3 font-normal">Version</th><th scope="col" className="pb-1.5 pr-3 font-normal">Published</th><th scope="col" className="pb-1.5 pr-3 text-right font-normal">Downloads</th><th scope="col" className="pb-1.5 pr-3 font-normal">By platform</th><th scope="col" className="pb-1.5 font-normal">In-app updates</th></tr></thead>
          <tbody className="divide-y divide-white/[0.06]">{rel.recent.map((r) => <tr key={r.version}>
            <th scope="row" className="py-1.5 pr-3 font-normal"><a href={r.url} target="_blank" rel="noreferrer" className="text-zinc-200 underline decoration-white/20 underline-offset-4">{r.version}</a></th>
            <td className="py-1.5 pr-3 text-zinc-300">{new Date(r.publishedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</td>
            <td className="py-1.5 pr-3 text-right tabular-nums text-zinc-300">{num(r.downloads)}</td>
            <td className="py-1.5 pr-3 text-zinc-400">{r.byPlatform.map((x) => `${x.platform} ${num(x.downloads)}`).join(" · ") || "—"}</td>
            <td className={`py-1.5 ${updateRollout?.[r.version]?.status === "live" || !updateRollout?.[r.version] ? "text-zinc-400" : "text-zinc-300"}`}>{rolloutText(updateRollout, r.version)}</td>
          </tr>)}</tbody>
        </table></div>}
        {rel && <p className="mt-2 text-[11px] leading-5 text-zinc-500">To pause, speed up or withdraw a release, run <a href="https://github.com/sahme209/visionxixlabs/actions/workflows/desktop-update-rollout.yml" target="_blank" rel="noreferrer" className="underline decoration-white/20 underline-offset-4 hover:text-zinc-300">Desktop update rollout</a>. Withdrawing moves installs on that release back to the newest good one.</p>}
      </Section>

      <Section id="customer-health-heading" title="Customer health" intro="Every workspace scored from 100, losing points for failed payments, cancelling, going quiet, failing deployments, open incidents and frustrated feedback. Paying workspaces come first, lowest score on top." unavailable={cu === null}>
        {cu && <>
          <p className="mt-3 text-xs text-zinc-400">{(Object.keys(HEALTH_LABEL) as HealthBand[]).map((b) => `${num(cu.bands[b])} ${HEALTH_LABEL[b].toLowerCase()}`).join(" · ")}</p>
          {cu.rows.length === 0 ? <p className="mt-3 text-sm text-zinc-500">No workspaces yet.</p> : (
            <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[640px] text-left text-xs">
              <caption className="sr-only">Workspaces by health, paying first, lowest score first</caption>
              <thead className="text-zinc-500"><tr>{["Workspace", "Plan", "Health", "Last active", "Deployments, 30 days", "AI calls, 30 days", "Why"].map((h, i) => <th key={h} scope="col" className={`pb-1.5 pr-3 font-normal ${i >= 4 && i <= 5 ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-white/[0.06]">{cu.rows.map((h) => (
                <tr key={h.organizationId}>
                  <th scope="row" className="py-1.5 pr-3 font-normal text-zinc-200"><Link href={`/founder/workspaces/${h.organizationId}`} className="hover:text-white hover:underline">{workspaceLabel(h.organizationId)}</Link><span className="block text-[11px] text-zinc-500">{num(h.members)} member{h.members === 1 ? "" : "s"}</span></th>
                  <td className="py-1.5 pr-3 text-zinc-300">{h.tier ?? "No plan"}{h.paying && <span className="ml-1 text-[10px] text-emerald-300">paying</span>}</td>
                  <td className="py-1.5 pr-3"><span className={`rounded px-1.5 py-0.5 text-[11px] ${BAND_TONE[h.band]}`}>{HEALTH_LABEL[h.band]}</span> <span className="tabular-nums text-zinc-400">{h.score}</span></td>
                  <td className="py-1.5 pr-3 text-zinc-300">{ago(h.lastActiveAt, now)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums text-zinc-300">{num(h.deployments30)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums text-zinc-300">{num(h.aiCalls30)}</td>
                  <td className="py-1.5 text-zinc-400">{h.reasons.join(" · ") || "—"}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
          <p className="mt-2 text-[11px] text-zinc-500">Showing up to 25. Workspaces are shown by the end of their id, without names or emails. <Link href="/founder/workspaces" className="text-zinc-300 underline decoration-white/20 underline-offset-4 hover:text-white">See every workspace</Link>{cu.bands.at_risk > 0 && <> · <Link href="/founder/workspaces?filter=at_risk" className="text-zinc-300 underline decoration-white/20 underline-offset-4 hover:text-white">Only the {num(cu.bands.at_risk)} at risk</Link></>}</p>
        </>}
      </Section>

      <Section id="contact-requests-heading" title="Contact requests" intro="People who asked to hear from V19 in the last 30 days, from the website, Cloud Studio and sponsorship forms. Reply from your own email, then mark the request answered." unavailable={leads === null}>
        {leads && <ContactRequests initial={leads.rows} initialVersion={leads.version} now={data.generatedAt} />}
      </Section>

      <Section id="owner-checklist-heading" title="Your to-do list" intro="The few things only the owner can do: signatures, certificates, accounts and budgets. Agents handle the rest. Ticking an item saves it with the date." unavailable={checklist === null}>
        {checklist && <OwnerChecklist initial={checklist.state} initialVersion={checklist.version} />}
      </Section>
    </div>
  );
}
