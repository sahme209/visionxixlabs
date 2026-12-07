import { STARTER, STARTER_LABEL, starterLaneConfigured } from "@/lib/billing/starterActions";
import { ServicePriceEstimator } from "@/components/marketing/ServicePriceEstimator";
import { PipeFlow } from "@/components/marketing/pipeKit/PipeFlow";
import { EARLY_SIGNUP_RULE, SERVICE_PRICE_LIST } from "@/lib/billing/servicePricing";
import { offeredPaidAddOns } from "@/lib/billing/paidAddOns";
import { creditCheckoutMode } from "@/lib/billing/stripeHelper";
import { PREPAID_FLOW_STAGES } from "@/lib/marketing/prepaidFlowModel";
import { ownedPlansBinding, ownedPlansIntentState } from "@/lib/billing/ownedCheckoutBridge/http";
import { isolatedRuntimeRequested } from "@/lib/billing/isolatedApplication/runtime";
import type { Metadata } from "next";
import Link from "next/link";
import { isSelfServiceBillingEnabled } from "@/lib/billing/publicPlanCatalog";
import { AI_RATE_CARD, rateCardEffectiveLabel, customerPriceCents, EFFORT_LEVEL_ESTIMATE, effortLevelCostRangeCents, customerUsdPerMTok } from "@/lib/billing/aiRateCard";
import { ADD_ON_CATALOG, isOfferedAddOn } from "@/lib/billing/addOnCatalog";
import { currentContext } from "@/lib/auth/currentContext";
import { parsePublicPlanSelection } from "@/lib/billing/planSelection";
import type { PublicCheckoutWorkspace, OwnedCheckoutIntentState } from "@/components/billing/PublicPlansCatalog";
import { PublicPlansCatalog } from "@/components/billing/PublicPlansCatalog";
import { PlanScreens } from "@/components/marketing/ProductBento";
import { PageSectionNav } from "@/components/marketing/PageSectionNav";

export const metadata: Metadata = {
  title: "Get started with V19",
  alternates: { canonical: "/plans" },
  description:
    "V19 is free to explore with unlimited users. You pay from a prepaid balance: for AI as you use it, and from 1 July 2027 for production services above your free ones. Exact rates, the cost shown before each AI action, and never a charge beyond what you prepaid.",
};

const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const perMTok = (value: number) => `$${value.toFixed(2)}`;

// Worked example from the rate card: 20,000 input tokens and 4,096 output
// tokens on the paid-lane model. Provider cost is rounded up to whole cents.
const EXAMPLE_INPUT_TOKENS = 20_000;
const EXAMPLE_OUTPUT_TOKENS = 4_096;
const exampleRate = AI_RATE_CARD.perModelRates[0];
const exampleProviderCents = Math.ceil(
  (EXAMPLE_INPUT_TOKENS * exampleRate.providerUsdPerMTok.input + EXAMPLE_OUTPUT_TOKENS * exampleRate.providerUsdPerMTok.output) / 10_000,
);
const exampleCustomerCents = customerPriceCents(exampleProviderCents);

const CREDIT_PACKS = ADD_ON_CATALOG.filter((pack) => pack.category === "ai_credits" && isOfferedAddOn(pack));

const minimumTopUp = usd(AI_RATE_CARD.minimumTopUpCents).replace(/\.00$/, "");
const PLAN_QUESTIONS: { q: string; a: string }[] = [
  { q: "Does the price depend on how many people use V19?", a: "No. Every workspace has unlimited users. You pay only for AI you use, from a prepaid balance, and, from 1 July 2027, for production services above your free ones." },
  { q: "Do I need a card to start?", a: "No. You can create a workspace and run governed deployments through your own runner without a card." },
  { q: "Can I be charged more than I prepaid?", a: "No. The cost of each AI action is shown before it runs, and an action never costs more than the hold shown before it runs." },
  { q: "Do credits expire, and can I get a refund?", a: `Paid credits never expire (bonus credit from larger packs expires 12 months after payment). Unused prepaid balance is refundable on request within ${AI_RATE_CARD.refundWindowDays} days of purchase.` },
  { q: "Can I use my own AI provider key?", a: "Yes. Bring your own Anthropic or OpenAI key. The first $50 of own-key usage each month has no fee; after that V19 charges 10% of the provider's list price, paid from your prepaid balance." },
  { q: "Do companies need a sales call or contract?", a: "No. Annual commitments start at $5,000 a year and are bought with a click on standard click-through terms. Every dollar becomes credit for AI and production services." },
];

export default async function PlansPage({ searchParams }: { searchParams?: Promise<{ plan?: string | string[]; interval?: string | string[]; checkout?: string | string[] }> }) {
  const params = await searchParams ?? {};
  const cancellationReturnContext = params.checkout === "canceled";
  // Prepaid AI credits are bought with the existing one-time Stripe Checkout
  // from workspace billing, behind the existing self-service gate.
  const isolated = isolatedRuntimeRequested();
  const creditPurchasesOpen = !isolated && isSelfServiceBillingEnabled() && creditCheckoutMode() !== null;

  // Owned TEST checkout rehearsal: only inside the isolated synthetic test
  // runtime (never in production). Seat plans are not offered publicly.
  const ownedBinding = isolated ? await ownedPlansBinding() : null;
  let ownedIntentState: OwnedCheckoutIntentState = "unavailable";
  let workspace: PublicCheckoutWorkspace = { status: "unavailable" };
  if (ownedBinding) {
    try {
      const context = await currentContext();
      workspace = !context.isAuthenticated ? { status: "signed_out" }
        : context.organizationId && context.roles.length > 0 && ownedBinding.organizationId === String(context.organizationId) ? { status: "ready", organizationId: String(context.organizationId), label: context.workspaceLabel ?? "Current workspace" }
          : { status: "unavailable" };
      if (workspace.status === "ready" && context.userId) ownedIntentState = await ownedPlansIntentState(String(context.userId), workspace.organizationId);
    } catch { /* The public page stays readable without billing authority. */ }
  }

  return (
    <main className="public-pricing-page relative isolate overflow-hidden">
      {cancellationReturnContext && <p role="status" className="mx-auto mt-6 max-w-[1280px] px-5 text-sm leading-6 text-zinc-400 sm:px-8 lg:px-10">Back from checkout. This page makes no billing changes and the URL does not confirm a payment outcome. <Link href="/control/usage-billing" className="text-orange-300 underline underline-offset-4">Review workspace billing</Link>.</p>}

      <section className="mx-auto max-w-[1280px] px-5 pb-12 pt-16 sm:px-8 sm:pt-24 lg:px-10 lg:pb-16">
        <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-zinc-400">Get started</p>
        <div className="mt-5 grid gap-6 lg:grid-cols-[1fr_0.9fr] lg:items-end lg:gap-16">
          <h1 className="max-w-2xl text-[clamp(2.5rem,5vw,4.5rem)] font-medium leading-[1.04] tracking-tighter text-zinc-100">
            Free to explore.<br /><span className="text-zinc-400">Prepay only for what you use.</span>
          </h1>
          <p className="max-w-xl text-base leading-7 text-zinc-400">
            One system for the whole release process: deploys, change tickets, approvals and audit evidence are part of V19 for every workspace, with unlimited users. You pay only from a prepaid balance: for AI as you use it, and from 1 July 2027 for production services above your free ones. No seats, no contract, and you are never charged more than you prepaid.
          </p>
        </div>
      </section>
      <PageSectionNav items={[{href:"#services",label:"Service pricing"},{href:"#ai-rates",label:"AI rates and refunds"},{href:"#plan-screens-title",label:"What is included"},{href:"#plans-faq-title",label:"Pricing questions"}]} />

      <section aria-label="How V19 is offered" className="mx-auto grid max-w-[1280px] gap-4 px-5 pb-12 sm:px-8 lg:grid-cols-3 lg:px-10 lg:pb-16">
        <article className="flex flex-col rounded-xl border border-white/9 bg-[#181818] p-6">
          <p className="text-[11px] uppercase tracking-[0.16em] text-zinc-400">V19</p>
          <h2 className="mt-2 text-xl font-medium tracking-[-0.03em] text-zinc-100">Free to explore</h2>
          <p className="public-plan-price">$0<span>unlimited users</span></p>
          <ul className="mt-5 space-y-3 text-sm leading-6 text-zinc-300">
            <li>No V19 monthly cap on deployments through your own runner</li>
            <li>Approval gates, audit history and recovery included</li>
            <li>No card required to create a workspace</li>
            <li>Free for personal projects too: <Link href="/personal" className="underline underline-offset-4">guard your own deploys and AI agent</Link></li>
          </ul>
          <div className="mt-auto pt-8">
            <Link href="/auth/signup" className="flex min-h-11 items-center justify-center rounded-lg bg-zinc-100 px-5 text-sm font-semibold text-zinc-950 transition hover:bg-white">Create a free account</Link>
            <p className="mt-2 text-center text-xs text-zinc-400">Then <Link href="/download" className="underline underline-offset-4">download the desktop app</Link> and sign in. Invited teammates join from their invite link.</p>
          </div>
        </article>

        <article className="public-plan-featured flex flex-col rounded-xl border border-white/15 bg-brand-ink-card p-6">
          <p className="text-[11px] uppercase tracking-[0.16em] text-zinc-400">AI usage</p>
          <h2 className="mt-2 text-xl font-medium tracking-[-0.03em] text-zinc-100">Prepaid credits, no seats</h2>
          <p className="public-plan-price">{usd(AI_RATE_CARD.minimumTopUpCents).replace(/\.00$/, "")}<span>minimum top-up</span></p>
          <figure className="mt-5 rounded-lg border border-white/8 bg-black/30 p-4" aria-label="Example credit meter">
            <figcaption className="text-[11px] uppercase tracking-[0.14em] text-zinc-400">Example credit meter</figcaption>
            <div className="mt-3 flex items-baseline justify-between text-sm text-zinc-300"><span>Prepaid balance</span><span className="tabular-nums text-zinc-100">{usd(AI_RATE_CARD.minimumTopUpCents)}</span></div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/8" aria-hidden><div className="h-full w-full rounded-full bg-zinc-300" /></div>
            <p className="mt-3 text-xs leading-5 text-zinc-400">Shown before you run it: a typical code analysis costs about {usd(exampleCustomerCents)}.</p>
          </figure>
          <ul className="mt-5 space-y-3 text-sm leading-6 text-zinc-300">
            <li>Cost shown before each action</li>
            <li>Never charged more than you prepaid</li>
            <li>Minimum top-up {usd(AI_RATE_CARD.minimumTopUpCents)}; credits never expire</li>
            <li>Bring your own Anthropic or OpenAI key: the first $50 each month has no fee, then 10% of the provider&apos;s list price</li>
            <li>Moving from Harness or Octopus? <Link href="/switch" className="underline underline-offset-4">6 months of free services and up to $2,500 of credit</Link></li>
            {starterLaneConfigured() && <li>{STARTER.bankActions} free AI actions to start, plus {STARTER.monthlyActions} a month, on {STARTER_LABEL}, while this offer lasts</li>}
          </ul>
          <div className="mt-auto flex flex-col gap-3 pt-8">
            <a href="#ai-rates" className="flex min-h-11 items-center justify-center rounded-lg border border-white/15 px-5 text-sm font-medium text-zinc-200 transition hover:bg-white/4">See AI rates</a>
            {creditPurchasesOpen
              ? <Link href="/auth/signin?callbackUrl=%2Fcontrol%2Fusage-billing" className="flex min-h-11 items-center justify-center rounded-lg bg-white px-5 text-sm font-semibold text-zinc-950 transition hover:bg-zinc-200">Buy prepaid credits</Link>
              : <p className="text-xs leading-5 text-zinc-400">Credit purchases are not open yet. No charge can be started from this page.</p>}
          </div>
        </article>

        <article className="flex flex-col rounded-xl border border-white/9 bg-[#181818] p-6">
          <p className="text-[11px] uppercase tracking-[0.16em] text-zinc-400">Companies</p>
          <h2 className="mt-2 text-xl font-medium tracking-[-0.03em] text-zinc-100">Annual commitment, self-serve</h2>
          <p className="public-plan-price">$5,000<span>a year, from</span></p>
          <ul className="mt-5 space-y-3 text-sm leading-6 text-zinc-300">
            <li>$5,000, $25,000 (+10% bonus) or $100,000 (+20% bonus) a year, bought with a click</li>
            <li>Every dollar is credit for AI and production services, never a fee</li>
            <li>Standard click-through terms; no sales call or contract negotiation</li>
          </ul>
          <div className="mt-auto pt-8">
            <Link href="/auth/signin?callbackUrl=%2Fcontrol%2Fusage-billing" className="flex min-h-11 items-center justify-center rounded-lg border border-white/15 px-5 text-sm font-medium text-zinc-200 transition hover:bg-white/4">See commitments</Link>
          </div>
        </article>
      </section>

      <section id="services" aria-labelledby="services-heading" className="mx-auto max-w-[1280px] px-5 pb-12 sm:px-8 lg:px-10 lg:pb-16">
        <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-zinc-400">Production services</p>
        <h2 id="services-heading" className="mt-3 text-2xl font-medium tracking-[-0.035em] text-zinc-100 sm:text-3xl">Priced per production service, not per person</h2>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">A production service is a repository V19 deploys to a production environment in a month. Charging starts 1 July 2027; until then every service is free. {EARLY_SIGNUP_RULE}</p>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-300">Switching from another tool? Each month your company runs 5 or more production services through V19, it gets $500 of AI credit automatically, for up to 5 months ($2,500). No form to fill in. Evaluating for a company? An owner can start a free evaluation with $100 of AI credit for 60 days in one click.</p>
        <ServicePriceEstimator />
        <div className="mt-6 overflow-x-auto rounded-xl border border-white/9">
          <table className="w-full text-left text-sm">
            <thead className="text-zinc-400"><tr><th scope="col" className="px-4 py-3 font-medium">What</th><th scope="col" className="px-4 py-3 font-medium">Price</th></tr></thead>
            <tbody>{SERVICE_PRICE_LIST.map((row) => <tr key={row.what} className="border-t border-white/7"><td className="px-4 py-3 text-zinc-200">{row.what}</td><td className="px-4 py-3 text-zinc-300">{row.price}</td></tr>)}</tbody>
          </table>
        </div>
        {offeredPaidAddOns().length ? (
          <div id="add-ons" className="mt-8">
            <h3 className="text-base font-medium text-zinc-100">Optional add-ons</h3>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">Offered only where you need them, with the price on the button and the free way next to it. Nothing here is required.</p>
            <ul className="mt-4 max-w-3xl space-y-2 text-sm">{offeredPaidAddOns().map((a) => <li key={a.key} className="text-zinc-300"><span className="text-zinc-100">{a.name}</span>: {a.priceLine}. Offered in {a.placement}. Free way: {a.freePath.toLowerCase()}.</li>)}</ul>
          </div>
        ) : null}
      </section>

      <section id="ai-rates" aria-labelledby="ai-rates-heading" className="border-y border-white/[0.07] px-5 py-12 sm:px-8 lg:px-10 lg:py-16">
        <div className="mx-auto max-w-[1184px]">
          <p className="text-[11px] uppercase tracking-[0.16em] text-zinc-400">Before any charge</p>
          <h2 id="ai-rates-heading" className="mt-3 text-2xl font-medium tracking-[-0.035em] text-zinc-100 sm:text-3xl">AI rates, limits and refunds</h2>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">
            <span className="text-zinc-200">{AI_RATE_CARD.label}</span>, effective {rateCardEffectiveLabel(AI_RATE_CARD.effectiveDate)}. Customer price is {AI_RATE_CARD.marginMultiplier}× the provider&apos;s published token cost.
          </p>

          <div role="region" aria-label="Per-model AI rates" tabIndex={0} className="mt-8 overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300">
            <table className="w-full min-w-[560px] text-left text-sm">
              <caption className="sr-only">Per-model AI rates in USD per million tokens</caption>
              <thead className="text-xs text-zinc-400">
                <tr><th scope="col" className="py-2 pr-4 font-medium">Model</th><th scope="col" className="py-2 pr-4 font-medium">Input</th><th scope="col" className="py-2 pr-4 font-medium">Cached input</th><th scope="col" className="py-2 pr-4 font-medium">Output</th></tr>
              </thead>
              <tbody className="text-zinc-200">
                {AI_RATE_CARD.perModelRates.map((rate) => (
                  <tr key={rate.model} className="border-t border-white/[0.07]">
                    <th scope="row" className="py-3 pr-4 font-medium">{rate.displayName}</th>
                    <td className="py-3 pr-4 tabular-nums">{perMTok(customerUsdPerMTok(rate, "input"))} / 1M tokens</td>
                    <td className="py-3 pr-4 tabular-nums">{perMTok(customerUsdPerMTok(rate, "cachedInput"))} / 1M tokens</td>
                    <td className="py-3 pr-4 tabular-nums">{perMTok(customerUsdPerMTok(rate, "output"))} / 1M tokens</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs leading-5 text-zinc-400">
            Example: {EXAMPLE_INPUT_TOKENS.toLocaleString("en-US")} input and {EXAMPLE_OUTPUT_TOKENS.toLocaleString("en-US")} output tokens on {exampleRate.displayName} cost {usd(exampleProviderCents)} at provider rates, so you pay {usd(exampleCustomerCents)}. Provider rates: {AI_RATE_CARD.providerRateSource}.
          </p>

          <section aria-labelledby="prepaid-flow" className="mt-12">
            <h3 id="prepaid-flow" className="text-lg font-medium text-zinc-100">How prepaid AI works</h3>
            <p className="mt-2 max-w-3xl text-[15px] leading-7 text-zinc-400">Five steps from top-up to final debit. You see the cost first and are never charged beyond what you prepaid.</p>
            <div className="mt-6"><PipeFlow stages={PREPAID_FLOW_STAGES} label="How prepaid AI works" /></div>
          </section>

          <h3 className="mt-10 text-sm font-medium text-zinc-100">Expected cost per action, by AI level</h3>
          <div role="region" aria-label="Estimated cost by AI level" tabIndex={0} className="mt-3 overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300">
            <table className="w-full min-w-[520px] text-left text-sm text-zinc-300">
              <caption className="sr-only">Estimated cost per action by AI level, in USD</caption>
              <thead className="text-xs text-zinc-400"><tr><th scope="col" className="pb-2 pr-4 font-normal">Level</th><th scope="col" className="pb-2 pr-4 font-normal">Up to</th><th scope="col" className="pb-2 pr-4 font-normal">Typical use</th><th scope="col" className="pb-2 font-normal">Estimated range</th></tr></thead>
              <tbody>
                {EFFORT_LEVEL_ESTIMATE.levels.map((level) => {
                  const range = effortLevelCostRangeCents(level.label);
                  return (
                    <tr key={level.label} className="border-t border-white/[0.07]">
                      <th scope="row" className="py-3 pr-4 font-medium">{level.label}</th>
                      <td className="py-3 pr-4 tabular-nums">{range.maxSteps} steps</td>
                      <td className="py-3 pr-4 text-zinc-400">{level.use}</td>
                      <td className="py-3 tabular-nums">{usd(range.lowCents)} – {usd(range.highCents)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs leading-5 text-zinc-400">
            Estimates on {exampleRate.displayName}. Every level uses the same 1.5x; higher levels cost more only because they can take more steps. The low end is an action that finishes in one short step; the high end is every allowed step using large context and maximum output. The exact hold is shown before each action, and you pay 1.5x the actual provider cost, never more than the hold.
          </p>

          <div className="mt-10 grid gap-8 lg:grid-cols-3">
            <div>
              <h3 className="text-sm font-medium text-zinc-100">Prepaid credit</h3>
              <ul className="mt-3 space-y-2 text-sm leading-6 text-zinc-400">
                {CREDIT_PACKS.map((pack) => <li key={pack.sku}>{usd(pack.priceCents)} prepaid: {usd(pack.deliveredAICreditsCents)} of {pack.sku.startsWith("commitment_") ? "credit for AI and production services" : "AI usage"}{pack.bonusAICreditsCents ? `, plus ${usd(pack.bonusAICreditsCents)} bonus credit` : ""}</li>)}
              </ul>
            </div>
            <div>
              <h3 className="text-sm font-medium text-zinc-100">Limits</h3>
              <ul className="mt-3 space-y-2 text-sm leading-6 text-zinc-400">
                <li>Workspace approvals and your CI and cloud provider limits still apply.</li>
                <li>Your CI and cloud providers bill you separately for their services.</li>
                <li>Before an action runs, a hold slightly above the expected price is placed on your balance. You pay only the final price; the rest is released.</li>
              </ul>
            </div>
            <div>
              <h3 className="text-sm font-medium text-zinc-100">Refunds</h3>
              <ul className="mt-3 space-y-2 text-sm leading-6 text-zinc-400">
                {AI_RATE_CARD.refundRules.map((rule) => <li key={rule}>{rule}</li>)}
              </ul>
            </div>
          </div>

          <div className="mt-10">
            <h3 className="text-sm font-medium text-zinc-100">Billing disclosures</h3>
            <ul className="mt-3 grid gap-2 text-sm leading-6 text-zinc-400 lg:grid-cols-2">
              {AI_RATE_CARD.disclosures.map((line) => <li key={line}>{line}</li>)}
            </ul>
          </div>
        </div>
      </section>

      {ownedBinding && (
        <section aria-label="Owned TEST checkout rehearsal" className="mx-auto max-w-[1280px] px-5 py-12 sm:px-8 lg:px-10">
          <p className="border-l-2 border-orange-400/70 pl-3 text-xs leading-5 text-zinc-400">Owned TEST checkout rehearsal · synthetic test runtime only · no live billing</p>
          <PublicPlansCatalog ownedIntentState={ownedIntentState} ownedTestCheckout checkoutEnabled initialSelection={parsePublicPlanSelection(params)} workspace={workspace} />
        </section>
      )}

      <div className="mx-auto max-w-[1280px] px-5 sm:px-8 lg:px-10"><PlanScreens /></div>
      <section aria-labelledby="plans-faq-title" className="public-faq mx-auto max-w-[1200px] px-5 py-20 sm:px-8 lg:px-10">
        <div className="public-faq-intro">
          <h2 id="plans-faq-title" className="text-3xl font-semibold tracking-[-0.03em] text-white">Pricing questions</h2>
          <p className="mt-4 text-sm leading-6 text-zinc-400">Minimum top-up {minimumTopUp}. <Link href="/docs/faq" className="underline underline-offset-4">All questions</Link></p>
        </div>
        <div className="divide-y divide-white/8 border-y border-white/8">
          {PLAN_QUESTIONS.map((it) => (
            <details key={it.q} className="group py-5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[15px] text-zinc-100 [&::-webkit-details-marker]:hidden">
                {it.q}
                <span aria-hidden className="text-lg text-zinc-500 transition group-open:rotate-45 motion-reduce:transition-none">+</span>
              </summary>
              <p className="mt-3 text-sm leading-6 text-zinc-400">{it.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="mx-auto flex max-w-[1280px] flex-col gap-6 px-5 py-16 sm:px-8 lg:flex-row lg:items-center lg:justify-between lg:px-10">
        <div>
          <p className="text-[11px] uppercase tracking-[0.16em] text-zinc-400">No billing decision required</p>
          <h2 className="mt-3 max-w-2xl text-2xl font-medium tracking-[-0.035em] text-zinc-100 sm:text-3xl">See the workflow before you prepay anything.</h2>
        </div>
        <Link href="/demo" className="inline-flex min-h-11 shrink-0 items-center justify-center self-start rounded-lg border border-white/15 px-5 text-sm font-medium text-zinc-200 transition hover:bg-white/4 lg:self-auto">
          Explore the interactive demo
        </Link>
      </section>
    </main>
  );
}
