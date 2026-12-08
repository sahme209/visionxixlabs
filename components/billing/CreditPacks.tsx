import { PurchaseAddOnButton } from "@/components/billing/PurchaseAddOnButton";
import { ADD_ON_CATALOG, isCommitmentSku, isOfferedAddOn } from "@/lib/billing/addOnCatalog";
import { packTokenEstimate } from "@/lib/billing/aiRateCard";
import { TERMS_VERSION } from "@/lib/legal/termsVersion";
import { suggestCreditPack } from "@/lib/billing/creditSuggestion";

const money = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const tokens = (n: number) => (n >= 1_000_000 ? `${(Math.round(n / 100_000) / 10).toLocaleString("en-US")}M` : `${Math.round(n / 1_000).toLocaleString("en-US")}K`);

/** Prepaid AI credit packs with a Buy button for owners and admins. Credits never expire. */
export function CreditPacks({ organizationId, canManage, open, balance }: { organizationId: string; canManage: boolean; open: boolean; balance?: { usedCents: number; leftCents: number; now: Date; /** The Overview's own pace sentence, so both tabs say the same thing. */ paceText?: string; runsOut?: boolean } | null }) {
  const packs = ADD_ON_CATALOG.filter((a) => a.category === "ai_credits" && isOfferedAddOn(a) && !isCommitmentSku(a.sku)).sort((a, b) => a.priceCents - b.priceCents);
  // The same reading the desktop app uses: this month's own pace carried to the end of the month.
  const likePacks = packs.map((p) => ({ sku: p.sku, priceCents: p.priceCents, creditCents: p.deliveredAICreditsCents, bonusCents: p.bonusAICreditsCents ?? 0 }));
  const byMonth = balance ? suggestCreditPack({ usedCents: balance.usedCents, leftCents: balance.leftCents, now: balance.now, packs: likePacks }) : null;
  // When the last days ran faster than the month so far, the Overview already says it runs out: point at the smallest top-up.
  const suggestion = byMonth ?? (balance?.runsOut && packs.length ? { sku: packs[0].sku, shortfallCents: 0, reason: "The smallest top-up; the last days ran faster than the month so far." } : null);
  return (
    <section className="mt-6 rounded-xl border border-white/8 bg-[#171717] p-6" aria-labelledby="credit-packs-heading">
      <h2 id="credit-packs-heading" className="text-[15px] font-semibold">Buy AI credits</h2>
      <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">Prepaid, like API credits from model providers: pay once, spend as you use AI, never billed after the fact. Paid credits never expire; larger packs add bonus credit that expires after 12 months. Token counts are estimates for the default model; the cost of each AI action is shown before it runs.</p>
      {balance && <p role="status" className="mt-4 text-[13px] leading-5 text-zinc-200"><span className="cockpit-state-dot" data-tone={suggestion ? "amber" : "green"} aria-hidden="true" />{[`${money(balance.leftCents)} left.`, balance.paceText ?? (balance.usedCents === 0 ? "Nothing has been used this month yet." : byMonth ? null : "At this month's pace that lasts the month."), byMonth ? `At this month's pace the rest of the month needs about ${money(byMonth.shortfallCents)} more.` : null].filter(Boolean).join(" ")}</p>}
      <ul className="mt-4 grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {packs.map((pack) => {
          const suggested = suggestion?.sku === pack.sku;
          const est = packTokenEstimate(pack.deliveredAICreditsCents);
          return (
            <li key={pack.sku} data-suggested={suggested || undefined} className={`flex flex-col justify-between gap-4 rounded-xl border bg-[#151515] p-4 ${suggested ? "border-[#5a9ff5]" : "border-white/8"}`}>
              <div>
                {suggested && <p className="mb-2 text-xs text-zinc-200"><span className="cockpit-state-dot" data-tone="green" aria-hidden="true" />Suggested · {suggestion.reason}</p>}
                <p className="text-2xl tabular-nums text-zinc-100">{money(pack.priceCents)}</p>
                <p className="mt-1 text-sm text-zinc-300">{money(pack.deliveredAICreditsCents)} of AI credit</p>
                {pack.bonusAICreditsCents ? <p className="mt-1 text-xs text-zinc-200">+ {money(pack.bonusAICreditsCents)} bonus credit <span className="text-zinc-400">(used first, expires after 12 months)</span></p> : null}
                <p className="mt-2 text-xs leading-5 text-zinc-400">About {tokens(est.inputTokens)} input or {tokens(est.outputTokens)} output tokens on {est.model}</p>
              </div>
              {open && canManage ? <PurchaseAddOnButton sku={pack.sku} organizationId={organizationId} label={`Buy ${money(pack.priceCents)}`} /> : null}
            </li>
          );
        })}
      </ul>
      {!open ? <p className="mt-4 text-xs text-zinc-400">Credit purchases are not open yet.</p>
        : !canManage ? <p className="mt-4 text-xs text-zinc-400">Only workspace owners and admins can buy credits. Ask one of them to top up.</p> : null}
    </section>
  );
}

/** Annual commitments: one click, same prepaid wallet, bonus on larger tiers. */
export function CommitmentOffers({ organizationId, canManage, open, activeUntil }: { organizationId: string; canManage: boolean; open: boolean; activeUntil: string | null }) {
  const tiers = ADD_ON_CATALOG.filter((a) => isCommitmentSku(a.sku)).sort((a, b) => a.priceCents - b.priceCents);
  return (
    <section className="mt-6 rounded-xl border border-white/8 bg-[#171717] p-6" aria-labelledby="commitment-heading">
      <h2 id="commitment-heading" className="text-[15px] font-semibold">Annual commitment</h2>
      <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">For companies: prepay for the year by card or, where your Stripe account offers it, bank payment. Every dollar is credit for AI and production services, never a fee, and it never expires while your account is active. Larger commitments add bonus credit that expires after 12 months. No contract to negotiate; the standard terms apply.</p>
      {activeUntil && <p className="mt-3 text-xs text-zinc-200">Company commitment active until {activeUntil.slice(0, 10)}.</p>}
      <ul className="mt-4 grid gap-3 sm:grid-cols-3">
        {tiers.map((t) => (
          <li key={t.sku} className="flex flex-col justify-between gap-4 rounded-xl border border-white/8 bg-[#151515] p-4">
            <div>
              <p className="text-2xl tabular-nums text-zinc-100">{money(t.priceCents)}<span className="text-sm text-zinc-400"> / year</span></p>
              <p className="mt-1 text-sm text-zinc-300">{money(t.deliveredAICreditsCents)} of credit</p>
              {t.bonusAICreditsCents ? <p className="mt-1 text-xs text-zinc-200">+ {money(t.bonusAICreditsCents)} bonus credit <span className="text-zinc-400">(expires after 12 months)</span></p> : null}
            </div>
            {open && canManage ? <PurchaseAddOnButton sku={t.sku} organizationId={organizationId} label={`Commit ${money(t.priceCents)}`} termsVersion={TERMS_VERSION} /> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
