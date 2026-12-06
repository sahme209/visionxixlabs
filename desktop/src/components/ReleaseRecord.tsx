/**
 * "See the record" for one deployed commit: opens the Custody thread picture (who asked, who approved,
 * each gate, where it ran, the audit seal), drawn from the same evidence pack as the download next to it.
 * Read-only; opening it is recorded in the audit log like an export.
 */
import { useState } from "react";
import { desktopClient } from "../lib/desktopClient";
import { humanError } from "../lib/errorMessages";
import type { CustodyRecord } from "../../../lib/releaseops/custodyThread";
import { CustodyThread } from "./CustodyThread";
import { DesktopDialog } from "./DesktopDialog";
import { Notice } from "./Notice";

type State = { kind: "closed" } | { kind: "loading" } | { kind: "error"; text: string } | { kind: "ready"; record: CustodyRecord; signed: boolean };

export function ReleaseRecordButton({ repository, commit }: { repository: string; commit: string }) {
  const [state, setState] = useState<State>({ kind: "closed" });
  const load = async () => {
    setState({ kind: "loading" });
    try {
      const r = await desktopClient.releaseRecord(repository, commit);
      setState(r.ok ? { kind: "ready", record: r.data.record, signed: r.data.signed } : { kind: "error", text: humanError(r.error, "The record couldn't be read. Try again shortly.") });
    } catch {
      setState({ kind: "error", text: "The record couldn't be read. Try again shortly." });
    }
  };
  return <>
    <button type="button" className="text-[12px] font-medium text-zinc-300 hover:text-white" onClick={() => { void load(); }}>See the record</button>
    {state.kind !== "closed" && <DesktopDialog label="Release record" role="dialog" wide onClose={() => setState({ kind: "closed" })}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[15px] font-medium text-zinc-100">Release record</h2>
          <p className="mt-1 break-all font-mono text-[12px] text-zinc-400">{repository} · {commit.slice(0, 12)}</p>
        </div>
        <button type="button" className="btn-secondary btn-sm" onClick={() => setState({ kind: "closed" })}>Close</button>
      </div>
      <div className="mt-4">
        {state.kind === "loading" && <p role="status" className="text-[13px] text-zinc-400">Reading the record…</p>}
        {state.kind === "error" && <Notice tone="danger" onRetry={() => { void load(); }}>{state.text}</Notice>}
        {state.kind === "ready" && (state.record.deployments.length === 0 && state.record.approvals.length === 0
          ? <p className="text-[13px] text-zinc-300">V19 has no deployment or approval recorded for this commit in this workspace.</p>
          : <CustodyThread record={state.record} />)}
        {state.kind === "ready" && state.record.gaps.length > 0 && <details className="mt-3 text-[12px] text-zinc-400">
          <summary className="cursor-pointer text-zinc-300">What this record does not show ({state.record.gaps.length})</summary>
          <ul className="mt-2 space-y-1">{state.record.gaps.map(gap => <li key={gap}>{gap}</li>)}</ul>
        </details>}
      </div>
    </DesktopDialog>}
  </>;
}
