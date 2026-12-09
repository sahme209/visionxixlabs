"use client";

import { useCallback, useEffect, useState } from "react";
import { DEP_RULE_IDS, DEP_RULES, type DepAction, type DepRule } from "@/lib/depReview/depReviewRules";

/**
 * "Dependency review before merging" for V19 Code, per environment, with what each dependency rule does.
 * The server talks to /api/dashboard/forgejo-connection/dependency-rule.
 */

interface Row { environmentId: string; environment: string; on: boolean; actions: Record<DepRule, DepAction>; registries: string[]; branches: string[] }

const ACTION_TEXT: Record<DepAction, string> = { block: "Blocks the merge", warn: "Worth a look", off: "Off" };

export function ForgejoDependencyRule() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => fetch("/api/dashboard/forgejo-connection/dependency-rule", { cache: "no-store" })
    .then((r) => r.json())
    .then((j: { ok?: boolean; data?: { environments: Row[] } } | null) => {
      if (j?.ok && j.data) { setRows(j.data.environments); setError(""); } else setError("V19 couldn't read this setting. Try again shortly.");
    }, () => setError("V19 couldn't read this setting. Try again shortly.")), []);

  useEffect(() => { void load(); }, [load]);

  async function save(row: Row, change: { on?: boolean; rule?: DepRule; action?: DepAction }) {
    setBusy(row.environmentId);
    try {
      const r = await fetch("/api/dashboard/forgejo-connection/dependency-rule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ environmentId: row.environmentId, on: change.on ?? row.on, ...(change.rule && change.action ? { actions: { [change.rule]: change.action } } : {}) }),
      });
      const j = await r.json().catch(() => null);
      if (!j?.ok) setError("V19 couldn't save that. Try again shortly.");
      await load();
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="forgejo-dependency-rule-title" className="mb-6 rounded-2xl border border-white/6 bg-white/1.5 p-4">
      <h2 id="forgejo-dependency-rule-title" className="text-[13px] font-semibold text-zinc-100">Dependency review before merging</h2>
      <p className="mt-1 max-w-xl text-[12px] leading-5 text-zinc-400">
        Like GitHub&apos;s dependency review, enforced without a workflow. With it on, V19 reads every npm, Cargo, Go and pip lockfile a
        pull request changes, at the commit it branched from and at its latest commit, and <code className="text-zinc-300">v19/merge-check</code> fails
        while a change the policy below blocks is in it. Everything else is listed on the pull request as worth a look. A lockfile V19
        can&apos;t read, or another kind of lockfile (yarn.lock, pnpm-lock.yaml …), doesn&apos;t pass. The same policy applies to the
        dependency review on this environment&apos;s deploy approvals. V19 does not check for known vulnerabilities.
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
                  <span className={row.on ? "text-emerald-300" : "text-zinc-400"}>{row.on ? "On" : "Off"}</span>
                  <span className="block text-zinc-400">{row.branches.join(" · ")}</span>
                </div>
                <button type="button" disabled={busy === row.environmentId} onClick={() => void save(row, { on: !row.on })} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">
                  {row.on ? "Switch off" : "Switch on"}
                </button>
              </div>
              {row.on && (
                <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
                  {DEP_RULE_IDS.map((rule) => (
                    <label key={rule} className="flex items-center justify-between gap-2 rounded-lg border border-white/6 px-2 py-1">
                      <span className="text-zinc-300">{DEP_RULES[rule].label}</span>
                      <select
                        aria-label={`${DEP_RULES[rule].label} in ${row.environment}`}
                        value={row.actions[rule]}
                        disabled={busy === row.environmentId}
                        onChange={(event) => void save(row, { rule, action: event.target.value as DepAction })}
                        className="rounded-md border border-white/10 bg-transparent px-1 py-0.5 text-[11px] text-zinc-200"
                      >
                        {(["block", "warn", "off"] as const).map((action) => <option key={action} value={action}>{ACTION_TEXT[action]}</option>)}
                      </select>
                    </label>
                  ))}
                  {row.registries.length > 0 && <p className="text-zinc-400 sm:col-span-2">Your registries: {row.registries.join(", ")}</p>}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
