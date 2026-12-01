import { RunTheBusiness } from "@/components/founder/RunTheBusiness";
import { readFounderOperations } from "@/lib/founder/founderOperations";

export const dynamic = "force-dynamic";

/** Founder operations page. The layout has already checked that the viewer is the founder. */
export default async function FounderOperationsPage() {
  return <RunTheBusiness data={await readFounderOperations()} />;
}
