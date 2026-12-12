import { isolatedRuntimeRequested } from "@/lib/billing/isolatedApplication/runtime";
import { readProductionServiceUsage } from "@/lib/billing/productionServiceUsage";
import { serviceSavingsCents } from "@/lib/billing/servicePricing";
import { CommitmentOffers, CreditPacks } from "@/components/billing/CreditPacks";
import { PayByInvoice } from "@/components/billing/PayByInvoice";
import { findAddOn } from "@/lib/billing/addOnCatalog";
import { CREDIT_INVOICE } from "@/lib/billing/creditInvoiceTerms";
import { STARTER, STARTER_LABEL, starterLaneConfigured } from "@/lib/billing/starterActions";
import { readStarterBalance } from "@/lib/billing/starterActionStore";
import { readCommitmentActiveUntil } from "@/lib/billing/companyCommitment";
import { withIsolatedWorkspaceScope } from "@/lib/billing/isolatedApplication/scope";
import Link from "next/link";
import { PaidServicesList } from "@/components/billing/PaidServicesList";
import { paidServicesSummary, type PaidServiceRow } from "@/lib/billing/paidServicesSummary";
import { listAuditorRooms } from "@/lib/compliance/auditorRoomStore";
import { listManagedServers } from "@/lib/hosting/managedServerStore";
import { listArchivedWindows, sealedArchiveStatus } from "@/lib/audit/sealedArchiveStore";
import { redirect } from "next/navigation";

import { UsageRecords } from "@/components/cockpit/UsageRecords";
import { ledgerState, ledgerWhen } from "@/lib/billing/ledgerPresentation";
import { InvoicePanel } from "@/components/cockpit/InvoicePanel";
import { SectionTabs } from "@/components/cockpit/SectionTabs";
import { AccountBillingPanel } from "@/components/auth/AccountBillingPanel";
import { automaticTopUpSetupPath, automaticTopUpSetupPublishableKey } from "@/lib/billing/automaticTopUpSetupPage";
import { WorkspaceAIUsageBudgetPanel } from "@/components/billing/WorkspaceAIUsageBudgetPanel";
import { SpendByPerson } from "@/components/billing/SpendByPerson";
import { readSpendByPerson } from "@/lib/billing/spendByPersonFacts";
import { spendMonth, spendMonthChoices } from "@/lib/billing/spendByPerson";
import { ReferralInvite } from "@/components/billing/ReferralInvite";
import { REFERRAL, REFERRAL_TERMS, referralUsd } from "@/lib/growth/referral";
import { referralCodeFor, type ReferralDb } from "@/lib/growth/referralStore";
import { currentContext } from "@/lib/auth/currentContext";
import { isAdminOrOwner, isTenantAdmin } from "@/lib/auth/platformAdmin";
import { checkDeploymentQuota } from "@/lib/billing/deploymentQuota";
import { PUBLIC_PLAN_CATALOG, isSelfServiceBillingEnabled, publicPlanIdFor } from "@/lib/billing/publicPlanCatalog";
import { creditCheckoutMode, describeStripeStatus } from "@/lib/billing/stripeHelper";
import { readBillingPlanWithAvailability } from "@/lib/billing/tenantBillingStore";
import { prisma } from "@/lib/db";
import { hasAppliedCreditPayment } from "@/lib/billing/creditPaymentEvidence";
import { readCurrentAIAllowance } from "@/lib/billing/currentAIAllowance";
import { readReservoirDays } from "@/lib/billing/reservoirRead";
import { Reservoir } from "@/components/cockpit/Reservoir";
import { workspaceAIUsageBudgetsEnabled } from "@/lib/billing/workspaceAIUsageBudget";
import { buildReservoir } from "@/lib/billing/reservoir";
import { buildMonthStatement } from "@/lib/billing/monthStatement";
import { buildMonthReceipt } from "@/lib/billing/monthReceipt";
import { readMonthReceipt } from "@/lib/billing/monthReceiptRead";
import { BalanceCard, MeterCard, StatementCard, ReceiptCard } from "@/components/billing/UsageBillingOverview";
import "@/components/billing/usageBilling.css";

export const dynamic = "force-dynamic";

function currentPeriod(now = new Date()) {
  return {
    key: `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`,
    start: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
  };
}

function money(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

type CreditTransaction = {
  id: string;
  sku: string;
  pricePaidCents: number;
  refundedAmountCents: number;
  deliveredAICreditsCents: number;
  reversedAICreditsCents: number;
  status: string;
  appliedAt: Date | null;
  createdAt: Date;
};

function creditTransactionSummary(transaction: CreditTransaction) {
  const checkout = `Checkout amount ${money(transaction.pricePaidCents)}`;
  if (transaction.status === "pending") return `${checkout} · Payment confirmation pending`;
  if (transaction.status === "failed" || transaction.status === "expired") return `${checkout} · No credits applied`;
  if (!hasAppliedCreditPayment(transaction) || !["paid", "partially_refunded", "refunded"].includes(transaction.status)) {
    return "Payment confirmation unavailable";
  }

  // Invoice credit is added before the invoice is paid; never call it "Paid" here.
  const details = [transaction.sku === CREDIT_INVOICE.sku ? `Invoiced ${money(transaction.pricePaidCents)} (net ${CREDIT_INVOICE.netDays})` : `Paid ${money(transaction.pricePaidCents)}`];
  if (transaction.refundedAmountCents > 0) details.push(`Refunded ${money(transaction.refundedAmountCents)}`);
  const netCredits = transaction.status === "refunded"
    ? 0
    : Math.max(0, transaction.deliveredAICreditsCents - transaction.reversedAICreditsCents);
  details.push(`Credits ${money(netCredits)}`);
  return details.join(" · ");
}

const NEWEST_PAYMENTS = 12;
const ALL_PAYMENTS = 200;
const BILLING_TABS = new Set(["overview", "usage", "credits", "invoices"]);

const OVERAGE_WORDS: Record<string, string> = {
  hard_stop: "AI requests stop until you add credit. Nothing is charged beyond what you prepaid.",
  soft_warn: "You get a warning, and AI requests keep running.",
  metered_billing: "AI requests keep running and the extra is billed at the listed rate.",
  custom_contract: "Requests follow the terms in your contract.",
};

export default async function ControlUsageBillingPage({ searchParams }: { searchParams?: Promise<{ billing?: string | string[]; credit_checkout?: string | string[]; tab?: string | string[]; spendMonth?: string | string[]; receiptMonth?: string | string[]; payments?: string | string[] }> }) {
  const params = await searchParams;
  // Billing emails link straight to a tab (?tab=invoices opens the billing portal section).
  const requestedTab = typeof params?.tab === "string" && BILLING_TABS.has(params.tab) ? params.tab : undefined;
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId || !context.email) redirect(`/auth/signin?callbackUrl=${encodeURIComponent(`/control/usage-billing${requestedTab ? `?tab=${requestedTab}` : ""}`)}`);
  if (!context.roles.length) return <p role="alert" className="text-sm text-zinc-300">A current workspace membership is required. Refresh to verify access.</p>;
  const returnedFromCheckout = params?.billing === "success" || params?.credit_checkout === "success";
  const checkoutCancelled = params?.credit_checkout === "cancelled";
  const organizationId = String(context.organizationId);
  const canManage = isAdminOrOwner({ email: context.email, roles: context.roles });
  const now = new Date();
  const period = currentPeriod(now);
  const billingRead = await readBillingPlanWithAvailability(organizationId);
  const billing = billingRead.plan;
  const publicPlanId = billing.publicPlanId ?? publicPlanIdFor(billing.tier, billing.status);
  const publicPlan = PUBLIC_PLAN_CATALOG.find((plan) => plan.id === publicPlanId)!;
  const stripe = describeStripeStatus();
  const creditMode = creditCheckoutMode();
  const creditSalesOpen = isSelfServiceBillingEnabled() && creditMode !== null;

  let unavailable = false;
  let members = 0;
  let usage = { calls: 0, inputTokens: 0, outputTokens: 0, billedCents: 0, pendingCalls: 0 };
  let transactions: CreditTransaction[] = [];
  // Credit transactions shows the newest 12; "Show all payments" lists up to 200.
  const allPayments = params?.payments === "all";
  const paymentsShown = allPayments ? ALL_PAYMENTS : NEWEST_PAYMENTS;
  let morePayments = false;
  let monthPurchases: Array<{ id: string; sku: string; pricePaidCents: number; refundedAmountCents: number | null; status: string; appliedAt: Date | null; createdAt: Date }> = [];
  const isolated = isolatedRuntimeRequested();
  const showWorkspaceBudget = !isolated && workspaceAIUsageBudgetsEnabled() && isTenantAdmin(context.roles);
  const commitmentUntil = isolated ? null : await readCommitmentActiveUntil(organizationId).catch(() => null);
  const services = isolated ? null : await readProductionServiceUsage(organizationId, period.key).catch(() => null);
  const starter = isolated || !starterLaneConfigured() ? null : await readStarterBalance(organizationId).catch(() => null);
  const deployment = isolated ? { allowed: false, reason: "deployment_quota_unavailable", planId: null, used: null, limit: null, remaining: 0 } as const : await checkDeploymentQuota(prisma, organizationId);
  // The invite card is optional: if its records can't be read, the rest of the page still shows.
  const invite = isolated ? null : await (async () => {
    const code = await referralCodeFor(prisma as unknown as ReferralDb, organizationId);
    const earned = await prisma.addOnPurchase.count({ where: { organizationId, sku: REFERRAL.sku, NOT: { idempotencyKey: "referral_joined" } } });
    return { link: `https://visionxixlabs.com/r/${code}`, earned };
  })().catch(() => null);
  // Paid add-ons in one list for owners/admins. Each source is optional: one that can't be read is left out.
  const paidServices: PaidServiceRow[] = isolated || !canManage ? [] : paidServicesSummary({
    rooms: await listAuditorRooms(organizationId, null, now).catch(() => []),
    servers: await listManagedServers(organizationId, now).catch(() => []),
    archive: await (async () => {
      const status = await sealedArchiveStatus(organizationId, now);
      const listed = status.state === "not_started" ? { total: 0 } : await listArchivedWindows(organizationId, 1);
      return { state: status.state, activeUntil: status.activeUntil?.toISOString() ?? null, windows: listed.total };
    })().catch(() => null),
  }, now);
  const allowance = await withIsolatedWorkspaceScope(context, "read", () => readCurrentAIAllowance(prisma, organizationId, now));
  // Spend per day for the Reservoir picture; optional, and not read for isolated test accounts.
  const reservoir = isolated || !allowance.available ? null : await readReservoirDays(organizationId, now);
  // Who started this month's AI spend: owners and admins only, never for isolated test accounts.
  // Who started the spend: this month unless the owner picked one of the 12 before it.
  const pickedSpendMonth = spendMonth(typeof params?.spendMonth === "string" ? params.spendMonth : null, now) ?? spendMonth(null, now)!;
  const spend = canManage && !isolated ? await readSpendByPerson(organizationId, pickedSpendMonth.start, pickedSpendMonth.end, pickedSpendMonth.current ? "this month" : `in ${pickedSpendMonth.label}`) : undefined;
  try {
    const [memberCount, usageAggregate, settledAggregate, pendingCalls, recentTransactions, purchasesThisMonth] = await Promise.all([
      prisma.orgMembership.count({ where: { organizationId, acceptedAt: { not: null } } }),
      prisma.usageEvent.aggregate({ where: { organizationId, eventKind: "ai_invocation", createdAt: { gte: period.start } }, _count: { _all: true }, _sum: { inputTokens: true, outputTokens: true } }),
      prisma.usageEvent.aggregate({ where: { organizationId, eventKind: "ai_invocation", billingStatus: "settled", createdAt: { gte: period.start } }, _sum: { billedCents: true } }),
      prisma.usageEvent.count({ where: { organizationId, eventKind: "ai_invocation", billingStatus: "pending", createdAt: { gte: period.start } } }),
      prisma.addOnPurchase.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, take: paymentsShown + 1, select: { id: true, sku: true, pricePaidCents: true, refundedAmountCents: true, deliveredAICreditsCents: true, reversedAICreditsCents: true, status: true, appliedAt: true, createdAt: true } }),
      prisma.addOnPurchase.findMany({ where: { organizationId, createdAt: { gte: period.start } }, orderBy: { createdAt: "asc" }, take: 200, select: { id: true, sku: true, pricePaidCents: true, refundedAmountCents: true, status: true, appliedAt: true, createdAt: true } }),
    ]);
    members = memberCount;
    usage = { calls: usageAggregate._count._all, inputTokens: usageAggregate._sum.inputTokens ?? 0, outputTokens: usageAggregate._sum.outputTokens ?? 0, billedCents: settledAggregate._sum.billedCents ?? 0, pendingCalls };
    // One more than shown is read only to learn whether older payments exist.
    morePayments = recentTransactions.length > paymentsShown;
    transactions = recentTransactions.slice(0, paymentsShown);
    monthPurchases = purchasesThisMonth;
  } catch {
    unavailable = true;
  }
  const deploymentUnavailable = !deployment.allowed && deployment.reason === "deployment_quota_unavailable";
  const creditUnavailable = !allowance.available;
  const planAvailable = billingRead.available && (!isolated || allowance.available);
  const anyUnavailable = unavailable || deploymentUnavailable || !billingRead.available || creditUnavailable;

  const monthName = now.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const monthShort = now.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
  const figures = allowance.available ? (() => {
    // poolCents is the plan's allowance plus applied paid top-ups.
    const totalCents = allowance.poolCents;
    const leftCents = allowance.includedRemainingCents;
    const heldCents = Math.min(allowance.heldCents, Math.max(0, totalCents - leftCents));
    return { totalCents, leftCents, heldCents, usedCents: Math.max(0, totalCents - leftCents - heldCents), includedCents: Math.max(0, allowance.poolCents - allowance.addOnCents), topUpCents: allowance.addOnCents };
  })() : null;
  // The same pace reading the Reservoir picture draws, said in one sentence beside the balance.
  const pace = reservoir && allowance.available ? buildReservoir({ allowance: { poolCents: allowance.poolCents, includedRemainingCents: allowance.includedRemainingCents, heldCents: allowance.heldCents }, days: reservoir.days, now, width: 960 }).projection : null;
  const canBuy = creditSalesOpen && canManage;
  const runway = !figures ? null
    : figures.leftCents === 0 ? { tone: "amber" as const, text: "Nothing is left, so AI work that needs credit is paused.", action: canBuy ? <Link href="?tab=credits" scroll={false} className="ub-link">Add credit</Link> : undefined }
    : pace?.runsOut ? { tone: "amber" as const, text: `At the pace of the last days it ${pace.label}.`, action: canBuy ? <Link href="?tab=credits" scroll={false} className="ub-link">Add credit</Link> : undefined }
    : pace ? { tone: "green" as const, text: "At the pace of the last days it lasts the month." }
    : null;
  const statement = buildMonthStatement({
    ai: unavailable ? null : { settledCents: usage.billedCents, pendingCalls: usage.pendingCalls },
    services: isolated ? undefined : services,
    savingsCents: services ? serviceSavingsCents(services) : 0,
    paidServices: paidServices.length ? { active: paidServices.filter((row) => row.tone !== "ended").length, endingSoon: paidServices.filter((row) => row.tone === "ending").length } : undefined,
    members: unavailable ? null : members,
  });
  const listed = new Set(transactions.map((transaction) => transaction.id));
  // The receipt is this month's unless the reader picked one of the 12 before it.
  const pickedReceiptMonth = spendMonth(typeof params?.receiptMonth === "string" ? params.receiptMonth : null, now) ?? spendMonth(null, now)!;
  const receipt = !pickedReceiptMonth.current && !isolated ? await readMonthReceipt(organizationId, pickedReceiptMonth) : buildMonthReceipt({
    purchases: unavailable ? null : monthPurchases.map((p) => ({ id: p.id, name: findAddOn(p.sku)?.displayName ?? p.sku.replaceAll("_", " "), status: p.status, pricePaidCents: p.pricePaidCents, refundedAmountCents: p.refundedAmountCents, createdAt: p.createdAt, onInvoice: p.sku === CREDIT_INVOICE.sku, confirmed: hasAppliedCreditPayment(p) })),
    aiSettledCents: unavailable ? null : usage.billedCents,
    servicesChargedCents: isolated ? undefined : services ? services.chargedCents : null,
  });
  // A purchase older than the newest transactions shown below links to the list, not to a row that isn't there.
  receipt.card = receipt.card.map((line) => listed.has(line.key) ? line : { ...line, href: "#transactions-heading" });
  const planPanel = (compact: boolean) => <AccountBillingPanel compact={compact} planLabel={publicPlan.name} status={billing.status} billingEnabled={isSelfServiceBillingEnabled() || Boolean(billing.publicPlanId)} canManage={canManage} hasStripeCustomer={Boolean(billing.stripeCustomerId)} />;

  const overview = (<div className="ub">
    <div className="ub-hero">
      <BalanceCard label={billing.publicPlanId ? "AI allowance remaining" : "Included AI allowance remaining"} period={monthName} figures={figures} runway={runway}>
        {allowance.available && <>
          <p className="ub-note">{money(allowance.poolCents)} current account allowance · {money(allowance.heldCents)} held for requests still running</p>
          <details><summary>What happens when it runs out</summary><p className="mt-2">{OVERAGE_WORDS[allowance.overagePolicy] ?? "Requests follow your account's agreed terms when the allowance runs out."} Request limits and spending safeguards still apply. {isolated ? "This is a test account on the public test catalog, not a real plan." : billing.publicPlanId ? `Your plan's credit${billing.creditPeriodStart && billing.creditPeriodEnd ? ` runs from ${billing.creditPeriodStart.slice(0,10)} to ${billing.creditPeriodEnd.slice(0,10)}` : " follows your plan"}; credit you bought keeps its own expiry date.` : "This allowance is separate from the plans on sale today."}</p></details>
        </>}
      </BalanceCard>
      <StatementCard statement={statement} range={`1–${now.getUTCDate()} ${monthShort} · UTC`} />
    </div>

    {reservoir && allowance.available && <div className="mt-4"><Reservoir allowance={{ poolCents: allowance.poolCents, includedRemainingCents: allowance.includedRemainingCents, heldCents: allowance.heldCents }} days={reservoir.days} truncated={reservoir.truncated} readAt={now.toISOString()} /></div>}

    <div className="ub-row">
      {planAvailable ? planPanel(true) : (
        <aside className="ub-card">
          <h2 className="ub-meter-value">Plan unavailable</h2>
          <p className="ub-note mt-3">The workspace subscription could not be confirmed. Refresh or contact support before managing billing.</p>
        </aside>
      )}
      <MeterCard id="services-heading" title="Production services this month" value={services ? services.services : "Unavailable"} unit={services ? `of ${services.freeServices} free${services.freeServices > 10 ? " for life" : ""}` : undefined} pct={services && services.freeServices > 0 ? (services.services / services.freeServices) * 100 : null} meterLabel={services ? `${services.services} of ${services.freeServices} free production services used` : undefined}>
        <p className="ub-note">Repositories V19 deployed to a production environment in {period.key}. {services ? <>{services.reason === "within_free" ? "Nothing to pay." : services.reason === "before_charging_starts" ? `At list price this month would be ${money(services.listCents)}; charging starts 1 July 2027, so nothing is charged now.` : services.reason === "import_grace" ? `List price ${money(services.listCents)}, waived during your import period.` : `${money(services.chargedCents)} from your prepaid balance.`} </> : null}<a href="/plans#services">Service prices</a></p>
      </MeterCard>
      {starter && <MeterCard id="starter-heading" title="Free starter actions" value={starter.total} unit="left" pct={(starter.monthlyRemaining / STARTER.monthlyActions) * 100} meterLabel={`${starter.monthlyRemaining} of ${STARTER.monthlyActions} starter actions left this month`}>
        <p className="ub-note">{starter.monthlyRemaining} of {STARTER.monthlyActions} left this month · {starter.bankRemaining} left of the one-time {STARTER.bankActions}. Used only when you have no credit; they run on {STARTER_LABEL}, not on the model you chose.</p>
      </MeterCard>}
    </div>

    <PaidServicesList rows={paidServices} />

    <dl className="ub-card ub-facts" aria-label="Activity this month">
      <div><dt>Members</dt><dd>{unavailable ? "Unavailable" : members}</dd><dd>No per-member charge</dd></div>
      <div><dt>Deployment records this month</dt><dd>{deploymentUnavailable ? "Unavailable" : deployment.used}</dd>{isolated && <p>Deployment activity is unavailable in this isolated test environment.</p>}</div>
      <div><dt>AI requests</dt><dd>{unavailable ? "Unavailable" : usage.calls}</dd>{!unavailable && <dd>{usage.pendingCalls} still being priced</dd>}</div>
      <div><dt>Input tokens</dt><dd>{unavailable ? "Unavailable" : usage.inputTokens.toLocaleString()}</dd></div>
      <div><dt>Output tokens</dt><dd>{unavailable ? "Unavailable" : usage.outputTokens.toLocaleString()}</dd></div>
      <div><dt>Credit bought and added</dt><dd>{allowance.available ? money(allowance.addOnCents) : "Unavailable"}</dd></div>
    </dl>

    <ReceiptCard receipt={receipt} month={isolated ? spendMonth(null, now)! : pickedReceiptMonth} choices={isolated ? [] : spendMonthChoices(now)} canDownload={!isolated && context.roles.some((role) => role === "owner" || role === "admin")} />
    <section className="ub-card ub-ledger" aria-labelledby="transactions-heading">
      <header><div><h2 id="transactions-heading" className="ub-title">Credit transactions</h2><p className="ub-note mt-1">Checkout amounts and confirmed payments are shown separately.</p></div>{canManage && <Link href="/control/plans" className="cockpit-btn cockpit-btn-quiet cockpit-btn-sm">Review plans</Link>}</header>
      {unavailable ? <p className="ub-note">Credit transactions are unavailable.</p> : transactions.length === 0 ? <p className="cockpit-empty-line">No credit transactions recorded.</p> : transactions.map((transaction) => (
        <div key={transaction.id} id={`tx-${transaction.id}`} className="ub-ledger-row"><div><p>{findAddOn(transaction.sku)?.displayName ?? transaction.sku.replaceAll("_", " ")}</p><p><time dateTime={transaction.createdAt.toISOString()}>{ledgerWhen(transaction.createdAt, now)}</time> · <span className="ub-dot" data-tone={ledgerState(transaction.status, transaction.sku === CREDIT_INVOICE.sku).tone} aria-hidden="true" />{ledgerState(transaction.status, transaction.sku === CREDIT_INVOICE.sku).label}</p></div><p>{creditTransactionSummary(transaction)}</p></div>
      ))}
      {!unavailable && (morePayments || allPayments) && <p className="ub-note ub-ledger-more">{allPayments
        ? <>{morePayments ? `Showing the newest ${ALL_PAYMENTS} payments. ` : `All ${transactions.length} ${transactions.length === 1 ? "payment" : "payments"}. `}<Link href="/control/usage-billing#transactions-heading" className="ub-link">Show only the newest {NEWEST_PAYMENTS}</Link></>
        : <>Showing the newest {NEWEST_PAYMENTS}. <Link href="/control/usage-billing?payments=all#transactions-heading" className="ub-link">Show all payments</Link></>}</p>}
    </section>
  </div>);

  const usageTab = (<div className="ub">
    <section className="ub-card mt-6" aria-labelledby="usage-heading">
      <h2 id="usage-heading" className="ub-title">AI usage</h2>
      <p className="ub-note mt-1">Each AI action is charged at its final provider cost; actions still settling are shown as pending, never as free. <a href="/control/insights#insights-ai-cost">See AI cost by task</a></p>
    </section>
    {spend !== undefined && <SpendByPerson spend={spend} month={pickedSpendMonth} choices={spendMonthChoices(now)} canDownload={context.roles.some((role) => role === "owner" || role === "admin")} />}
    {showWorkspaceBudget && <WorkspaceAIUsageBudgetPanel key={organizationId} organizationId={organizationId} />}
    <UsageRecords />
  </div>);

  const creditsTab = (<>
    {!isolated && automaticTopUpSetupPublishableKey() && isTenantAdmin(context.roles) && <p className="mt-6 text-[13px] text-zinc-400">Never run out mid-task: <a className="text-zinc-200 underline underline-offset-4" href={automaticTopUpSetupPath}>Set up automatic top-up</a></p>}
    <CreditPacks organizationId={organizationId} canManage={canManage} open={creditSalesOpen} balance={figures ? { usedCents: figures.usedCents, leftCents: figures.leftCents, now, paceText: runway?.text, runsOut: figures.leftCents === 0 || Boolean(pace?.runsOut) } : null} />
    <CommitmentOffers organizationId={organizationId} canManage={canManage} open={creditSalesOpen} activeUntil={commitmentUntil?.toISOString() ?? null} />
    {!isolated && canManage && <PayByInvoice />}
    {invite && <ReferralInvite link={invite.link} terms={REFERRAL_TERMS} rewardLabel={referralUsd(REFERRAL.rewardCents)} earned={invite.earned} maxRewards={REFERRAL.maxRewardsPerReferrer} />}
    <p className="mt-6 text-xs leading-5 text-zinc-500">{creditSalesOpen ? "AI credits are bought once through Stripe Checkout and added after Stripe confirms the payment." : "AI credit purchases are not open yet."} Subscription billing is managed separately.</p>
    <details className="mt-2 text-xs leading-5 text-zinc-500"><summary className="cursor-pointer text-zinc-300">Billing service details</summary><p className="mt-2">Stripe mode: {stripe.mode}. Credit checkout: {creditMode ?? "closed"}.</p></details>
  </>);

  return (
    <div className="w-full min-w-0">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-medium">Usage & billing</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">V19 is free to explore, with no charge per user. AI usage, and from 1 July 2027 production services above your free ones, are paid from a prepaid balance.</p>
        </div>
        {canBuy && <Link href="?tab=credits" scroll={false} className="cockpit-btn shrink-0" data-variant="primary">Add credit</Link>}
      </div>

      {returnedFromCheckout && <p role="status" className="mt-6 rounded-xl border border-white/8 p-4 text-sm leading-6 text-zinc-400">Back from checkout. A payment counts only once our payment processor confirms it, which can take a minute. Refresh if your credits haven&apos;t appeared below yet.</p>}

      {checkoutCancelled && <p role="status" className="mt-6 rounded-xl border border-white/8 p-4 text-sm leading-6 text-zinc-400">Checkout was cancelled. No payment was taken and no credits were added.</p>}

      {anyUnavailable && <div role="alert" className="mt-6 rounded-xl border border-white/8 p-4 text-sm text-zinc-300"><span className="cockpit-state-dot" data-tone="amber" aria-hidden="true" />Some billing or usage records couldn&apos;t load, so those values are left blank rather than guessed. Refresh to try again.</div>}

      <SectionTabs label="Usage and billing" initialId={requestedTab} items={[
        { id:"overview", label:"Overview", content: overview },
        { id:"usage", label:"Usage", content: usageTab },
        { id:"credits", label:"Add credit", content: creditsTab },
        { id:"invoices", label:"Invoices", content:<section className="rounded-xl border border-white/8 bg-[#171717] p-6"><h2 className="text-base font-medium">Invoices & payment details</h2><p className="mb-4 mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Review verified provider invoices. Manage payment methods and subscription details in the secure billing portal.</p><InvoicePanel canRead={context.roles.some(role=>role==="owner"||role==="admin")}/><div className="mt-6 border-t border-white/10 pt-4"><h3 className="mb-3 text-sm font-medium">Secure billing portal</h3></div>{planAvailable ? planPanel(false) : <p role="status" className="text-sm text-zinc-400">Billing records are unavailable. Refresh to verify your workspace before opening invoices.</p>}{planAvailable && !billing.stripeCustomerId && <p className="mt-4 text-xs text-zinc-400">No billing customer is linked to this workspace. A workspace owner can review plans; no payment method or invoice is inferred.</p>}</section> },
      ]}/>
    </div>
  );
}
