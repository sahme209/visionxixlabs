import { InvestorUpdateDraft } from "@/components/founder/InvestorUpdateDraft";
import { readBusinessOverview } from "@/lib/founder/founderBusiness";
import { readFounderOperations } from "@/lib/founder/founderOperations";
import { investorUpdate } from "@/lib/founder/investorUpdate";
import { readCustomers } from "@/lib/founder/founderWorkspace";
import { readFeatureAdoption, readFeaturesByWorkspace } from "@/lib/founder/founderFeatureAdoption";
import { withStoppedFeatures } from "@/lib/founder/customerList";
import { readMonthlyMoney } from "@/lib/founder/founderMoney";
import { revenueAtRisk } from "@/lib/founder/revenueAtRisk";
import { roomToGrow } from "@/lib/founder/roomToGrow";

export const dynamic = "force-dynamic";

/** Founder investor update draft. The layout has already checked that the viewer is the founder. */
export default async function FounderInvestorsPage() {
  const now = new Date();
  const [overview, ops, rows, money, features, adoption] = await Promise.all([readBusinessOverview(now), readFounderOperations(now).catch(() => null), readCustomers(now).catch(() => null), readMonthlyMoney(now).catch(() => null), readFeaturesByWorkspace(now).catch(() => null), readFeatureAdoption(now).catch(() => null)]);
  const customers = rows && features ? withStoppedFeatures(rows, features) : rows;
  const draft = investorUpdate(overview, ops, now, {
    atRisk: customers && revenueAtRisk(customers, now, 5, features !== null),
    grow: customers && roomToGrow(customers, now),
    yearOverYearKept: money?.movement?.yearOverYearKept ?? null,
    adoption,
  });
  return (
    <div className="space-y-5 pb-10">
      <div><h1 className="text-2xl font-semibold tracking-tight">Investor update</h1><p className="mt-1 text-sm text-zinc-400">A monthly update drafted from this month&apos;s recorded numbers. Edit it, copy it and send it from your own email. Nothing is sent from here.</p></div>
      <section aria-labelledby="draft-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
        <h2 id="draft-heading" className="text-base font-medium text-zinc-50">Draft for this month</h2>
        <p className="mt-0.5 text-xs text-zinc-500">Lines in brackets are for you to fill in. Edits stay on this page until you leave it.</p>
        {draft.missing.length > 0 && <p role="status" className="mt-2 text-sm text-zinc-300">Left out because the records could not be read: {draft.missing.join(", ")}.</p>}
        <InvestorUpdateDraft subject={draft.subject} body={draft.body} />
      </section>
    </div>
  );
}
