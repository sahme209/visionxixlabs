import { BusinessOverview } from "@/components/founder/BusinessOverview";
import { NextMovesPanel } from "@/components/founder/NextMoves";
import { readBusinessOverview } from "@/lib/founder/founderBusiness";
import { readAutopilotState } from "@/lib/founder/founderAutopilot";
import { readChannelQuality } from "@/lib/founder/founderChannels";
import { activationRemindersOn, readWorkspaceFacts } from "@/lib/founder/founderFunnel";
import { funnelReport, workspaceTrends } from "@/lib/founder/funnelStages";
import { nextMoves } from "@/lib/founder/nextMoves";
import { readMonthlyMoney } from "@/lib/founder/founderMoney";
import { readProductUsage } from "@/lib/founder/founderUsage";
import { readAiEconomics } from "@/lib/founder/founderAi";
import { readFeedback } from "@/lib/founder/founderFeedback";
import { readFeatureAdoption } from "@/lib/founder/founderFeatureAdoption";
import { feedbackReview } from "@/lib/founder/feedbackReview";
import { DEPENDENCIES, dependencyBoard } from "@/lib/founder/dependencies";
import { readSupportOverview } from "@/lib/founder/founderSupport";
import { readOutreach } from "@/lib/founder/founderOutreach";
import { waitingOnYou } from "@/lib/founder/waitingOnYou";
import { WaitingOnYou } from "@/components/founder/WaitingOnYou";

export const dynamic = "force-dynamic";

/** Founder back office landing page. The layout has already checked that the viewer is the founder. */
export default async function FounderHome() {
  const now = new Date();
  const [data, autopilot, facts, channels, money, usage, ai, feedback, support, outreach, adoption] = await Promise.all([readBusinessOverview(now), readAutopilotState().catch(() => null), readWorkspaceFacts(now), readChannelQuality(now), readMonthlyMoney(now), readProductUsage(now), readAiEconomics(now), readFeedback(now), readSupportOverview(now), readOutreach(now).catch(() => null), readFeatureAdoption(now).catch(() => null)]);
  const remindersOn = activationRemindersOn();
  const trends = facts && workspaceTrends(facts, now);
  const moves = facts === null ? null : nextMoves({
    funnel: funnelReport(facts, now, { remindersOn, limit: 0 }), channels, trends, remindersOn,
    revenue: data.revenue, aiMarginPct: data.ai?.marginPct ?? null,
    atRisk: data.customers?.atRisk ?? [], topUnanswered: data.support?.topUnanswered ?? [], negativeByPage: data.product?.negativeByPage ?? [],
    openIncidents: data.enterprise?.openStatusIncidents ?? 0,
    movement: money?.movement ?? null,
    usage: usage?.usage ?? null,
    ai: ai?.ai ?? null,
    feedback: feedback ? feedbackReview(feedback.rows, now, "all", 0) : null,
    dependencies: dependencyBoard(DEPENDENCIES, now),
    usageFalling: outreach?.usageFalling ?? null,
    usageRising: outreach?.usageRising ?? null,
    usageRisingFeature: outreach?.usageRisingFeature ?? null,
    featureStopped: outreach?.featureStopped ?? null,
    adoption: adoption?.adoption ?? null,
  });
  return <BusinessOverview data={data} autopilot={autopilot} lead={<><WaitingOnYou tiles={waitingOnYou(support, outreach?.queue ?? null, now)} /><NextMovesPanel moves={moves} trends={trends} /></>} />;
}
