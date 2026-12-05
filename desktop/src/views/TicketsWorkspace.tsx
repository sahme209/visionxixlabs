/**
 * Tickets with two sub-tabs: recorded tickets (incidents and change tickets) and change requests
 * (planned releases: window, scope, validation and rollback). Change requests are the release
 * planner, which the app shows here because raising a planned change is a ticket; its approved,
 * scheduled changes are deployed from Deployments → Scheduled. Production changes nobody approved
 * have their own Changes tab beside this one, as in the cockpit.
 */
import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import { PageTabs, PageTabPanel, pageTabId } from "../components/PageTabs";
import { TicketsDirectoryView } from "./TicketsDirectoryView";

export type TicketsSection = "tickets" | "change-requests";
const PREFIX = "tickets-section";

/** The Tickets sub-tab row, shared with the change-request screen so both show the same tabs. */
export function ticketsSectionTabs() {
  return [
    { id: "tickets" as const, label: "Tickets", hint: "Recorded deployment incidents and change tickets" },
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
  const showTickets = useCallback(() => setSection("tickets"), []);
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
  return <PageTabPanel tabsPrefix={PREFIX} id="tickets" current={section} className="flex min-h-0 flex-1 flex-col">
    <TicketsDirectoryView {...props} onShowTickets={showTickets} active={active} subTabs={tabs} />
  </PageTabPanel>;
}
