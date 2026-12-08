/**
 * Tickets with four sub-tabs: recorded tickets (incidents and change tickets), On-call (who is paged
 * for deployment incidents; OnCallView), Recovery (how long each incident hurt, as one picture;
 * RecoveryView) and change requests
 * (planned releases: window, scope, validation and rollback). Change requests are the release
 * planner, which the app shows here because raising a planned change is a ticket; its approved,
 * scheduled changes are deployed from Deployments → Calendar. Production changes nobody approved
 * have their own Changes tab beside this one, as in the cockpit.
 */
import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import { PageTabs, PageTabPanel, pageTabId } from "../components/PageTabs";
import { TicketsDirectoryView } from "./TicketsDirectoryView";
import { OnCallView } from "./OnCallView";
import { RecoveryView } from "./RecoveryView";
import { peekNavigationIntent, subscribeNavigationIntent, takeNavigationIntent } from "../lib/navigationIntent";

export type TicketsSection = "tickets" | "on-call" | "recovery" | "change-requests";
const PREFIX = "tickets-section";

/** The Tickets sub-tab row, shared with the change-request screen so both show the same tabs. */
export function ticketsSectionTabs() {
  return [
    { id: "tickets" as const, label: "Tickets", hint: "Recorded deployment incidents and change tickets" },
    { id: "on-call" as const, label: "On-call", hint: "Who is on call, and pages for deployment incidents" },
    { id: "recovery" as const, label: "Recovery", hint: "How long each deployment incident hurt, and which one still does" },
    { id: "change-requests" as const, label: "Change requests", hint: "Plan a change with a window, scope, validation and rollback" },
  ];
}

export function TicketsWorkspace({ onOpenChangeRequests, requestedSection, ...props }: ComponentProps<typeof TicketsDirectoryView> & {
  /** Opens the change-request screen (the release planner). */
  onOpenChangeRequests?: () => void;
  /** A sub-tab to show, from the change-request screen's tab row. */
  requestedSection?: { section: Exclude<TicketsSection, "change-requests">; nonce: number };
}) {
  const active = props.active ?? true;
  const [section, setSection] = useState<Exclude<TicketsSection, "change-requests">>(requestedSection?.section ?? "tickets");
  useEffect(() => { if (requestedSection) setSection(requestedSection.section); }, [requestedSection]);
  // "You're being paged" (the bell, a notification or Home) opens On-call; "Assigned to me" brings the
  // ticket list back so it can take its own hint.
  useEffect(() => {
    const apply = () => {
      if (takeNavigationIntent("tickets", "on_call")) { setSection("on-call"); return; }
      const pending = peekNavigationIntent();
      if (pending?.view === "tickets" && pending.filter === "assigned_to_me") setSection("tickets");
    };
    apply();
    return subscribeNavigationIntent(apply);
  }, []);
  const showTickets = useCallback(() => setSection("tickets"), []);
  // Recovery → "Open this incident": show the ticket list with that incident selected.
  const [requestedIncident, setRequestedIncident] = useState<{ id: string; nonce: number }>();
  const openIncident = useCallback((id: string) => {
    setRequestedIncident(current => ({ id, nonce: (current?.nonce ?? 0) + 1 }));
    setSection("tickets");
  }, []);
  // The tab row moves into the newly shown panel, so keep keyboard focus on the chosen tab.
  const refocus = useRef(false);
  const choose = useCallback((next: TicketsSection) => {
    if (next === "change-requests") { onOpenChangeRequests?.(); return; }
    refocus.current = document.activeElement?.getAttribute("role") === "tab";
    setSection(next);
  }, [onOpenChangeRequests]);
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    document.getElementById(pageTabId(PREFIX, section))?.focus();
  }, [section]);
  const tabs = <PageTabs idPrefix={PREFIX} label="Tickets sections" current={section} onChange={choose} className="studio-sub-tabs"
    tabs={ticketsSectionTabs().filter(tab => tab.id !== "change-requests" || onOpenChangeRequests)} />;
  if (section === "on-call") return <PageTabPanel tabsPrefix={PREFIX} id="on-call" current={section} className="flex min-h-0 flex-1 flex-col">
    <OnCallView active={active} revision={props.revision} subTabs={tabs} />
  </PageTabPanel>;
  if (section === "recovery") return <PageTabPanel tabsPrefix={PREFIX} id="recovery" current={section} className="flex min-h-0 flex-1 flex-col">
    <RecoveryView active={active} revision={props.revision} subTabs={tabs} onShowTickets={showTickets} onOpenIncident={openIncident} />
  </PageTabPanel>;
  return <PageTabPanel tabsPrefix={PREFIX} id="tickets" current={section} className="flex min-h-0 flex-1 flex-col">
    <TicketsDirectoryView {...props} onShowTickets={showTickets} active={active} subTabs={tabs} requestedIncident={requestedIncident} />
  </PageTabPanel>;
}
