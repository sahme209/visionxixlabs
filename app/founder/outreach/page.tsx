import { OutreachQueueView } from "@/components/founder/OutreachQueue";
import { readOutreach } from "@/lib/founder/founderOutreach";

export const dynamic = "force-dynamic";

/** Reach out today. The layout has already checked that the viewer is the founder. */
export default async function FounderOutreachPage() {
  const result = await readOutreach();
  return <OutreachQueueView queue={result?.queue ?? null} version={result?.version ?? -1} outcomes={result?.outcomes ?? null} />;
}
