/**
 * Tickets → Recovery: how fast deployment incidents were recovered and which one still hurts, as one
 * picture (components/Recovery.tsx). Loads on its own; a failed read says so with Try again.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { desktopClient } from "../lib/desktopClient";
import type { RecoveryData } from "../../../lib/releaseops/recovery";
import { Recovery } from "../components/Recovery";
import { Notice } from "../components/Notice";
import "./TicketsDirectoryView.css";

export function RecoveryView({ active, revision, subTabs, onShowTickets, onOpenIncident }: {
  active: boolean; revision?: unknown; subTabs?: ReactNode; onShowTickets?: () => void;
  /** Opens one incident in the ticket list. */
  onOpenIncident?: (id: string) => void;
}) {
  const [data, setData] = useState<RecoveryData | null>();
  const load = useCallback(async () => {
    setData(undefined);
    const result = await desktopClient.recovery().catch(() => null);
    setData(result?.ok ? result.data : null);
  }, []);
  useEffect(() => { if (active) void load(); }, [active, revision, load]);
  return <section aria-label="Recovery" className="studio-tickets">
    <header className="studio-tickets-heading">
      <div><h1>Recovery</h1><p>How long each deployment incident hurt, and how long until it was closed.</p></div>
      {onShowTickets && <div className="studio-ticket-header-actions"><button type="button" className="btn-secondary btn-quiet" onClick={onShowTickets}>Open the ticket list</button></div>}
    </header>
    {subTabs}
    {data === undefined && <p className="mt-4 text-xs text-zinc-400">Loading incidents…</p>}
    {data === null && <Notice tone="danger" onRetry={() => void load()}>Couldn't read deployment incidents.</Notice>}
    {data && <div className="mt-2 overflow-y-auto pb-6">
      <Recovery data={data} onOpenIncident={onOpenIncident} onShowAll={onShowTickets} />
      {data.incidents.length === 0 && <p className="text-xs text-zinc-400">Incidents appear here when someone reports one from Tickets.</p>}
    </div>}
  </section>;
}
