/**
 * The Changes tab, beside Tickets as in the cockpit: every change that can take production down, not
 * only code. Changes seen in cloud audit logs that no V19 deploy or governed change explains come first
 * ("changes nobody approved"), then everything seen, governed non-code changes and watched accounts.
 * A Needs you count or an alert opens "To review" through the navigation intent.
 */
import { useEffect, useState } from "react";
import { ProductionChangesPanel, type ProductionChangesSection } from "../components/ProductionChangesPanel";
import { subscribeNavigationIntent, takeNavigationIntent } from "../lib/navigationIntent";

export function ChangesView({ active, revision }: { active: boolean; revision?: unknown }) {
  const [request, setRequest] = useState<{ section: ProductionChangesSection; nonce: number }>();
  useEffect(() => {
    const apply = () => { if (takeNavigationIntent("changes", "review")) setRequest({ section: "review", nonce: Date.now() }); };
    apply();
    return subscribeNavigationIntent(apply);
  }, []);
  return <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
    <ProductionChangesPanel active={active} revision={revision} sectionRequest={request}
      header={<header className="studio-tickets-heading"><div><h1>Changes</h1>
        <p>Production changes nobody approved, and config, flag, firewall and database changes that go through the same approvals as a deploy.</p></div></header>} />
  </div>;
}
