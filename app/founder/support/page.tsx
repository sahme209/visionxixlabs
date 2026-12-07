import { SupportOverviewView } from "@/components/founder/SupportOverview";
import { readSupportOverview } from "@/lib/founder/founderSupport";

export const dynamic = "force-dynamic";

/** How V19 Support is doing. The layout has already checked that the viewer is the founder. */
export default async function FounderSupportPage() {
  const now = new Date();
  return <SupportOverviewView overview={await readSupportOverview(now)} now={now} generatedAt={now.toISOString()} />;
}
