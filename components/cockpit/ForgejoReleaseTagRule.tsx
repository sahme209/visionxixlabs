"use client";

import { useCallback, useEffect, useState } from "react";
import { protectionLine, type ProtectionState } from "@/lib/integrations/forgejo/releaseTagRule";

/**
 * "Release tags only through V19" for V19 Code, per environment.
 * The server talks to /api/dashboard/forgejo-connection/release-tag-rule.
 */

interface Row { environmentId: string; environment: string; patterns: string[]; branches: string[] }
interface Repo { repository: string; patterns: Array<{ pattern: string; state: ProtectionState | null }> }

const SAVE_ERROR: Record<string, string> = {
  invalid_pattern: "Use letters, digits, . _ - / and the wildcards * and ?, up to 60 characters, not starting with / - or .",
  too_many_patterns: "Up to 5 patterns per environment.",
};

function tone(state: ProtectionState | null): string {
  if (!state) return "text-zinc-400";
  if (state.kind === "only_v19") return "text-emerald-300";
  if (state.kind === "missing") return "text-zinc-400";
  return "text-amber-200";
}

export function ForgejoReleaseTagRule() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [repos, setRepos] = useState<Repo[] | null | undefined>(undefined);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => fetch("/api/dashboard/forgejo-connection/release-tag-rule", { cache: "no-store" })
    .then((r) => r.json())
    .then((j: { ok?: boolean; data?: { environments: Row[]; repositories: Repo[] | null } } | null) => {
      if (j?.ok && j.data) {
        setRows(j.data.environments);
        setRepos(j.data.repositories);
        setDrafts(Object.fromEntries(j.data.environments.map((row) => [row.environmentId, row.patterns.join(", ")])));
        setError("");
      } else setError("V19 couldn't read this setting. Try again shortly.");
    }, () => setError("V19 couldn't read this setting. Try again shortly.")), []);

  useEffect(() => { void load(); }, [load]);

  async function save(row: Row) {
    setBusy(row.environmentId);
    setNote("");
    try {
      const patterns = (drafts[row.environmentId] ?? "").split(",").map((part) => part.trim()).filter(Boolean);
      const r = await fetch("/api/dashboard/forgejo-connection/release-tag-rule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ environmentId: row.environmentId, patterns }),
      });
      const j = await r.json().catch(() => null) as { ok?: boolean; error?: string; data?: { sync: { added: number; removed: number; failed: string[] } | null } } | null;
      if (!j?.ok) { setError(SAVE_ERROR[String(j?.error)] ?? "V19 couldn't save that. Try again shortly."); return; }
      setError("");
      const sync = j.data?.sync;
      if (sync && sync.failed.length > 0) setNote(`Saved. V19 couldn't update the server's tag protection for ${sync.failed.join(", ")} yet; it tries again every few minutes.`);
      else if (sync && (sync.added > 0 || sync.removed > 0)) setNote(`Saved. The server now has ${sync.added} new and ${sync.removed} fewer V19 tag protection rule${sync.added + sync.removed === 1 ? "" : "s"}.`);
      else setNote("Saved.");
      await load();
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="forgejo-release-tag-rule-title" className="mb-6 rounded-2xl border border-white/6 bg-white/1.5 p-4">
      <h2 id="forgejo-release-tag-rule-title" className="text-[13px] font-semibold text-zinc-100">Release tags only through V19</h2>
      <p className="mt-1 max-w-xl text-[12px] leading-5 text-zinc-400">
        Like GitHub&apos;s tag rules, for the tags you release and deploy from. Name tag patterns such as <code className="text-zinc-300">v*</code>{" "}
        for an environment, and for every V19 Code repository that deploys there V19 asks the server to let only V19&apos;s account create
        or delete those tags, for git pushes and site admins too. V19 itself only makes such a tag on a commit that is already on the
        default branch, and records who made it. Patterns use <code className="text-zinc-300">*</code> and <code className="text-zinc-300">?</code>,
        separated by commas, up to 5. V19 never changes a tag rule someone else made on the server; it tells you about it here.
      </p>
      {error && <p role="alert" className="mt-3 text-[12px] text-rose-300">{error}</p>}
      {note && <p role="status" className="mt-3 text-[12px] text-zinc-300">{note}</p>}
      {rows === null && !error && <p className="mt-3 text-[12px] text-zinc-400">Loading…</p>}
      {rows && rows.length === 0 && (
        <p className="cockpit-empty-line mt-3">No deploy rule covers a V19 Code repository yet. Add one in Governance → Deploy rules first.</p>
      )}
      {rows && rows.length > 0 && (
        <ul className="mt-3 space-y-3">
          {rows.map((row) => (
            <li key={row.environmentId} className="text-[12px]">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <label className="min-w-0 flex-1">
                  <span className="font-medium text-zinc-200">{row.environment}</span>{" "}
                  <span className={row.patterns.length > 0 ? "text-emerald-300" : "text-zinc-400"}>{row.patterns.length > 0 ? row.patterns.join(", ") : "Off"}</span>
                  <span className="block text-zinc-400">{row.branches.join(" · ")}</span>
                  <input
                    value={drafts[row.environmentId] ?? ""}
                    onChange={(event) => setDrafts((current) => ({ ...current, [row.environmentId]: event.target.value }))}
                    placeholder="v*, release-*"
                    aria-label={`Release tag patterns for ${row.environment}`}
                    className="mt-1 w-full max-w-sm rounded-lg border border-white/12 bg-black/30 px-2.5 py-1.5 text-[13px] text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-white/30"
                  />
                </label>
                <button type="button" disabled={busy === row.environmentId} onClick={() => void save(row)} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">
                  Save
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {repos === null && <p className="mt-3 text-[12px] text-zinc-400">V19 couldn&apos;t read the server&apos;s tag protection right now.</p>}
      {repos && repos.length > 0 && (
        <div className="mt-4">
          <h3 className="text-[12px] font-semibold text-zinc-200">On the server now</h3>
          <ul className="mt-1 space-y-1">
            {repos.flatMap((repo) => repo.patterns.map((entry) => (
              <li key={`${repo.repository}-${entry.pattern}`} className={`text-[12px] ${tone(entry.state)}`}>
                <span className="text-zinc-300">{repo.repository}</span>: {protectionLine(entry.pattern, entry.state)}
              </li>
            )))}
          </ul>
        </div>
      )}
    </section>
  );
}
