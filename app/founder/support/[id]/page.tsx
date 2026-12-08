import { notFound } from "next/navigation";
import { SupportTranscript } from "@/components/founder/SupportOverview";
import { readFounderDoc } from "@/lib/founder/founderDocs";
import { readSupportConversation } from "@/lib/founder/founderSupport";

export const dynamic = "force-dynamic";

/** One V19 Support conversation; reply and mark answered when it waits on you. The layout has already checked that the viewer is the founder. */
export default async function FounderSupportConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [r, followUps] = await Promise.all([readSupportConversation(id), readFounderDoc("lead-followups").catch(() => null)]);
  if (r.kind === "not_found") notFound();
  return <SupportTranscript conversation={r.kind === "found" ? r.conversation : null} workspaces={r.kind === "found" ? r.workspaces : []} followUpsVersion={followUps?.version ?? null} now={new Date().toISOString()} />;
}
