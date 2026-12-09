"use client";

import { useCallback, useEffect, useState } from "react";
import { insightLine, type TrialInsight, type TrialRule } from "@/lib/integrations/forgejo/ruleTrials";

/**
 * "Try rules before enforcing them" for V19 Code: put one of an environment's
 * merge rules on trial, see what it would have stopped, then enforce it.
 * The server talks to /api/dashboard/forgejo-connection/rule-trials.
 */

type RuleName = TrialRule;
interface EnvRow { environmentId: string; environment: string; branches: string[]; rules: Array<{ rule: RuleName; label: string; trial: boolean }> }
type Insight = TrialInsight;
interface Data { environments: EnvRow[]; insights: Insight[] | null; capped: boolean; days: number }

export function ForgejoRuleTrials() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => fetch("/api/dashboard/forgejo-connection/rule-trials", { cache: "no-store" })
    .then((r) => r.json())
    .then((j: { ok?: boolean; data?: Data } | null) => {
      if (j?.ok && j.data) { setData(j.data); setError(""); } else setError("V19 couldn't read this setting. Try again shortly.");
    }, () => setError("V19 couldn't read this setting. Try again shortly.")), []);

  useEffect(() => { void load(); }, [load]);

  async function toggle(env: EnvRow, rule: RuleName, trial: boolean) {
    setBusy(`${env.environmentId}:${rule}`);
    try {
      const r = await fetch("/api/dashboard/forgejo-connection/rule-trials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ environmentId: env.environmentId, rule, trial }),
      });
      const j = await r.json().catch(() => null);
      if (!j?.ok) setError("V19 couldn't save that. Try again shortly.");
      await load();
    } finally {
      setBusy(null);
    }
  }

  const envs = data?.environments.filter((env) => env.rules.length > 0) ?? [];
  const insightFor = (rule: RuleName) => data?.insights?.find((insight) => insight.rule === rule) ?? null;

  return (
    <section aria-labelledby="forgejo-rule-trials-title" className="mb-6 rounded-2xl border border-white/6 bg-white/1.5 p-4">
      <h2 id="forgejo-rule-trials-title" className="text-[13px] font-semibold text-zinc-100">Try rules before enforcing them</h2>
      <p className="mt-1 max-w-xl text-[12px] leading-5 text-zinc-400">
        A rule on trial is checked on every pull request and shown there as Trial, but it doesn&apos;t hold <code className="text-zinc-300">v19/merge-check</code>,
        merges from V19 or the merge queue. V19 counts what it would have stopped, so you can enforce it once it stops only what it should.
        If another environment covering the same branch enforces the rule, it still blocks. Review, tests, change tickets and code owners
        are always enforced.
      </p>
      {error && <p role="alert" className="mt-3 text-[12px] text-rose-300">{error}</p>}
      {data === null && !error && <p className="mt-3 text-[12px] text-zinc-400">Loading…</p>}
      {data && envs.length === 0 && (
        <p className="cockpit-empty-line mt-3">No environment has a V19 Code merge rule set up yet. Set one up above, then try it here before enforcing it.</p>
      )}
      {data && data.insights === null && envs.some((env) => env.rules.some((rule) => rule.trial)) && (
        <p className="mt-3 text-[12px] text-amber-200">V19 couldn&apos;t read what the rules on trial would have stopped. Try again shortly.</p>
      )}
      {data && envs.length > 0 && (
        <ul className="mt-3 space-y-4">
          {envs.map((env) => (
            <li key={env.environmentId} className="text-[12px]">
              <span className="font-medium text-zinc-200">{env.environment}</span>
              <span className="block text-zinc-400">{env.branches.join(" · ")}</span>
              <ul className="mt-2 space-y-2">
                {env.rules.map((item) => {
                  const insight = item.trial ? insightFor(item.rule) : null;
                  return (
                    <li key={item.rule} className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <span className="text-zinc-200">{item.label}</span>{" "}
                        <span className={item.trial ? "text-sky-200" : "text-emerald-300"}>{item.trial ? "On trial" : "Enforced"}</span>
                        {insight && data.days && <span className="block text-zinc-400">{insightLine(insight, data.days)}{data.capped ? " (counted from the latest records only)" : ""}</span>}
                      </div>
                      <button type="button" disabled={busy === `${env.environmentId}:${item.rule}`} onClick={() => void toggle(env, item.rule, !item.trial)} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">
                        {item.trial ? "Enforce" : "Put on trial"}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
