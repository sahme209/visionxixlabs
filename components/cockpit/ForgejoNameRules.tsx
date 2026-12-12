"use client";

import { useCallback, useEffect, useState } from "react";
import { nameRulesLine } from "@/lib/integrations/forgejo/nameRules";

/**
 * Pull request title and branch name rules for V19 Code pull requests, per
 * environment. The server talks to /api/dashboard/forgejo-connection/name-rules.
 */

type TitleRule = "ticket" | "conventional";
interface Settings { title: TitleRule | null; branches: string[] }
interface Row { environmentId: string; environment: string; settings: Settings; branches: string[] }

const fieldClass = "rounded-md border border-white/15 bg-zinc-950 px-3 py-1.5 text-[12px] text-zinc-100";
const ENDPOINT = "/api/dashboard/forgejo-connection/name-rules";

const SAVE_ERROR: Record<string, string> = {
  branch_pattern_invalid: "One of the patterns isn't one V19 accepts: letters, digits, . _ - / and the wildcards * ** ?, up to 80 characters, and not only wildcards.",
  too_many_branch_patterns: "At most 5 patterns.",
  title_rule_invalid: "Pick one of the title rules.",
};

export function ForgejoNameRules() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ title: TitleRule | null; branches: string }>({ title: null, branches: "" });
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => fetch(ENDPOINT, { cache: "no-store" })
    .then((r) => r.json())
    .then((j: { ok?: boolean; data?: { environments: Row[] } } | null) => {
      if (j?.ok && j.data) { setRows(j.data.environments); setError(""); } else setError("V19 couldn't read these rules. Try again shortly.");
    }, () => setError("V19 couldn't read these rules. Try again shortly.")), []);

  useEffect(() => { void load(); }, [load]);

  function edit(row: Row) {
    setEditing(row.environmentId);
    setDraft({ title: row.settings.title, branches: row.settings.branches.join(", ") });
    setError("");
  }

  async function save(row: Row) {
    setBusy(true);
    try {
      const branches = draft.branches.split(/[\s,]+/).map((pattern) => pattern.trim()).filter(Boolean);
      const r = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ environmentId: row.environmentId, title: draft.title, branches }),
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
    <section aria-labelledby="forgejo-name-rules-title" className="mb-6 rounded-2xl border border-white/6 bg-white/1.5 p-4">
      <h2 id="forgejo-name-rules-title" className="text-[13px] font-semibold text-zinc-100">Pull request title and branch name</h2>
      <p className="mt-1 max-w-xl text-[12px] leading-5 text-zinc-400">
        What a pull request&apos;s title must say, and what its branch may be called. A squash merge from V19 uses the title as
        the commit message, so this keeps the target branch&apos;s history readable. Your server can&apos;t check either, so V19
        does, in <code className="text-zinc-300">v19/merge-check</code> and on every merge from V19. A branch can&apos;t be renamed
        on an open pull request, so V19 also warns before one is opened.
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
                  <span className={nameRulesLine(row.settings) === "Off" ? "text-zinc-400" : "text-emerald-300"}>{nameRulesLine(row.settings)}</span>
                  <span className="block text-zinc-400">{row.branches.join(" · ")}</span>
                </div>
                {editing !== row.environmentId && (
                  <button type="button" onClick={() => edit(row)} className="cockpit-btn cockpit-btn-sm">Change</button>
                )}
              </div>
              {editing === row.environmentId && (
                <form className="mt-2 grid gap-2 rounded-xl border border-white/6 p-3" onSubmit={(event) => { event.preventDefault(); void save(row); }}>
                  <label className="flex flex-wrap items-center gap-2 text-zinc-300">
                    The title
                    <select value={draft.title ?? ""} onChange={(event) => setDraft({ ...draft, title: (event.target.value || null) as TitleRule | null })} className={fieldClass}>
                      <option value="">can say anything</option>
                      <option value="ticket">names a ticket (CHG/INC/REQ number or a key like ABC-123)</option>
                      <option value="conventional">follows Conventional Commits (&quot;fix: …&quot;)</option>
                    </select>
                  </label>
                  <label className="grid gap-1 text-zinc-300">
                    The branch name matches one of these patterns (up to 5, empty for any name; * within a part, ** across slashes)
                    <input value={draft.branches} onChange={(event) => setDraft({ ...draft, branches: event.target.value })} placeholder="feature/*, fix/*, release/**" className={fieldClass} />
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
