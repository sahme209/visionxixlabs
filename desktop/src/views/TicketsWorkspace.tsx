/**
 * Tickets with two sub-tabs: recorded tickets (incidents and change tickets) and production changes
 * (changes seen in cloud audit logs that no V19 deploy explains, plus governed non-code changes).
 * Both panels stay mounted so drafts, filters and typed review notes survive switching.
 */
import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import { PageTabs, PageTabPanel, pageTabId } from "../components/PageTabs";
import { ProductionChangesPanel } from "../components/ProductionChangesPanel";
import { TicketsDirectoryView } from "./TicketsDirectoryView";

type TicketsSection = "tickets" | "changes";
const PREFIX = "tickets-section";

export function TicketsWorkspace(props: ComponentProps<typeof TicketsDirectoryView>) {
  const active = props.active ?? true;
  const [section, setSection] = useState<TicketsSection>("tickets");
  const [toReview, setToReview] = useState<number>();
  const onReviewCount = useCallback((count: number | undefined) => setToReview(count), []);
  // The tab row moves into the newly shown panel, so keep keyboard focus on the chosen tab.
  const refocus = useRef(false);
  const choose = useCallback((next: TicketsSection) => {
    refocus.current = document.activeElement?.getAttribute("role") === "tab";
    setSection(next);
  }, []);
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    document.getElementById(pageTabId(PREFIX, section))?.focus();
  }, [section]);
  const tabs = <PageTabs idPrefix={PREFIX} label="Tickets sections" current={section} onChange={choose} className="studio-sub-tabs"
    tabs={[
      { id: "tickets", label: "Tickets", hint: "Recorded deployment incidents and change tickets" },
      { id: "changes", label: "Production changes", count: toReview || undefined,
        countLabel: toReview ? `${toReview} unexplained ${toReview === 1 ? "change" : "changes"} to review` : undefined,
        hint: "Changes made in production outside V19, and governed non-code changes" },
    ]} />;
  return <>
    <PageTabPanel tabsPrefix={PREFIX} id="tickets" current={section} className="flex min-h-0 flex-1 flex-col">
      <TicketsDirectoryView {...props} active={active && section === "tickets"} subTabs={section === "tickets" ? tabs : undefined} />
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
