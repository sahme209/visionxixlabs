"use client";

import { useCallback, useEffect, useState } from "react";
import { deployRuleLine, MAX_DEPLOY_TARGETS, PREVIEW_TARGET } from "@/lib/integrations/forgejo/deployRule";

/**
 * Deploy before merging, for V19 Code pull requests, per environment: where the
 * head commit must deploy successfully first. Talks to
 * /api/dashboard/forgejo-connection/deploy-rule.
 */

interface Row { environmentId: string; environment: string; slug: string; targets: string[]; branches: string[] }
interface Choice { slug: string; name: string }

const ENDPOINT = "/api/dashboard/forgejo-connection/deploy-rule";

const SAVE_ERROR: Record<string, string> = {
  too_many_targets: `Pick at most ${MAX_DEPLOY_TARGETS}.`,
  unknown_environment: "One of those environments no longer exists. Reload and try again.",
  same_environment: "An environment can't require a deploy to itself.",
  targets_invalid: "V19 couldn't read that choice. Reload and try again.",
};

export function ForgejoDeployRule() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [choices, setChoices] = useState<Choice[]>([]);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => fetch(ENDPOINT, { cache: "no-store" })
    .then((r) => r.json())
    .then((j: { ok?: boolean; data?: { environments: Row[]; choices: Choice[] } } | null) => {
      if (j?.ok && j.data) { setRows(j.data.environments); setChoices(j.data.choices); setError(""); } else setError("V19 couldn't read this rule. Try again shortly.");
    }, () => setError("V19 couldn't read this rule. Try again shortly.")), []);

  useEffect(() => { void load(); }, [load]);

  const names = Object.fromEntries(choices.map((choice) => [choice.slug, choice.name]));

  function toggle(target: string) {
    setDraft((current) => current.includes(target) ? current.filter((item) => item !== target) : [...current, target]);
  }

  async function save(row: Row) {
    setBusy(true);
    try {
      const r = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ environmentId: row.environmentId, targets: draft }),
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
    <section aria-labelledby="forgejo-deploy-rule-title" className="mb-6 rounded-2xl border border-white/6 bg-white/1.5 p-4">
      <h2 id="forgejo-deploy-rule-title" className="text-[13px] font-semibold text-zinc-100">Deploy before merging</h2>
      <p className="mt-1 max-w-xl text-[12px] leading-5 text-zinc-400">
        Where a pull request&apos;s latest commit must deploy successfully before it can merge: another environment, its own
        preview on V19 Hosting, or both. V19 checks its own deploy records, in <code className="text-zinc-300">v19/merge-check</code>{" "}
        and on every merge from V19. A new push needs its own deploy. If V19 can&apos;t read the records, this doesn&apos;t pass.
      </p>
      {error && <p role="alert" className="mt-3 text-[12px] text-rose-300">{error}</p>}
      {rows === null && !error && <p className="mt-3 text-[12px] text-zinc-400">Loading…</p>}
      {rows && rows.length === 0 && (
        <p className="cockpit-empty-line mt-3">No deploy rule covers a V19 Code repository yet. Add one in Governance → Deploy rules first.</p>
      )}
      {rows && rows.length > 0 && (
        <ul className="mt-3 space-y-3">
          {rows.map((row) => {
            const line = deployRuleLine(row.targets, names);
            return (
              <li key={row.environmentId} className="text-[12px]">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <span className="font-medium text-zinc-200">{row.environment}</span>{" "}
                    <span className={line === "Off" ? "text-zinc-400" : "text-emerald-300"}>{line}</span>
                    <span className="block text-zinc-400">{row.branches.join(" · ")}</span>
                  </div>
                  {editing !== row.environmentId && (
                    <button type="button" onClick={() => { setEditing(row.environmentId); setDraft(row.targets); setError(""); }} className="cockpit-btn cockpit-btn-sm">Change</button>
                  )}
                </div>
                {editing === row.environmentId && (
                  <form className="mt-2 grid gap-2 rounded-xl border border-white/6 p-3" onSubmit={(event) => { event.preventDefault(); void save(row); }}>
                    <fieldset className="grid gap-1.5">
                      <legend className="mb-1 text-zinc-300">Deploy the latest commit successfully first to (up to {MAX_DEPLOY_TARGETS})</legend>
                      <label className="flex items-center gap-2 text-zinc-300">
                        <input type="checkbox" checked={draft.includes(PREVIEW_TARGET)} onChange={() => toggle(PREVIEW_TARGET)} />
                        Its pull request preview on V19 Hosting
                      </label>
                      {choices.filter((choice) => choice.slug !== row.slug).map((choice) => (
                        <label key={choice.slug} className="flex items-center gap-2 text-zinc-300">
                          <input type="checkbox" checked={draft.includes(choice.slug)} onChange={() => toggle(choice.slug)} />
                          {choice.name}
                        </label>
                      ))}
                    </fieldset>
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
