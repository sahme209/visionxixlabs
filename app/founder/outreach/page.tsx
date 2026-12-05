import { OutreachQueueView } from "@/components/founder/OutreachQueue";
import { readOutreach } from "@/lib/founder/founderOutreach";

export const dynamic = "force-dynamic";

/** Reach out today. The layout has already checked that the viewer is the founder. */
export default async function FounderOutreachPage() {
  return <OutreachQueueView queue={await readOutreach()} />;
}
