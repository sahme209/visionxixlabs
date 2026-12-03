import { FunnelView } from "@/components/founder/FunnelView";
import { activationRemindersOn, readWorkspaceFacts } from "@/lib/founder/founderFunnel";
import { funnelReport, parseStage, workspaceTrends } from "@/lib/founder/funnelStages";
import { decodeChannel } from "@/lib/growth/firstTouch";

export const dynamic = "force-dynamic";

/** Funnel with the accounts behind every number. The layout has already checked that the viewer is the founder. */
export default async function FounderFunnelPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const now = new Date();
  const rawChannel = typeof sp.channel === "string" ? sp.channel : null;
  const filter = { stage: parseStage(sp.stage), channel: rawChannel === "none" ? ("none" as const) : decodeChannel(rawChannel) };
  const facts = await readWorkspaceFacts(now);
  return <FunnelView report={facts && funnelReport(facts, now, { remindersOn: activationRemindersOn(), filter })} trends={facts && workspaceTrends(facts, now)} filter={filter} />;
}
