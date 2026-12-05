import { AiEconomicsView } from "@/components/founder/AiEconomics";
import { readAiEconomics } from "@/lib/founder/founderAi";

export const dynamic = "force-dynamic";

/** AI margins across every workspace. The layout has already checked that the viewer is the founder. */
export default async function FounderAiPage() {
  return <AiEconomicsView data={await readAiEconomics(new Date())} />;
}
