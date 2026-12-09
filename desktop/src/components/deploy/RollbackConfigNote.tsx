import { useEffect, useState } from "react";
import { desktopClient } from "../../lib/desktopClient";
import { describeServed, type RollbackConfigItem, type RollbackConfigReportJson } from "../../../../lib/rollbackConfig/rollbackConfigKernel";

/**
 * Shown while a rollback waits for its confirm: the V19 secrets and flags that the rollback leaves as they are
 * now (lib/rollbackConfig). Items V19 can put back have a tick box; ticked ones are filed as ordinary governed
 * requests after the rollback starts, so approvals, freezes and change windows still apply.
 */
export interface RollbackConfigChoice { items: string[] }

const STATE_TEXT: Record<RollbackConfigItem["state"], string> = { changed: "Changed since", deleted: "Deleted since", not_known: "Not known" };

function itemTitle(i: RollbackConfigItem): string {
  if (i.kind === "secret") return i.state === "changed" ? `Secret ${i.name}: version ${i.thenVersion} then, ${i.nowVersion} now` : `Secret ${i.name}`;
  return i.then ? `Flag ${i.key}: ${describeServed(i.then)} then, ${describeServed(i.now)} now` : `Flag ${i.key}`;
}

export function RollbackConfigNote({ executionId, onChoice }: { executionId: string; onChoice: (c: RollbackConfigChoice) => void }) {
  const [report, setReport] = useState<RollbackConfigReportJson | null>(null);
  const [can, setCan] = useState({ secrets: false, flags: false });
  const [error, setError] = useState<string>();
  const [picked, setPicked] = useState<Set<string>>(new Set());

  useEffect(() => {
    let live = true;
    void desktopClient.rollbackConfig(executionId).then((r) => {
      if (!live) return;
      if (!r.ok) { setError("Couldn't read which secrets and flags changed since then, so it's not known whether the rollback leaves any as they are now."); return; }
      setReport(r.data.report);
      setCan({ secrets: r.data.canRestoreSecrets, flags: r.data.canRestoreFlags });
      const preset = new Set(r.data.report.items.filter((i) => i.restorable && (i.kind === "secret" ? r.data.canRestoreSecrets : r.data.canRestoreFlags)).map((i) => i.id));
      setPicked(preset);
      onChoice({ items: [...preset] });
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [executionId]);

  const toggle = (id: string) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id); else next.add(id);
    setPicked(next);
    onChoice({ items: [...next] });
  };

  if (error) return <p className="max-w-72 text-left text-[12px] text-zinc-400">{error}</p>;
  if (!report) return <p className="text-[12px] text-zinc-500">Checking secrets and flags…</p>;

  return (
    <div className="max-w-80 space-y-1.5 text-left text-[12px]" aria-label="What the rollback won't undo">
      <p className={report.verdict === "config_changed" ? "text-zinc-100" : "text-zinc-400"}>{report.headline}</p>
      <p className="text-zinc-500">
        {report.variables === "restored" ? "Plain configuration goes back with it." : "Plain configuration stays as it is now."}
      </p>
      {report.items.length > 0 && (
        <ul className="space-y-1">
          {report.items.map((i) => {
            const allowed = i.restorable && (i.kind === "secret" ? can.secrets : can.flags);
            return (
              <li key={i.id} className="flex gap-2">
                {allowed ? (
                  <input id={`rbc-${i.id}`} type="checkbox" className="mt-0.5" checked={picked.has(i.id)} onChange={() => toggle(i.id)} />
                ) : <span className="w-[13px]" aria-hidden />}
                <label htmlFor={allowed ? `rbc-${i.id}` : undefined} className="min-w-0">
                  <span className="block text-zinc-200">{itemTitle(i)} <span className="text-zinc-500">· {STATE_TEXT[i.state]}</span></span>
                  <span className="block text-zinc-500">{i.why}{i.restorable && !allowed ? (i.kind === "secret" ? " An owner or admin can restore it." : " An owner, admin or operator can change it back.") : ""}</span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {picked.size > 0 && <p className="text-zinc-500">Ticked ones are asked for as governed changes after the rollback starts; approvals still apply.</p>}
    </div>
  );
}

/** One line summing up the restore requests V19 filed. */
export function restoreSummary(outcomes: ReadonlyArray<{ ok: boolean; status: string; error?: string }>): string {
  const ok = outcomes.filter((o) => o.ok);
  const waiting = ok.filter((o) => o.status === "awaiting_approval").length;
  const refused = outcomes.length - ok.length;
  const parts = [`Asked to restore ${ok.length} of ${outcomes.length}`];
  if (waiting) parts.push(`${waiting} waiting for approval`);
  if (refused) parts.push(`${refused} refused (${outcomes.filter((o) => !o.ok).map((o) => o.error ?? "refused").join(", ")})`);
  return `${parts.join("; ")}.`;
}
