"use client";

import { useCallback, useEffect, useState } from "react";
import { commitRulesLine } from "@/lib/integrations/forgejo/commitRules";

/**
 * Review and commit rules for V19 Code pull requests, per environment:
 * approvals needed, a commit message rule and allowed author domains.
 * The server talks to /api/dashboard/forgejo-connection/commit-rules.
 */

type MessageRule = "ticket" | "conventional";
interface Settings { approvals: number; message: MessageRule | null; domains: string[] }
interface Row { environmentId: string; environment: string; settings: Settings; branches: string[] }

const fieldClass = "rounded-md border border-white/15 bg-zinc-950 px-3 py-1.5 text-[12px] text-zinc-100";
const ENDPOINT = "/api/dashboard/forgejo-connection/commit-rules";

const SAVE_ERROR: Record<string, string> = {
  domain_invalid: "One of the domains isn't a domain name, like example.com.",
  too_many_domains: "At most 5 domains.",
  approvals_invalid: "Pick between 1 and 6 approvals.",
};

export function ForgejoCommitRules() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ approvals: number; message: MessageRule | null; domains: string }>({ approvals: 1, message: null, domains: "" });
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => fetch(ENDPOINT, { cache: "no-store" })
    .then((r) => r.json())
    .then((j: { ok?: boolean; data?: { environments: Row[] } } | null) => {
      if (j?.ok && j.data) { setRows(j.data.environments); setError(""); } else setError("V19 couldn't read these rules. Try again shortly.");
    }, () => setError("V19 couldn't read these rules. Try again shortly.")), []);

  useEffect(() => { void load(); }, [load]);

  function edit(row: Row) {
    setEditing(row.environmentId);
    setDraft({ approvals: row.settings.approvals, message: row.settings.message, domains: row.settings.domains.join(", ") });
    setError("");
  }

  async function save(row: Row) {
    setBusy(true);
    try {
      const domains = draft.domains.split(/[\s,]+/).map((domain) => domain.trim()).filter(Boolean);
      const r = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ environmentId: row.environmentId, approvals: draft.approvals, message: draft.message, domains }),
      });
      const j = (await r.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!j?.ok) { setError(SAVE_ERROR[j?.error ?? ""] ?? "V19 couldn't save that. Try again shortly."); return; }
      setEditing(null);
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="forgejo-commit-rules-title" className="mb-6 rounded-2xl border border-white/6 bg-white/1.5 p-4">
      <h2 id="forgejo-commit-rules-title" className="text-[13px] font-semibold text-zinc-100">Review and commit rules</h2>
      <p className="mt-1 max-w-xl text-[12px] leading-5 text-zinc-400">
        How many people who didn&apos;t write a change must approve it, what every commit message must say, and which email
        domains may author commits. Your server can&apos;t check commit messages or authors, so V19 does, in{" "}
        <code className="text-zinc-300">v19/merge-check</code> and on every merge from V19. Merge commits made by updating a branch
        are left out. If V19 can&apos;t read every commit, the commit rules don&apos;t pass.
      </p>
      {error && <p role="alert" className="mt-3 text-[12px] text-rose-300">{error}</p>}
      {rows === null && !error && <p className="mt-3 text-[12px] text-zinc-400">Loading…</p>}
      {rows && rows.length === 0 && (
        <p className="cockpit-empty-line mt-3">No deploy rule covers a V19 Code repository yet. Add one in Governance → Deploy rules first.</p>
      )}
      {rows && rows.length > 0 && (
        <ul className="mt-3 space-y-3">
          {rows.map((row) => (
            <li key={row.environmentId} className="text-[12px]">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <span className="font-medium text-zinc-200">{row.environment}</span>{" "}
                  <span className={commitRulesLine(row.settings) === "Off" ? "text-zinc-400" : "text-emerald-300"}>{commitRulesLine(row.settings)}</span>
                  <span className="block text-zinc-400">{row.branches.join(" · ")}</span>
                </div>
                {editing !== row.environmentId && (
                  <button type="button" onClick={() => edit(row)} className="cockpit-btn cockpit-btn-sm">Change</button>
                )}
              </div>
              {editing === row.environmentId && (
                <form className="mt-2 grid gap-2 rounded-xl border border-white/6 p-3" onSubmit={(event) => { event.preventDefault(); void save(row); }}>
                  <label className="flex flex-wrap items-center gap-2 text-zinc-300">
                    Approvals needed
                    <select value={draft.approvals} onChange={(event) => setDraft({ ...draft, approvals: Number(event.target.value) })} className={`${fieldClass} w-20`}>
                      {[1, 2, 3, 4, 5, 6].map((count) => <option key={count} value={count}>{count}</option>)}
                    </select>
                  </label>
                  <label className="flex flex-wrap items-center gap-2 text-zinc-300">
                    Every commit message
                    <select value={draft.message ?? ""} onChange={(event) => setDraft({ ...draft, message: (event.target.value || null) as MessageRule | null })} className={fieldClass}>
                      <option value="">can say anything</option>
                      <option value="ticket">names a ticket (CHG/INC/REQ number or a key like ABC-123)</option>
                      <option value="conventional">follows Conventional Commits (&quot;fix: …&quot;)</option>
                    </select>
                  </label>
                  <label className="grid gap-1 text-zinc-300">
                    Commit authors and committers must use these email domains (up to 5, empty for anyone)
                    <input value={draft.domains} onChange={(event) => setDraft({ ...draft, domains: event.target.value })} placeholder="example.com, example.org" className={fieldClass} />
                  </label>
                  <div className="flex gap-2">
                    <button type="submit" disabled={busy} className="cockpit-btn cockpit-btn-sm cockpit-btn-primary disabled:opacity-50">Save</button>
                    <button type="button" disabled={busy} onClick={() => setEditing(null)} className="cockpit-btn cockpit-btn-sm">Cancel</button>
                  </div>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
