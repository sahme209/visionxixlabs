import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { CockpitPageHeader } from "@/components/cockpit/CockpitPageHeader";
import { OnCallPanel } from "@/components/cockpit/onCall/OnCallPanel";

export const dynamic = "force-dynamic";

/** V19 On-call: schedules, overrides, escalation and pages for deployment incidents. */
export default async function OnCallPage({ searchParams }: { searchParams: Promise<{ page?: string | string[]; tab?: string | string[] }> }) {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/on-call");
  const { page, tab } = await searchParams;
  return (
    <div>
      <CockpitPageHeader
        title="On-call"
        description="Who gets paged when a deployment incident opens, in what order, and who has it now. Every page names the change that caused it."
        howItWorks={<>
          <p>Schedules rotate your team in fixed shifts; overrides cover swaps and leave. An escalation policy pages step 1 right away, then each later step at its time until someone acknowledges.</p>
          <p>A page reaches people in the V19 desktop app (as a notification and under Needs you) and by email with a one-click acknowledge link. It closes when the incident is mitigated or resolved in Tickets.</p>
          <p>Already use PagerDuty, Opsgenie or Grafana IRM? Keep them: incidents they send still arrive under Integrations. V19 On-call works beside them or on its own, and costs nothing extra.</p>
        </>}
      />
      <OnCallPanel initialPageId={typeof page === "string" ? page : undefined} initialTab={typeof tab === "string" ? tab : undefined} />
    </div>
  );
}
