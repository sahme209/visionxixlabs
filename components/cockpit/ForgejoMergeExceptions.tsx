"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * "Exceptions to merge rules" for V19 Code, per environment: whether people may ask
 * for an exception from the environment's shape rules on one pull request.
 * The server talks to /api/dashboard/forgejo-connection/merge-exceptions.
 */

interface Row { environmentId: string; environment: string; on: boolean; branches: string[] }

export function ForgejoMergeExceptions() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => fetch("/api/dashboard/forgejo-connection/merge-exceptions", { cache: "no-store" })
    .then((r) => r.json())
    .then((j: { ok?: boolean; data?: { environments: Row[] } } | null) => {
      if (j?.ok && j.data) { setRows(j.data.environments); setError(""); } else setError("V19 couldn't read this setting. Try again shortly.");
    }, () => setError("V19 couldn't read this setting. Try again shortly.")), []);

  useEffect(() => { void load(); }, [load]);

  async function toggle(row: Row) {
    setBusy(row.environmentId);
    try {
      const r = await fetch("/api/dashboard/forgejo-connection/merge-exceptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ environmentId: row.environmentId, on: !row.on }),
      });
      const j = await r.json().catch(() => null);
      if (!j?.ok) setError("V19 couldn't save that. Try again shortly.");
      await load();
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="forgejo-merge-exceptions-title" className="mb-6 rounded-2xl border border-white/6 bg-white/1.5 p-4">
      <h2 id="forgejo-merge-exceptions-title" className="text-[13px] font-semibold text-zinc-100">Exceptions to merge rules</h2>
      <p className="mt-1 max-w-xl text-[12px] leading-5 text-zinc-400">
        GitHub lets a bypass list merge past rules. V19 asks for a reason and a second person instead. With exceptions allowed, anyone
        who may merge can ask, on a pull request, to merge without named rules: conversations, commit messages and authors, deploy before
        merging, file rules, dependency review or up to date. Someone else who may approve deploys to the environment, and who wrote none of
        the change, approves it in the approvals queue. It covers that commit only, for 24 hours, and lands in the change record. Review,
        approval counts, tests, change tickets, code owners and credentials can never be excepted. Stopping exceptions voids open ones.
      </p>
      {error && <p role="alert" className="mt-3 text-[12px] text-rose-300">{error}</p>}
      {rows === null && !error && <p className="mt-3 text-[12px] text-zinc-400">Loading…</p>}
      {rows && rows.length === 0 && (
        <p className="cockpit-empty-line mt-3">No deploy rule covers a V19 Code repository yet. Add one in Governance → Deploy rules first.</p>
      )}
      {rows && rows.length > 0 && (
        <ul className="mt-3 space-y-2">
          {rows.map((row) => (
            <li key={row.environmentId} className="flex flex-wrap items-start justify-between gap-3 text-[12px]">
              <div>
                <span className="font-medium text-zinc-200">{row.environment}</span>{" "}
                <span className={row.on ? "text-emerald-300" : "text-zinc-400"}>{row.on ? "Allowed" : "Not allowed"}</span>
                <span className="block text-zinc-400">{row.branches.join(" · ")}</span>
              </div>
              <button type="button" disabled={busy === row.environmentId} onClick={() => void toggle(row)} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">
                {row.on ? "Stop exceptions" : "Allow exceptions"}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
