"use client";
import { useState } from "react";
import { AREA_LABEL, OWNER_CHECKLIST, type ChecklistArea, type ChecklistState } from "@/lib/founder/ownerChecklist";

const AREAS = Object.keys(AREA_LABEL) as ChecklistArea[];

/** The owner's own to-do list. Ticking an item saves it at once and keeps a dated history. */
export function OwnerChecklist({ initial, initialVersion }: { initial: ChecklistState; initialVersion: number }) {
  const [state, setState] = useState(initial);
  const [version, setVersion] = useState(initialVersion);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function toggle(key: string, done: boolean) {
    setBusy(key); setError(null);
    try {
      const res = await fetch("/api/founder/checklist", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, done, expectedVersion: version }) });
      const body = await res.json().catch(() => null);
      if (res.ok && body?.ok) { setState(body.data.state); setVersion(body.data.version); return; }
      setError(res.status === 409 ? "The list changed in another tab. Reload the page to see the latest." : "That could not be saved. Nothing changed; try again.");
    } catch {
      setError("That could not be saved. Nothing changed; try again.");
    } finally {
      setBusy(null);
    }
  }

  const nowItems = OWNER_CHECKLIST.filter((i) => i.timing === "now");
  const done = nowItems.filter((i) => state.done[i.key]).length;
  return (
    <div>
      <div className="mt-3 flex items-center gap-3">
        <div className="h-1.5 flex-1 rounded-full bg-white/5" role="img" aria-label={`${done} of ${nowItems.length} current items done`}><div className="h-1.5 rounded-full bg-emerald-400/80" style={{ width: `${nowItems.length ? (done / nowItems.length) * 100 : 0}%` }} /></div>
        <span className="text-xs tabular-nums text-zinc-400">{done} of {nowItems.length} done</span>
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-rose-300">{error}</p>}
      <div className="mt-3 grid gap-4 lg:grid-cols-2">
        {AREAS.map((area) => {
          const items = OWNER_CHECKLIST.filter((i) => i.area === area);
          if (!items.length) return null;
          return (
            <fieldset key={area} className="min-w-0">
              <legend className="text-xs font-medium text-zinc-300">{AREA_LABEL[area]}</legend>
              <ul className="mt-1.5 space-y-1.5">
                {items.map((i) => {
                  const d = state.done[i.key];
                  const id = `owner-item-${i.key}`;
                  return (
                    <li key={i.key} className={`rounded-lg border px-3 py-2 text-xs ${d ? "border-emerald-400/20 bg-emerald-400/[0.04]" : "border-white/8 bg-black/20"}`}>
                      <div className="flex items-start gap-2.5">
                        <input id={id} type="checkbox" checked={Boolean(d)} disabled={busy !== null} onChange={(e) => toggle(i.key, e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-400" />
                        <div className="min-w-0">
                          <label htmlFor={id} className={`font-medium ${d ? "text-zinc-400 line-through decoration-zinc-600" : "text-zinc-100"}`}>{i.title}</label>
                          {i.timing === "later" && !d && <span className="ml-2 rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-zinc-400">Later · {i.when}</span>}
                          {d ? <p className="mt-0.5 text-zinc-500">Done {new Date(d.at).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })}</p> : <>
                            <p className="mt-0.5 text-zinc-400">{i.why}</p>
                            <p className="mt-0.5 text-zinc-500"><span className="text-zinc-400">How:</span> {i.how}</p>
                          </>}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          );
        })}
      </div>
    </div>
  );
}
