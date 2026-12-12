"use client";

import { useCallback, useEffect, useState } from "react";
import { fileRulesLine, MAX_EXTENSIONS, MAX_FILE_KB, MAX_PATH_PATTERNS, type FileRuleSettings } from "@/lib/integrations/forgejo/fileRules";

/**
 * File rules for V19 Code pull requests, per environment: protected paths,
 * blocked file types and a file size limit. Talks to
 * /api/dashboard/forgejo-connection/file-rules.
 */

interface Row { environmentId: string; environment: string; settings: FileRuleSettings; branches: string[] }

const ENDPOINT = "/api/dashboard/forgejo-connection/file-rules";

const SAVE_ERROR: Record<string, string> = {
  path_invalid: "A path can use letters, digits, . - _ / and the wildcards * ** ?, up to 80 characters. It can't match every file.",
  too_many_paths: `Add at most ${MAX_PATH_PATTERNS} paths.`,
  extension_invalid: "Write file types like exe, zip or tar.gz.",
  too_many_extensions: `Add at most ${MAX_EXTENSIONS} file types.`,
  size_invalid: `The size limit is a whole number of KB from 1 to ${MAX_FILE_KB}.`,
};

function words(text: string): string[] {
  return text.split(/[\s,]+/).map((word) => word.trim()).filter(Boolean);
}

export function ForgejoFileRules() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [paths, setPaths] = useState("");
  const [extensions, setExtensions] = useState("");
  const [size, setSize] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => fetch(ENDPOINT, { cache: "no-store" })
    .then((r) => r.json())
    .then((j: { ok?: boolean; data?: { environments: Row[] } } | null) => {
      if (j?.ok && j.data) { setRows(j.data.environments); setError(""); } else setError("V19 couldn't read these rules. Try again shortly.");
    }, () => setError("V19 couldn't read these rules. Try again shortly.")), []);

  useEffect(() => { void load(); }, [load]);

  function edit(row: Row) {
    setEditing(row.environmentId);
    setPaths(row.settings.paths.join("\n"));
    setExtensions(row.settings.extensions.join(" "));
    setSize(row.settings.maxFileKb === null ? "" : String(row.settings.maxFileKb));
    setError("");
  }

  async function save(row: Row) {
    const kb = size.trim() === "" ? null : Number(size.trim());
    setBusy(true);
    try {
      const r = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ environmentId: row.environmentId, paths: words(paths), extensions: words(extensions), maxFileKb: kb }),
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
    <section aria-labelledby="forgejo-file-rules-title" className="mb-6 rounded-2xl border border-white/6 bg-white/1.5 p-4">
      <h2 id="forgejo-file-rules-title" className="text-[13px] font-semibold text-zinc-100">File rules</h2>
      <p className="mt-1 max-w-xl text-[12px] leading-5 text-zinc-400">
        Paths a pull request may not touch, file types it may not add, and the largest file it may add. V19 checks every
        changed file in <code className="text-zinc-300">v19/merge-check</code> and on every merge from V19. If V19 can&apos;t
        read every changed file, this doesn&apos;t pass. To change a protected path, change this rule first: that change is
        recorded.
      </p>
      {error && <p role="alert" className="mt-3 text-[12px] text-rose-300">{error}</p>}
      {rows === null && !error && <p className="mt-3 text-[12px] text-zinc-400">Loading…</p>}
      {rows && rows.length === 0 && (
        <p className="cockpit-empty-line mt-3">No deploy rule covers a V19 Code repository yet. Add one in Governance → Deploy rules first.</p>
      )}
      {rows && rows.length > 0 && (
        <ul className="mt-3 space-y-3">
          {rows.map((row) => {
            const line = fileRulesLine(row.settings);
            return (
              <li key={row.environmentId} className="text-[12px]">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <span className="font-medium text-zinc-200">{row.environment}</span>{" "}
                    <span className={line === "Off" ? "text-zinc-400" : "text-emerald-300"}>{line}</span>
                    {row.settings.paths.length > 0 && <span className="block font-mono text-zinc-400">{row.settings.paths.join("  ")}</span>}
                    <span className="block text-zinc-400">{row.branches.join(" · ")}</span>
                  </div>
                  {editing !== row.environmentId && (
                    <button type="button" onClick={() => edit(row)} className="cockpit-btn cockpit-btn-sm">Change</button>
                  )}
                </div>
                {editing === row.environmentId && (
                  <form className="mt-2 grid gap-2 rounded-xl border border-white/6 p-3" onSubmit={(event) => { event.preventDefault(); void save(row); }}>
                    <label className="grid gap-1 text-zinc-300">
                      Protected paths, one per line (up to {MAX_PATH_PATTERNS})
                      <textarea value={paths} onChange={(event) => setPaths(event.target.value)} rows={3} spellCheck={false} placeholder={"infra/prod/\n.github/workflows/\n**/*.pem"} className="rounded-md border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-zinc-200" />
                    </label>
                    <label className="grid gap-1 text-zinc-300">
                      Blocked file types (up to {MAX_EXTENSIONS})
                      <input value={extensions} onChange={(event) => setExtensions(event.target.value)} spellCheck={false} placeholder="exe dll zip" className="rounded-md border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-zinc-200" />
                    </label>
                    <label className="grid gap-1 text-zinc-300">
                      Largest file, in KB (leave empty for no limit)
                      <input value={size} onChange={(event) => setSize(event.target.value)} inputMode="numeric" placeholder="5120" className="w-40 rounded-md border border-white/10 bg-black/30 px-2 py-1.5 text-zinc-200" />
                    </label>
                    <div className="flex gap-2">
                      <button type="submit" disabled={busy} className="cockpit-btn cockpit-btn-sm cockpit-btn-primary disabled:opacity-50">Save</button>
                      <button type="button" disabled={busy} onClick={() => setEditing(null)} className="cockpit-btn cockpit-btn-sm">Cancel</button>
                    </div>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
