"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * "Block credentials in pull requests" for V19 Code, per environment.
 * The server talks to /api/dashboard/forgejo-connection/secret-rule.
 */

interface Row { environmentId: string; environment: string; on: boolean; branches: string[] }

export function ForgejoSecretRule() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => fetch("/api/dashboard/forgejo-connection/secret-rule", { cache: "no-store" })
    .then((r) => r.json())
    .then((j: { ok?: boolean; data?: { environments: Row[] } } | null) => {
      if (j?.ok && j.data) { setRows(j.data.environments); setError(""); } else setError("V19 couldn't read this setting. Try again shortly.");
    }, () => setError("V19 couldn't read this setting. Try again shortly.")), []);

  useEffect(() => { void load(); }, [load]);

  async function toggle(row: Row) {
    setBusy(row.environmentId);
    try {
      const r = await fetch("/api/dashboard/forgejo-connection/secret-rule", {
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
    <section aria-labelledby="forgejo-secret-rule-title" className="mb-6 rounded-2xl border border-white/6 bg-white/1.5 p-4">
      <h2 id="forgejo-secret-rule-title" className="text-[13px] font-semibold text-zinc-100">Block credentials in pull requests</h2>
      <p className="mt-1 max-w-xl text-[12px] leading-5 text-zinc-400">
        Like GitHub&apos;s push protection, checked before merging. With it on, V19 reads every commit of a pull request into a branch
        that deploys to the environment, and <code className="text-zinc-300">v19/merge-check</code> fails while any of them adds a
        credential in a known format (AWS, GitHub, GitLab, Slack, Stripe, Google, OpenAI, Anthropic, npm, PyPI, SendGrid, Azure,
        Hugging Face keys and private keys). Removing it in a later commit isn&apos;t enough: rewrite the branch without it and revoke
        it. An owner or admin can allow one finding on one pull request with a reason. V19 never stores or shows the credential, and if
        it can&apos;t read every commit, it doesn&apos;t pass.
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
