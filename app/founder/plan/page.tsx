import { GrowthModel } from "@/components/founder/GrowthModel";
import { readBusinessOverview } from "@/lib/founder/founderBusiness";
import { readMonthlyMoney } from "@/lib/founder/founderMoney";
import { driversFromRecords } from "@/lib/founder/growthModel";
import { PUBLIC_PLAN_CATALOG } from "@/lib/billing/publicPlanCatalog";

export const dynamic = "force-dynamic";

/** Growth model: today's recorded numbers as the starting point, every driver editable. The layout has already checked the founder. */
export default async function FounderPlanPage() {
  const now = new Date();
  const [business, money] = await Promise.all([readBusinessOverview(now), readMonthlyMoney(now)]);
  const r = business.revenue;
  const listPriceCents = Math.min(...PUBLIC_PLAN_CATALOG.map((p) => p.monthlyPricePerUserCents).filter((c) => c > 0));
  const { drivers, assumed } = driversFromRecords({
    mrrCents: r ? r.mrrListCents + r.last30Cents : 0,
    payingCustomers: r?.paidWorkspaces ?? 0,
    firstTimePayers: money ? money.money.months.slice(0, -1).map((m) => m.firstTimePayers) : [],
    listPriceCents: Number.isFinite(listPriceCents) ? listPriceCents : 0,
  });
  return (
    <div className="max-w-6xl space-y-5 pb-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Growth model</h1>
        <p className="mt-1 max-w-3xl text-sm text-zinc-400">Today&apos;s recorded revenue and customers, run forward month by month. Change any driver, or pick a scenario, to see when each milestone on the way to a $2B company lands and what growth the goal needs.</p>
      </div>
      {(!r || !money) && <p role="status" className="rounded-xl border border-amber-300/20 bg-amber-300/5 p-4 text-sm text-amber-100">Some records could not be read right now, so the starting numbers are marked as assumptions. Reload to try again.</p>}
      <GrowthModel recorded={drivers} assumed={!r || !money ? ["startMrrCents", "startCustomers", ...assumed] : assumed} now={now.toISOString()} />
    </div>
  );
}
