"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * "Resolve every conversation before merging" for V19 Code, per environment.
 * The server talks to /api/dashboard/forgejo-connection/conversation-rule.
 */

interface Row { environmentId: string; environment: string; on: boolean; branches: string[] }

export function ForgejoConversationRule() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => fetch("/api/dashboard/forgejo-connection/conversation-rule", { cache: "no-store" })
    .then((r) => r.json())
    .then((j: { ok?: boolean; data?: { environments: Row[] } } | null) => {
      if (j?.ok && j.data) { setRows(j.data.environments); setError(""); } else setError("V19 couldn't read this setting. Try again shortly.");
    }, () => setError("V19 couldn't read this setting. Try again shortly.")), []);

  useEffect(() => { void load(); }, [load]);

  async function toggle(row: Row) {
    setBusy(row.environmentId);
    try {
      const r = await fetch("/api/dashboard/forgejo-connection/conversation-rule", {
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
    <section aria-labelledby="forgejo-conversation-rule-title" className="mb-6 rounded-2xl border border-white/6 bg-white/1.5 p-4">
      <h2 id="forgejo-conversation-rule-title" className="text-[13px] font-semibold text-zinc-100">Resolve conversations before merging</h2>
      <p className="mt-1 max-w-xl text-[12px] leading-5 text-zinc-400">
        Your server has no setting for this, so V19 enforces it. With it on, a pull request into a branch that deploys to the environment
        passes <code className="text-zinc-300">v19/merge-check</code> and merges from V19 only when every review conversation on its diff is
        resolved, on the server&apos;s page or in V19. If V19 can&apos;t read every conversation, it doesn&apos;t pass.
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
