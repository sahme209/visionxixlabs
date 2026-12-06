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
import { InvoicePanel } from "@/components/cockpit/InvoicePanel";
import { SectionTabs } from "@/components/cockpit/SectionTabs";
import { AccountBillingPanel } from "@/components/auth/AccountBillingPanel";
import { automaticTopUpSetupPath, automaticTopUpSetupPublishableKey } from "@/lib/billing/automaticTopUpSetupPage";
import { WorkspaceAIUsageBudgetPanel } from "@/components/billing/WorkspaceAIUsageBudgetPanel";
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

const BILLING_TABS = new Set(["overview", "usage", "invoices"]);

export default async function ControlUsageBillingPage({ searchParams }: { searchParams?: Promise<{ billing?: string | string[]; credit_checkout?: string | string[]; tab?: string | string[] }> }) {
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
  try {
    const [memberCount, usageAggregate, settledAggregate, pendingCalls, recentTransactions] = await Promise.all([
      prisma.orgMembership.count({ where: { organizationId, acceptedAt: { not: null } } }),
      prisma.usageEvent.aggregate({ where: { organizationId, eventKind: "ai_invocation", createdAt: { gte: period.start } }, _count: { _all: true }, _sum: { inputTokens: true, outputTokens: true } }),
      prisma.usageEvent.aggregate({ where: { organizationId, eventKind: "ai_invocation", billingStatus: "settled", createdAt: { gte: period.start } }, _sum: { billedCents: true } }),
      prisma.usageEvent.count({ where: { organizationId, eventKind: "ai_invocation", billingStatus: "pending", createdAt: { gte: period.start } } }),
      prisma.addOnPurchase.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, take: 12, select: { id: true, sku: true, pricePaidCents: true, refundedAmountCents: true, deliveredAICreditsCents: true, reversedAICreditsCents: true, status: true, appliedAt: true, createdAt: true } }),
    ]);
    members = memberCount;
    usage = { calls: usageAggregate._count._all, inputTokens: usageAggregate._sum.inputTokens ?? 0, outputTokens: usageAggregate._sum.outputTokens ?? 0, billedCents: settledAggregate._sum.billedCents ?? 0, pendingCalls };
    transactions = recentTransactions;
  } catch {
    unavailable = true;
  }
  const deploymentUnavailable = !deployment.allowed && deployment.reason === "deployment_quota_unavailable";
  const creditUnavailable = !allowance.available;
  const planAvailable = billingRead.available && (!isolated || allowance.available);
  const anyUnavailable = unavailable || deploymentUnavailable || !billingRead.available || creditUnavailable;

  const usageSection = (<section className="mt-6 rounded-2xl border border-white/8 bg-[#171717] p-4 sm:p-7" aria-labelledby="usage-heading">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end"><div><h2 id="usage-heading" className="text-lg font-medium">AI usage</h2><p className="mt-1 text-xs text-zinc-400">Current month · {period.key}</p><p className="mt-1 text-xs text-zinc-500">Each AI action is charged at its final provider cost; actions still settling are shown as pending, never as free.</p><a href="/control/insights#insights-ai-cost" className="mt-2 inline-flex text-xs text-zinc-300 underline underline-offset-4">See AI cost by task</a></div><span className="text-sm font-medium">{unavailable ? "Settled amount unavailable" : `${money(usage.billedCents)} settled`}</span></div>
        <dl className="mt-4 grid gap-px overflow-hidden rounded-xl border border-white/[0.07] bg-white/[0.07] sm:grid-cols-3">
          {[["Input tokens", unavailable ? "Unavailable" : usage.inputTokens.toLocaleString()], ["Output tokens", unavailable ? "Unavailable" : usage.outputTokens.toLocaleString()], ["Applied paid top-ups", allowance.available ? money(allowance.addOnCents) : "Unavailable"]].map(([label, value]) => <div key={label} className="bg-[#151515] p-4"><dt className="text-xs text-zinc-600">{label}</dt><dd className="mt-2 text-base tabular-nums text-zinc-200">{value}</dd></div>)}
        </dl>
      </section>);
  const transactionSection = (<> <section className="mt-6" aria-labelledby="transactions-heading">
        <div className="flex items-end justify-between gap-3"><div><h2 id="transactions-heading" className="text-lg font-medium">Credit transactions</h2><p className="mt-1 text-xs text-zinc-500">Checkout amounts and confirmed payments are shown separately.</p></div>{canManage && <Link href="/control/plans" className="text-xs text-zinc-200 hover:text-white">Review plans →</Link>}</div>
        <div className="mt-3 overflow-hidden rounded-xl border border-white/8 bg-[#171717]">
          {unavailable ? <p className="px-4 py-6 text-sm text-zinc-500">Credit transactions are unavailable.</p> : transactions.length === 0 ? <p className="cockpit-empty-line px-4 py-6">No credit transactions recorded.</p> : transactions.map((transaction) => (
            <div key={transaction.id} className="flex flex-col justify-between gap-2 border-b border-white/6 px-4 py-4 last:border-b-0 sm:flex-row sm:items-center"><div><p className="text-sm text-zinc-200">{findAddOn(transaction.sku)?.displayName ?? transaction.sku.replaceAll("_", " ")}</p><p className="mt-1 text-[12px] text-zinc-600">{transaction.createdAt.toLocaleString()} · {transaction.sku === CREDIT_INVOICE.sku ? (transaction.status === "refunded" ? "invoice credit removed" : "on invoice") : transaction.status.replaceAll("_", " ")}</p></div><p className="text-xs text-zinc-400">{creditTransactionSummary(transaction)}</p></div>
          ))}
        </div>
      </section> </>);

  return (
    <div className="w-full min-w-0">

      <h1 className="text-2xl font-medium">Usage & billing</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">V19 is free to explore, with no charge per user. AI usage, and from 1 July 2027 production services above your free ones, are paid from a prepaid balance. Review usage, credits and billing records here.</p>

      {returnedFromCheckout && <p role="status" className="mt-6 rounded-xl border border-white/8 p-4 text-sm leading-6 text-zinc-400">Back from checkout. A payment counts only once our payment processor confirms it, which can take a minute. Refresh if your credits haven't appeared below yet.</p>}

      {checkoutCancelled && <p role="status" className="mt-6 rounded-xl border border-white/8 p-4 text-sm leading-6 text-zinc-400">Checkout was cancelled. No payment was taken and no credits were added.</p>}

      {anyUnavailable && <div role="alert" className="mt-8 border-y border-white/8 py-4 text-sm text-zinc-400">Some billing or usage records couldn't load, so those values are left blank rather than guessed. Refresh to try again.</div>}

      <SectionTabs label="Usage and billing" initialId={requestedTab} items={[
        { id:"overview", label:"Overview", content:<>      <div className="mt-8 grid gap-4 lg:grid-cols-2">
        {planAvailable ? (
          <AccountBillingPanel planLabel={publicPlan.name} status={billing.status} billingEnabled={isSelfServiceBillingEnabled() || Boolean(billing.publicPlanId)} canManage={canManage} hasStripeCustomer={Boolean(billing.stripeCustomerId)} />
        ) : (
          <aside className="rounded-2xl border border-white/8 bg-white/2.5 p-4 sm:p-7">
            <h2 className="text-xl font-medium tracking-[-0.03em] text-zinc-100">Plan unavailable</h2>
            <p className="mt-3 text-sm leading-6 text-zinc-500">The workspace subscription could not be confirmed. Refresh or contact support before managing billing.</p>
          </aside>
        )}
        <section className="rounded-2xl border border-white/8 bg-[#171717] p-4" aria-labelledby="allowance-heading">
          <div className="flex items-center justify-between gap-3"><div><p className="text-[11px] uppercase tracking-[0.18em] text-zinc-600">Current period</p><h2 id="allowance-heading" className="mt-2 text-xl font-medium">Allowances</h2></div><span className="text-xs text-zinc-500">{period.key}</span></div>
          <dl className="mt-4">
            <div><dt className="text-xs text-zinc-500">{billing.publicPlanId ? "AI allowance remaining" : "Included AI allowance remaining"}</dt><dd className="mt-2 text-2xl tabular-nums">{allowance.available ? money(allowance.includedRemainingCents) : "Unavailable"}</dd>{allowance.available && <dd><p className="mt-1 text-[12px] text-zinc-600">{money(allowance.poolCents)} current account allowance · {money(allowance.heldCents)} held for unresolved requests</p><details className="mt-2 text-[12px] leading-5 text-zinc-400"><summary className="cursor-pointer text-zinc-300">Allowance policy</summary><p className="mt-2">Current reservation policy: {allowance.overagePolicy.replaceAll("_", " ")}. This snapshot is not spend authorization; access, request limits and billing safeguards still apply. {isolatedRuntimeRequested() ? "This isolated account uses the versioned public TEST catalog; this is not a production entitlement." : billing.publicPlanId ? `Credits follow the verified ${billing.publicPlanId} contract${billing.creditPeriodStart && billing.creditPeriodEnd ? ` from ${billing.creditPeriodStart.slice(0,10)} to ${billing.creditPeriodEnd.slice(0,10)}` : ""}; purchased credits retain their original expiry.` : "Current account allowance is separate from new subscription catalog terms."}</p></details></dd>}</div>

          </dl>
          {reservoir && allowance.available && <div className="mt-4"><Reservoir allowance={{ poolCents: allowance.poolCents, includedRemainingCents: allowance.includedRemainingCents, heldCents: allowance.heldCents }} days={reservoir.days} truncated={reservoir.truncated} readAt={now.toISOString()} /></div>}
        </section>
      </div>

<dl className="mt-4 grid gap-3 rounded-xl border border-white/8 bg-[#171717] p-4 sm:grid-cols-3">            <div><dt className="text-xs text-zinc-500">Members</dt><dd className="mt-2 text-2xl tabular-nums">{unavailable ? "Unavailable" : members}</dd><dd className="mt-1 text-[12px] text-zinc-600">No per-member charge</dd></div>
            <div><dt className="text-xs text-zinc-500">Deployment records this month</dt><dd className="mt-2 text-2xl tabular-nums">{deploymentUnavailable ? "Unavailable" : deployment.used}</dd>{isolated && <p className="mt-1 text-[12px] text-zinc-600">Deployment activity is unavailable in this isolated test environment.</p>}</div>
            <div><dt className="text-xs text-zinc-500">Gateway calls</dt><dd className="mt-2 text-2xl tabular-nums">{unavailable ? "Unavailable" : usage.calls}</dd>{!unavailable && <dd className="mt-1 text-[12px] text-zinc-600">{usage.pendingCalls} awaiting cost settlement</dd>}</div></dl>
<section aria-labelledby="services-heading" className="mt-4 rounded-xl border border-white/8 bg-[#171717] p-4">
  <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end"><div><h2 id="services-heading" className="text-base font-medium">Production services this month</h2><p className="mt-1 text-xs text-zinc-500">Repositories V19 deployed to a production environment in {period.key}. You are never charged per user.</p></div><span className="text-2xl tabular-nums">{services ? services.services : "Unavailable"}</span></div>
  {services && <p className="mt-3 text-xs leading-5 text-zinc-400">{services.freeServices} free{services.freeServices > 10 ? " for life (early sign-up)" : ""}. {services.reason === "within_free" ? "Nothing to pay." : services.reason === "before_charging_starts" ? `At list price this month would be ${money(services.listCents)}; charging starts 1 July 2027, so nothing is charged now.` : services.reason === "import_grace" ? `List price ${money(services.listCents)}, waived during your import period.` : `${money(services.chargedCents)} from your prepaid balance.`} <a href="/plans#services" className="underline underline-offset-4">Service prices</a></p>}
  {services && serviceSavingsCents(services) > 0 && <p className="mt-2 text-xs leading-5 text-zinc-300">Free this month: {money(serviceSavingsCents(services))} of production services at list price, not charged.</p>}
</section>
<PaidServicesList rows={paidServices} />
{starter && <section aria-labelledby="starter-heading" className="mt-4 rounded-xl border border-white/8 bg-[#171717] p-4">
  <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end"><div><h2 id="starter-heading" className="text-base font-medium">Free starter actions</h2><p className="mt-1 text-xs text-zinc-500">{STARTER.bankActions} once plus {STARTER.monthlyActions} every month, used only when you have no credit. They run on {STARTER_LABEL}, not on the model you chose.</p></div><span className="text-2xl tabular-nums">{starter.total}</span></div>
  <p className="mt-3 text-xs text-zinc-400">{starter.monthlyRemaining} left this month · {starter.bankRemaining} left of the one-time {STARTER.bankActions}</p>
</section>}
{showWorkspaceBudget && <WorkspaceAIUsageBudgetPanel key={organizationId} organizationId={organizationId} />}
{!isolated && automaticTopUpSetupPublishableKey() && isTenantAdmin(context.roles) && <div className="mt-4"><a className="text-sm text-zinc-200 underline underline-offset-4" href={automaticTopUpSetupPath}>Set up automatic top-up</a></div>}
<CreditPacks organizationId={organizationId} canManage={canManage} open={creditSalesOpen} />
<CommitmentOffers organizationId={organizationId} canManage={canManage} open={creditSalesOpen} activeUntil={commitmentUntil?.toISOString() ?? null} />
{!isolated && canManage && <PayByInvoice />}
{invite && <ReferralInvite link={invite.link} terms={REFERRAL_TERMS} rewardLabel={referralUsd(REFERRAL.rewardCents)} earned={invite.earned} maxRewards={REFERRAL.maxRewardsPerReferrer} />}
{usageSection}{transactionSection}</> },
        { id:"usage", label:"Usage", content:<>{usageSection}<UsageRecords/>{transactionSection}</> },
        { id:"invoices", label:"Invoices", content:<section className="rounded-xl border border-white/8 bg-[#171717] p-6"><h2 className="text-base font-medium">Invoices & payment details</h2><p className="mb-4 mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Review verified provider invoices. Manage payment methods and subscription details in the secure billing portal.</p><InvoicePanel canRead={context.roles.some(role=>role==="owner"||role==="admin")}/><div className="mt-6 border-t border-white/10 pt-4"><h3 className="mb-3 text-sm font-medium">Secure billing portal</h3></div>{planAvailable ? <AccountBillingPanel planLabel={publicPlan.name} status={billing.status} billingEnabled={isSelfServiceBillingEnabled() || Boolean(billing.publicPlanId)} canManage={canManage} hasStripeCustomer={Boolean(billing.stripeCustomerId)}/> : <p role="status" className="text-sm text-zinc-400">Billing records are unavailable. Refresh to verify your workspace before opening invoices.</p>}{planAvailable && !billing.stripeCustomerId && <p className="mt-4 text-xs text-zinc-400">No billing customer is linked to this workspace. A workspace owner can review plans; no payment method or invoice is inferred.</p>}</section> },
      ]}/>

      <div className="mt-8 border-y border-white/8 py-4 text-xs leading-5 text-zinc-500">{creditSalesOpen ? "AI credits are bought once through Stripe Checkout and added after Stripe confirms the payment." : "AI credit purchases are not open yet."} Subscription billing is managed separately.<details className="mt-2"><summary className="cursor-pointer text-zinc-300">Billing service details</summary><p className="mt-2">Stripe mode: {stripe.mode}. Credit checkout: {creditMode ?? "closed"}.</p></details></div>
    </div>
  );
}
