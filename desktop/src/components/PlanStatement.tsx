/**
 * Settings → Usage & billing as a live statement, the same picture as the cockpit's Usage & billing:
 * the AI balance on the left, "This month so far" on the right. Here every statement line opens
 * to what is behind it (the Reservoir picture for AI, the free allowance for production services,
 * each paid service with its end date), and "Add credit" opens in place: pick an amount, pay on
 * Stripe's page in the browser. Card details never enter this app, and credit is added only
 * after Stripe confirms the payment.
 *
 * Under the total, one quiet row says what was paid by card this month (packs and paid add-ons,
 * net of refunds), kept apart from the balance; it opens to the same lines as the cockpit's
 * month receipt, each one a step from its row in the cockpit's Credit transactions.
 *
 * The layout kernels (monthStatement, reservoir, creditSuggestion) and the stylesheet are shared
 * with the cockpit. A figure that could not be read says so; it is never shown as zero.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-shell";
import "../../../components/billing/usageBilling.css";
import { balanceParts, buildMonthStatement, statementMoney as money, type StatementLine } from "../../../lib/billing/monthStatement";
import { buildReservoir, type RvDay } from "../../../lib/billing/reservoir";
import { suggestCreditPack } from "../../../lib/billing/creditSuggestion";
import { moneyText } from "../../../lib/billing/requestReceipt";
import type { DesktopAIAllowance, DesktopCardReceipt, DesktopStatementExtras, DesktopUsageSummary } from "../../../lib/desktop/desktopBillingSummary";
import { cockpitOrigin } from "../lib/cockpitOrigin";
import { desktopClient } from "../lib/desktopClient";
import { humanError } from "../lib/errorMessages";
import { Notice } from "./Notice";
import { Reservoir } from "./Reservoir";

type Opened = StatementLine["key"] | "credit" | "card" | null;

const stripeHosted = (value: string): string | null => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (url.hostname === "stripe.com" || url.hostname.endsWith(".stripe.com")) ? url.toString() : null;
  } catch { return null; }
};

export function PlanStatement({ usage, statement, allowance, canManage, refresh, refreshing }: {
  usage: DesktopUsageSummary; statement: DesktopStatementExtras; allowance: DesktopAIAllowance; canManage: boolean; refresh: () => void; refreshing: boolean;
}) {
  const [opened, setOpened] = useState<Opened>("ai");
  const [reservoir, setReservoir] = useState<{ days: RvDay[]; truncated: boolean; readAt: string } | null>(null);
  useEffect(() => {
    let live = true;
    void desktopClient.reservoir().then((r) => { if (live && r.ok) setReservoir(r.data); }).catch(() => undefined);
    return () => { live = false; };
  }, [usage]);

  const figures = allowance.available ? (() => {
    // poolCents is the plan's allowance plus applied paid top-ups.
    const totalCents = allowance.poolCents, leftCents = allowance.includedRemainingCents;
    const heldCents = Math.min(allowance.heldCents, Math.max(0, totalCents - leftCents));
    return { totalCents, leftCents, heldCents, usedCents: Math.max(0, totalCents - leftCents - heldCents), includedCents: Math.max(0, totalCents - allowance.addOnCents), topUpCents: allowance.addOnCents };
  })() : null;
  const parts = figures ? balanceParts(figures) : null;
  const rvAllowance = allowance.available ? { poolCents: allowance.poolCents, includedRemainingCents: allowance.includedRemainingCents, heldCents: allowance.heldCents } : null;
  // The same pace reading the Reservoir picture draws, said in one sentence beside the balance.
  const pace = useMemo(() => (reservoir && rvAllowance ? buildReservoir({ allowance: rvAllowance, days: reservoir.days, now: new Date(reservoir.readAt), width: 960 }).projection : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reservoir, allowance]);
  const canBuy = canManage && statement.credit.open && statement.credit.packs.length > 0;
  const short = Boolean(figures && (figures.leftCents === 0 || pace?.runsOut));
  const runway = !figures ? null
    : figures.leftCents === 0 ? { tone: "amber", text: "Nothing is left, so AI work that needs credit is paused." }
    : pace?.runsOut ? { tone: "amber", text: `At the pace of the last days it ${pace.label}.` }
    : pace ? { tone: "green", text: "At the pace of the last days it lasts the month." }
    : null;

  const services = usage.productionServices;
  const month = buildMonthStatement({
    ai: statement.ai,
    services: services === undefined ? undefined : services.available ? services : null,
    savingsCents: statement.savingsCents,
    paidServices: statement.paidServices?.length ? { active: statement.paidServices.filter((row) => row.tone !== "ended").length, endingSoon: statement.paidServices.filter((row) => row.tone === "ending").length } : undefined,
    members: usage.members === undefined ? null : usage.members,
  });
  const toggle = (key: Opened) => setOpened((current) => (current === key ? null : key));
  const [y, m] = usage.periodMonth.split("-").map(Number);
  const monthName = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

  return (
    <div className="ub mb-4">
      <div className="ub-hero" style={{ marginTop: 0 }}>
        <section className="ub-card ub-balance" aria-labelledby="plan-balance-heading">
          <div className="ub-balance-top">
            <h3 id="plan-balance-heading" className="ub-eyebrow">AI balance · {monthName}</h3>
            {canBuy && <button type="button" data-help-id="settings.workspace.add-credit" aria-expanded={opened === "credit"} aria-controls="plan-statement-open" onClick={() => toggle("credit")} className={short ? "btn-primary" : "btn-secondary"}>Add credit</button>}
          </div>
          <dl>
            <div>
              <dt>AI allowance remaining</dt>
              <dd className="ub-figure" data-empty={figures ? undefined : ""}>{figures ? money(figures.leftCents) : "Unavailable"}</dd>
            </div>
          </dl>
          {!figures && <p className="ub-note mt-2">No zero balance is inferred when the credit service can&apos;t be read.</p>}
          {figures && runway && <p className="ub-runway"><span className="ub-dot" data-tone={runway.tone} aria-hidden="true" />{runway.text}</p>}
          {figures && parts && <>
            <div className="ub-bar" role="img" aria-label={`${money(figures.usedCents)} used, ${money(figures.heldCents)} held and ${money(figures.leftCents)} left of ${money(figures.totalCents)}`}>
              {parts.usedPct > 0 && <span data-part="used" style={{ flexGrow: parts.usedPct }} />}
              {parts.heldPct > 0 && <span data-part="held" style={{ flexGrow: parts.heldPct }} />}
              <span data-part="left" style={{ flexGrow: Math.max(parts.leftPct, 0.5) }} />
            </div>
            <div className="ub-key">
              <div><span><i data-part="used" aria-hidden="true" />Used this month</span><b>{money(figures.usedCents)}</b></div>
              <div><span><i data-part="held" aria-hidden="true" />Held for running requests</span><b>{money(figures.heldCents)}</b></div>
              <div><span><i data-part="left" aria-hidden="true" />Left</span><b>{money(figures.leftCents)}</b></div>
              <div className="ub-key-made"><span>This month&apos;s balance</span><b>{money(figures.totalCents)}</b><span>{money(figures.includedCents)} included{figures.topUpCents > 0 ? ` · ${money(figures.topUpCents)} paid top-ups` : ""}</span></div>
            </div>
          </>}
          {!canBuy && <div className="ub-balance-foot"><p className="ub-note">{!statement.credit.open ? "Credit purchases are not open yet." : "Only workspace owners and admins can add credit. Ask one of them to top up."}</p></div>}
        </section>

        <section className="ub-card ub-statement" aria-labelledby="plan-statement-heading">
          <header><h3 id="plan-statement-heading" className="ub-title">This month so far</h3><span className="ub-note">{usage.periodMonth} · UTC</span></header>
          <ul className="ub-lines">
            {month.lines.map((line) => (
              <li key={line.key}>
                <button type="button" aria-expanded={opened === line.key} aria-controls="plan-statement-open" onClick={() => toggle(line.key)}>
                  <span>
                    <p className="ub-line-label">{line.tone ? <span className="ub-dot" data-tone={line.tone} aria-hidden="true" /> : null}{line.label}<span className="ub-chevron" aria-hidden="true" /></p>
                    <p className="ub-note">{line.detail}</p>
                  </span>
                  <span className="ub-line-amount">{line.amount}</span>
                </button>
              </li>
            ))}
          </ul>
          {month.freeCents > 0 && <p className="ub-free"><span><span className="ub-dot" data-tone="green" aria-hidden="true" />Free this month: production services at list price, not charged</span><span className="ub-line-amount">{money(month.freeCents)}</span></p>}
          {month.preview && <p className="ub-preview" data-statement-preview><span><strong>{month.preview.label}</strong> {month.preview.detail}</span><span className="ub-line-amount">{money(month.preview.cents)} a month</span></p>}
          <p className="ub-total"><span>Taken from your balance this month</span><b>{month.totalCents === null ? "Unavailable" : money(month.totalCents)}</b></p>
          {statement.receipt && <button type="button" className="ub-card-paid" aria-expanded={opened === "card"} aria-controls="plan-statement-open" onClick={() => toggle("card")}>
            <span>Paid by card this month<span className="ub-chevron" aria-hidden="true" /></span>
            <span className="ub-line-amount">{statement.receipt.cardCents === null ? "Unavailable" : moneyText(statement.receipt.cardCents)}</span>
          </button>}
        </section>
      </div>

      <div id="plan-statement-open" aria-live="polite">
        {opened === "credit" && canBuy && figures && <AddCredit packs={statement.credit.packs} figures={figures} readAt={reservoir?.readAt ?? null} onClose={() => setOpened(null)} refresh={refresh} refreshing={refreshing} />}
        {opened === "ai" && <section className="ub-open" aria-label="AI usage this month">
          {rvAllowance && reservoir ? <Reservoir allowance={rvAllowance} days={reservoir.days} truncated={reservoir.truncated} readAt={reservoir.readAt} /> : null}
          <dl className="ub-card ub-quad" style={{ marginTop: rvAllowance && reservoir ? 16 : 0 }}>
            <div><dt>AI calls</dt><dd>{usage.aiInvocationCount.toLocaleString("en-US")}</dd><p>{statement.ai ? `${statement.ai.pendingCalls.toLocaleString("en-US")} still settling` : "Settlement unavailable"}</p></div>
            <div><dt>Input tokens</dt><dd>{usage.aiInputTokens.toLocaleString("en-US")}</dd></div>
            <div><dt>Output tokens</dt><dd>{usage.aiOutputTokens.toLocaleString("en-US")}</dd></div>
            <div><dt>Credit bought and added</dt><dd>{allowance.available ? money(allowance.addOnCents) : "Unavailable"}</dd><p>Only verified payments add credit</p></div>
          </dl>
        </section>}
        {opened === "services" && <section className="ub-card ub-open" aria-label="Production services this month">
          {services?.available ? <>
            <p className="ub-meter-value" style={{ marginTop: 0 }}>{services.services}<small>of {services.freeServices} free{services.freeServices > 10 ? " for life" : ""}</small></p>
            <div className="ub-meter" role="img" aria-label={`${services.services} of ${services.freeServices} free production services used`}><i style={{ width: `${Math.min(100, services.freeServices ? (services.services / services.freeServices) * 100 : 100)}%` }} /></div>
            <p className="ub-note">A production service is a repository V19 deployed to a production environment this month. {services.reason === "within_free" ? "Nothing to pay." : services.reason === "before_charging_starts" ? `${money(services.listCents)} at list price; charging starts 1 July 2027, so nothing is charged now.` : services.reason === "import_grace" ? `${money(services.listCents)} at list price, waived during your import period.` : `${money(services.chargedCents)} from your prepaid balance.`} Users, projects and deployments are never charged.</p>
          </> : <p className="ub-note">No count is inferred when the deployment records can&apos;t be read.</p>}
        </section>}
        {opened === "paid_services" && statement.paidServices && <section className="ub-card ub-open" aria-label="Paid services">
          <header><p className="ub-title">Paid services</p><span className="ub-note">Each was paid once by card. Nothing renews on its own.</span></header>
          <ul className="ub-open-rows">
            {statement.paidServices.map((row) => (
              <li key={row.key}>
                <div>
                  <p className="ub-line-label"><span className="ub-dot" data-tone={row.tone === "active" ? "green" : row.tone === "ending" ? "amber" : undefined} aria-hidden="true" />{row.name}</p>
                  <p className="ub-note">{row.what} · {row.status}</p>
                  <p className="ub-note">{row.next}</p>
                </div>
                <OpenInCockpit href={row.manageHref} label={row.manageLabel} />
              </li>
            ))}
          </ul>
        </section>}
        {opened === "card" && statement.receipt && <CardReceipt receipt={statement.receipt} month={monthName.split(" ")[0]} />}
        {opened === "members" && <section className="ub-card ub-open" aria-label="Members">
          <p className="ub-meter-value" style={{ marginTop: 0 }}>{usage.members === null || usage.members === undefined ? "Unavailable" : usage.members}<small>{usage.members === 1 ? "person" : "people"}</small></p>
          <p className="ub-note">No per-member charge. Every role is free, so invite everyone who reviews or approves.</p>
        </section>}
      </div>
    </div>
  );
}

/** The card side of the month's receipt: the same lines as the cockpit, each a step from its row there. */
function CardReceipt({ receipt, month }: { receipt: DesktopCardReceipt; month: string }) {
  return <section className="ub-card ub-open" aria-label={`Paid by card in ${month}`}>
    <header><p className="ub-title">Paid by card in {month}</p><span className="ub-note">Credit packs and paid services, after refunds. Kept apart from what your balance paid.</span></header>
    {!receipt.read ? <p className="ub-note">Payments couldn&apos;t be read. No amount is inferred.</p>
      : receipt.lines.length === 0 ? <p className="ub-note">Nothing paid by card this month.</p>
      : <ul className="ub-open-rows">
        {receipt.lines.map((line) => (
          <li key={line.id}>
            <div><p className="ub-line-label">{line.label}</p><p className="ub-note">{line.detail}</p></div>
            <span className="flex shrink-0 items-start gap-4"><span className="ub-line-amount">{line.amount}</span><OpenInCockpit href={line.listed ? `/control/usage-billing#tx-${line.id}` : `/control/usage-billing?payments=all#tx-${line.id}`} label="See it" /></span>
          </li>
        ))}
      </ul>}
    {receipt.invoicedCents > 0 && <p className="ub-note mt-3">{moneyText(receipt.invoicedCents)} more was added on invoice and is paid when the invoice is.</p>}
    {receipt.read && <p className="mt-3 flex justify-end"><OpenInCockpit href="/control/usage-billing?payments=all#transactions-heading" label="See every payment" /></p>}
  </section>;
}

function OpenInCockpit({ href, label }: { href: string; label: string }) {
  const [failed, setFailed] = useState(false);
  return <span className="shrink-0 text-end">
    <button type="button" className="ub-quiet" onClick={() => { setFailed(false); void open(`${cockpitOrigin()}${href}`).catch(() => setFailed(true)); }}>{label} in cockpit</button>
    {failed && <span role="alert" className="ub-note block">Couldn&apos;t open the cockpit.</span>}
  </span>;
}

/** Pick an amount and pay on Stripe's page. One purchase key per chosen pack, so a retry never starts a second purchase. */
function AddCredit({ packs, figures, readAt, onClose, refresh, refreshing }: {
  packs: DesktopStatementExtras["credit"]["packs"]; figures: { usedCents: number; leftCents: number }; readAt: string | null; onClose: () => void; refresh: () => void; refreshing: boolean;
}) {
  const suggestion = useMemo(() => suggestCreditPack({ usedCents: figures.usedCents, leftCents: figures.leftCents, now: readAt ? new Date(readAt) : new Date(), packs }), [figures.usedCents, figures.leftCents, readAt, packs]);
  const [sku, setSku] = useState<string>(suggestion?.sku ?? packs[0].sku);
  const [state, setState] = useState<"idle" | "starting" | "in_browser">("idle");
  const [error, setError] = useState<string | null>(null);
  const keys = useRef(new Map<string, string>());
  const pack = packs.find((candidate) => candidate.sku === sku) ?? packs[0];

  async function pay() {
    setState("starting"); setError(null);
    try {
      if (!keys.current.has(pack.sku)) keys.current.set(pack.sku, `desktop-${crypto.randomUUID()}`);
      const result = await desktopClient.creditCheckout(pack.sku, keys.current.get(pack.sku)!);
      if (!result.ok) throw new Error(humanError(result.error, "Checkout could not be started. Nothing was charged."));
      const destination = stripeHosted(result.data.url);
      if (!destination) throw new Error("The billing service returned an unexpected destination. Nothing was charged.");
      await open(destination);
      setState("in_browser");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Checkout could not be started. Nothing was charged.");
      setState("idle");
    }
  }

  return (
    <section className="ub-card ub-open" aria-labelledby="plan-add-credit-heading">
      <header>
        <div><p id="plan-add-credit-heading" className="ub-title">Add credit</p><p className="ub-note">Prepaid: pay once, spend as you use AI. Paid credit never expires; bonus credit is used first and expires after 12 months.</p></div>
        <button type="button" className="ub-quiet shrink-0" onClick={onClose}>Close</button>
      </header>
      <ul className="ub-packs">
        {packs.map((candidate) => (
          <li key={candidate.sku}>
            <button type="button" className="ub-pack" aria-pressed={candidate.sku === pack.sku} disabled={state === "starting"} onClick={() => { setSku(candidate.sku); setState("idle"); setError(null); }}>
              <b>{money(candidate.priceCents).replace(/\.00$/, "")}</b>
              <span>{candidate.bonusCents > 0 ? `+ ${money(candidate.bonusCents).replace(/\.00$/, "")} bonus` : "of AI credit"}</span>
              {suggestion?.sku === candidate.sku && <span><span className="ub-dot" data-tone="green" aria-hidden="true" />Suggested</span>}
            </button>
          </li>
        ))}
      </ul>
      {suggestion && <p className="ub-note mt-3">Suggested: {suggestion.reason} At that pace the month needs about {money(suggestion.shortfallCents)} more than is left.</p>}
      {error && <Notice className="mt-3">{error}</Notice>}
      <div className="ub-pay">
        {state === "in_browser"
          ? <><p className="ub-note" role="status">Finish paying on Stripe&apos;s page in your browser. The credit shows here once Stripe confirms the payment.</p><button type="button" className="btn-secondary" disabled={refreshing} onClick={refresh}>{refreshing ? "Checking…" : "Check for the credit"}</button></>
          : <><p className="ub-note">Opens Stripe&apos;s secure page in your browser. Card details never enter this app, and nothing is added until Stripe confirms.</p><button type="button" data-help-id="settings.workspace.add-credit-pay" className="btn-primary" disabled={state === "starting"} onClick={() => void pay()}>{state === "starting" ? "Opening Stripe…" : `Pay ${money(pack.priceCents).replace(/\.00$/, "")} on Stripe`}</button></>}
      </div>
      <div className="ub-row mt-3"><p className="ub-note">Need an invoice or a purchase order number for your finance team? Get a Stripe invoice; the credit is added when it&apos;s paid.</p><OpenInCockpit href="/control/usage-billing?tab=credits#invoice-heading" label="Pay by invoice" /></div>
    </section>
  );
}
