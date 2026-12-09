import { useEffect, useState } from "react";
import { desktopClient } from "../lib/desktopClient";
import { openCockpitPage } from "../lib/cockpitLinks";
import type { InV19Strip } from "../../../lib/services/inV19";

/**
 * "In V19" for one repository in the Repositories inspector: which V19 services it already uses and the free
 * first step for each one it doesn't. Opens the cockpit page for each; changes nothing here.
 */
export function InV19Panel({ repositoryId }: { repositoryId: string }) {
  const [strip, setStrip] = useState<InV19Strip | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setStrip(undefined);
    Promise.resolve().then(() => desktopClient.getInV19(repositoryId)).then((r) => { if (live) setStrip(r.ok ? r.data.strip : null); }).catch(() => { if (live) setStrip(null); });
    return () => { live = false; };
  }, [repositoryId]);
  return <section className="studio-repository-inspector-workflow" aria-label="In V19">
    <h3>In V19</h3>
    {strip === undefined ? <p role="status" className="text-xs text-(--muted)">Reading…</p>
      : strip === null ? <p role="status" className="text-xs text-(--muted)">What this repository uses in V19 could not be read.</p>
      : <>
        <p className="studio-repository-workflow-time">{strip.summary}</p>
        <ul className="mt-2 space-y-1.5 text-sm">{strip.items.map((i) => <li key={i.service} className="flex items-center gap-2">
          <span className="w-28 shrink-0 text-(--muted)">{i.label}</span>
          <span className={i.state === "unknown" ? "text-(--muted)" : ""}>{i.line}</span>
          {i.href && (i.action || i.state === "on") && <button type="button" className="ml-auto shrink-0 text-xs underline underline-offset-2" onClick={() => { void openCockpitPage(i.href); }}>{i.action ?? "Open"}</button>}
        </li>)}</ul>
      </>}
  </section>;
}
