import { CohortRetentionView } from "@/components/founder/CohortRetention";
import { readMonthlyMoney } from "@/lib/founder/founderMoney";

export const dynamic = "force-dynamic";

/** Cohort retention. The layout has already checked that the viewer is the founder. */
export default async function FounderCohortsPage() {
  const data = await readMonthlyMoney(new Date());
  return <CohortRetentionView data={data ? { cohorts: data.cohorts, testMode: data.testMode, capped: data.capped } : null} />;
}
