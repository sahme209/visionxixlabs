import { SupportOverviewView } from "@/components/founder/SupportOverview";
import { readFounderDoc } from "@/lib/founder/founderDocs";
import { readSupportOverview } from "@/lib/founder/founderSupport";

export const dynamic = "force-dynamic";

/** How V19 Support is doing, with what it passed to you first. The layout has already checked that the viewer is the founder. */
export default async function FounderSupportPage() {
  const now = new Date();
  const [overview, followUps] = await Promise.all([readSupportOverview(now), readFounderDoc("lead-followups").catch(() => null)]);
  return <SupportOverviewView overview={overview} followUpsVersion={followUps?.version ?? null} now={now.toISOString()} live />;
}
