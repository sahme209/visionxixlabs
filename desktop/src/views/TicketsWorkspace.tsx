/**
 * Tickets with three sub-tabs: recorded tickets (incidents and change tickets), production changes
 * (changes seen in cloud audit logs that no V19 deploy explains, plus governed non-code changes) and
 * change requests (planned releases: window, scope, validation and rollback). Change requests are
 * the release planner, which the app shows here because raising a planned change is a ticket; its
 * approved, scheduled changes are deployed from Deployments → Scheduled.
 * The first two panels stay mounted so drafts, filters and typed review notes survive switching.
 */
import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import { PageTabs, PageTabPanel, pageTabId } from "../components/PageTabs";
import { ProductionChangesPanel } from "../components/ProductionChangesPanel";
import { TicketsDirectoryView } from "./TicketsDirectoryView";
import { subscribeNavigationIntent, takeNavigationIntent } from "../lib/navigationIntent";

export type TicketsSection = "tickets" | "changes" | "change-requests";
const PREFIX = "tickets-section";

/** The Tickets sub-tab row, shared with the change-request screen so both show the same three tabs. */
export function ticketsSectionTabs(toReview?: number) {
  return [
    { id: "tickets" as const, label: "Tickets", hint: "Recorded deployment incidents and change tickets" },
    { id: "changes" as const, label: "Production changes", count: toReview || undefined,
      countLabel: toReview ? `${toReview} unexplained ${toReview === 1 ? "change" : "changes"} to review` : undefined,
      hint: "Changes made in production outside V19, and governed non-code changes" },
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
  // ⌘K "Tickets: Production changes" opens that sub-tab; "Assigned to me" brings back the Tickets list.
  useEffect(() => {
    const apply = () => { if (takeNavigationIntent("tickets", "production_changes")) setSection("changes"); };
    apply();
    return subscribeNavigationIntent(apply);
  }, []);
  const showTickets = useCallback(() => setSection("tickets"), []);
  const [toReview, setToReview] = useState<number>();
  const onReviewCount = useCallback((count: number | undefined) => setToReview(count), []);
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
    tabs={ticketsSectionTabs(toReview).filter(tab => tab.id !== "change-requests" || onOpenChangeRequests)} />;
  return <>
    <PageTabPanel tabsPrefix={PREFIX} id="tickets" current={section} className="flex min-h-0 flex-1 flex-col">
      <TicketsDirectoryView {...props} onShowTickets={showTickets} active={active && section === "tickets"} subTabs={section === "tickets" ? tabs : undefined} />
    </PageTabPanel>
    <PageTabPanel tabsPrefix={PREFIX} id="changes" current={section}>
      <ProductionChangesPanel active={active && section === "changes"} revision={props.revision} onReviewCount={onReviewCount}
        header={section === "changes" ? <>
          <header className="studio-tickets-heading"><div><h1>Production changes</h1><p>Review changes made in production outside V19.</p></div></header>
          {tabs}
        </> : undefined} />
    </PageTabPanel>
  </>;
}
