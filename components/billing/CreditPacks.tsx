import { PurchaseAddOnButton } from "@/components/billing/PurchaseAddOnButton";
import { ADD_ON_CATALOG, isOfferedAddOn } from "@/lib/billing/addOnCatalog";
import { packTokenEstimate } from "@/lib/billing/aiRateCard";

const money = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const tokens = (n: number) => (n >= 1_000_000 ? `${(Math.round(n / 100_000) / 10).toLocaleString("en-US")}M` : `${Math.round(n / 1_000).toLocaleString("en-US")}K`);

/** Prepaid AI credit packs with a Buy button for owners and admins. Credits never expire. */
export function CreditPacks({ organizationId, canManage, open }: { organizationId: string; canManage: boolean; open: boolean }) {
  const packs = ADD_ON_CATALOG.filter((a) => a.category === "ai_credits" && isOfferedAddOn(a)).sort((a, b) => a.priceCents - b.priceCents);
  return (
    <section className="mt-6 rounded-2xl border border-white/8 bg-[#171717] p-5 sm:p-7" aria-labelledby="credit-packs-heading">
      <h2 id="credit-packs-heading" className="text-lg font-medium">Buy AI credits</h2>
      <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">Prepaid, like API credits from model providers: pay once, spend as you use AI, never billed after the fact. Paid credits never expire; larger packs add bonus credit that expires after 12 months. Token counts are estimates for the default model; the cost of each AI action is shown before it runs.</p>
      <ul className="mt-5 grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {packs.map((pack) => {
          const est = packTokenEstimate(pack.deliveredAICreditsCents);
          return (
            <li key={pack.sku} className="flex flex-col justify-between gap-4 rounded-xl border border-white/8 bg-[#151515] p-4">
              <div>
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
