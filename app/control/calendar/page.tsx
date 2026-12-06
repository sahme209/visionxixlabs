import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { CockpitPageHeader } from "@/components/cockpit/CockpitPageHeader";
import { ChangeCalendar } from "@/components/cockpit/changeTickets/ChangeCalendar";

export const dynamic = "force-dynamic";

/** The change calendar: change windows, freezes, booked changes and deploys, one lane per environment. */
export default async function ChangeCalendarPage() {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.organizationId) redirect("/auth/signin?callbackUrl=/control/calendar");
  return (
    <div>
      <CockpitPageHeader
        title="Change calendar"
        description="When each environment can change, what is booked, and what actually shipped. Click a free spot in a lane to book a change there."
        howItWorks={<>
          <p>The calendar is drawn from the same rules the deploy gates enforce: an environment&apos;s change windows and freezes (set under Governance), V19 change tickets, and Jira or ServiceNow tickets that carry an implementation window. A slot it shows as free is one where a deploy would be allowed.</p>
          <p>Conflicts are flagged before anyone deploys: a change booked over a freeze, partly outside the change windows, or at the same time as another change on the same environment.</p>
          <p>Ticks are deploys V19 saw: green finished, red failed, blue still running. A subscription link puts booked changes and freezes in Google Calendar, Outlook or Apple Calendar.</p>
        </>}
      />
      <ChangeCalendar />
    </div>
  );
}
