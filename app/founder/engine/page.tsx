import { EngineRoom } from "@/components/founder/EngineRoom";
import { readEngineOverview } from "@/lib/engine/engineOverview.server";

export const dynamic = "force-dynamic";

/** Scheduled background jobs: recorded runs, failures and late jobs. The layout has already checked that the viewer is the founder. */
export default async function FounderEnginePage() {
  return <EngineRoom overview={await readEngineOverview(new Date(), { recovery: true })} />;
}
