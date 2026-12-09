"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * "Require branches to be up to date before merging" for V19 Code, per environment.
 * The server talks to /api/dashboard/forgejo-connection/up-to-date-rule.
 */

interface Row { environmentId: string; environment: string; on: boolean; branches: string[] }

export function ForgejoUpToDateRule() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => fetch("/api/dashboard/forgejo-connection/up-to-date-rule", { cache: "no-store" })
    .then((r) => r.json())
    .then((j: { ok?: boolean; data?: { environments: Row[] } } | null) => {
      if (j?.ok && j.data) { setRows(j.data.environments); setError(""); } else setError("V19 couldn't read this setting. Try again shortly.");
    }, () => setError("V19 couldn't read this setting. Try again shortly.")), []);

  useEffect(() => { void load(); }, [load]);

  async function toggle(row: Row) {
    setBusy(row.environmentId);
    try {
      const r = await fetch("/api/dashboard/forgejo-connection/up-to-date-rule", {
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
    <section aria-labelledby="forgejo-up-to-date-rule-title" className="mb-6 rounded-2xl border border-white/6 bg-white/1.5 p-4">
      <h2 id="forgejo-up-to-date-rule-title" className="text-[13px] font-semibold text-zinc-100">Require branches to be up to date</h2>
      <p className="mt-1 max-w-xl text-[12px] leading-5 text-zinc-400">
        With it on, a pull request into a branch that deploys to the environment passes <code className="text-zinc-300">v19/merge-check</code> and
        merges from V19 only when its branch already holds the target branch&apos;s latest commit, so the checks and approvals were given on
        exactly what lands. Update branch on the pull request page brings it up to date. The merge queue counts as up to date: it tests each
        pull request on top of the latest target. If V19 can&apos;t compare the branches, it doesn&apos;t pass.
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
                <span className={row.on ? "text-emerald-300" : "text-zinc-400"}>{row.on ? "On" : "Off"}</span>
                <span className="block text-zinc-400">{row.branches.join(" · ")}</span>
              </div>
              <button type="button" disabled={busy === row.environmentId} onClick={() => void toggle(row)} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">
                {row.on ? "Switch off" : "Switch on"}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
