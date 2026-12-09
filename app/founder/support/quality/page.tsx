import { DraftQualityView } from "@/components/founder/DraftQuality";
import { readDraftQuality } from "@/lib/founder/founderDraftQuality";

export const dynamic = "force-dynamic";

/** How V19 AI's hand-off drafts fared once reviewed. The layout has already checked that the viewer is the founder. */
export default async function FounderDraftQualityPage() {
  return <DraftQualityView data={await readDraftQuality(new Date())} />;
}
