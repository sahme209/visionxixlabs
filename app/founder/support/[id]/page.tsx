import { notFound } from "next/navigation";
import { SupportTranscript } from "@/components/founder/SupportOverview";
import { readSupportConversation } from "@/lib/founder/founderSupport";

export const dynamic = "force-dynamic";

/** One V19 Support conversation, read-only. The layout has already checked that the viewer is the founder. */
export default async function FounderSupportConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await readSupportConversation(id);
  if (r.kind === "not_found") notFound();
  return <SupportTranscript conversation={r.kind === "found" ? r.conversation : null} workspaces={r.kind === "found" ? r.workspaces : []} />;
}
