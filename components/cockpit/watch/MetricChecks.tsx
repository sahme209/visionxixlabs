"use client";

import Link from "next/link";
import { useState } from "react";
import { HOSTING_CHECK_PRESETS, HOSTING_QUERIES, HOSTING_QUERY_LABEL, isLogProvider, METRIC_DIRECTION_LABEL, METRIC_PROVIDER_LABEL, METRIC_QUERY_HINT, METRIC_VERDICT_LABEL, MAX_METRIC_CHECKS_PER_SERVICE, type MetricDirection, type MetricProvider, type MetricVerdict } from "@/lib/watch/metricVerification";

export type MetricCheck = {
  id: string; serviceId: string; name: string; provider: string; query: string; direction: string; warnPercent: number; failPercent: number; minChange: number; enabled: boolean; lastRunAt: string | null;
  last: { verdict: string; reason: string; at: string; subject: "canary" | "release" } | null;
};

const ERRORS: Record<string, string> = {
  name_invalid: "Give the metric a name of up to 80 characters.",
  provider_invalid: "Choose where the metric lives.",
  query_invalid: "Write a query of up to 1,000 characters. CloudWatch takes a Metrics Insights query starting with SELECT; CloudWatch Logs takes up to 5 log groups, then | and Logs Insights commands without stats or limit.",
  direction_invalid: "Say whether lower or higher is better.",
  warn_percent_invalid: "\"Worse at\" is a whole percentage from 1 to 500.",
  fail_percent_invalid: "\"Fails at\" is a whole percentage from \"worse at\" up to 1,000.",
  min_change_invalid: "The smallest change is a number of 0 or more.",
  too_many_metrics: `That's the limit: ${MAX_METRIC_CHECKS_PER_SERVICE} metric checks per service.`,
  not_found: "That service or metric is gone. The board refreshes now.",
  hosting_app_not_linked: "Link this service to a V19 Hosting app first (Edit service → V19 Hosting app); its traffic is what these checks compare.",
};
const DOT: Record<MetricVerdict, string> = { pass: "bg-emerald-400", degraded: "bg-yellow-300", failing: "bg-rose-400", unknown: "bg-zinc-500" };
const input = "mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100";

async function post(json: Record<string, unknown>): Promise<string | null> {
  const res = await fetch("/api/control/watch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(json) }).catch(() => null);
  const body = res ? ((await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null) : null;
  return res?.ok && body?.ok ? null : ERRORS[body?.error ?? ""] ?? "That didn't save. Try again.";
}

function MetricForm({ serviceId, check, hostingLinked, onDone }: { serviceId: string; check: MetricCheck | null; hostingLinked: boolean; onDone: (message?: string) => void }) {
  const [f, setF] = useState({
    name: check?.name ?? "Error rate", provider: (check?.provider ?? "prometheus") as MetricProvider, query: check?.query ?? "", direction: (check?.direction ?? "lower_is_better") as MetricDirection,
    warnPercent: check?.warnPercent ?? 20, failPercent: check?.failPercent ?? 50, minChange: check?.minChange ?? 0, enabled: check?.enabled ?? true,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });
  async function save() {
    setBusy(true); setError(null);
    const e = await post({ action: "save_metric_check", serviceId, ...(check ? { id: check.id } : {}), ...f });
    setBusy(false);
    if (e) setError(e); else onDone(check ? "Metric check saved." : "Metric check added. It runs during the next gradual rollout or release soak.");
  }
  return (
    <div className="mt-3 grid gap-3 rounded-lg border border-white/10 p-3 sm:grid-cols-2">
      <label className="text-xs text-zinc-400">Name<input value={f.name} onChange={(e) => set("name", e.target.value)} className={input} /></label>
      <label className="text-xs text-zinc-400">Where it lives
        <select value={f.provider} onChange={(e) => set("provider", e.target.value as MetricProvider)} className={input}>
          {(Object.keys(METRIC_PROVIDER_LABEL) as MetricProvider[]).filter((p) => p !== "v19_hosting" || hostingLinked || f.provider === p).map((p) => <option key={p} value={p}>{METRIC_PROVIDER_LABEL[p]}</option>)}
        </select>
      </label>
      {f.provider === "v19_hosting" ? (
        <label className="text-xs text-zinc-400 sm:col-span-2">What it measures
          <select value={f.query} onChange={(e) => set("query", e.target.value)} className={input}>
            <option value="">Choose…</option>
            {HOSTING_QUERIES.map((q) => <option key={q} value={q}>{HOSTING_QUERY_LABEL[q]}</option>)}
          </select>
          <span className="mt-1 block text-xs text-zinc-500">From the traffic V19 Hosting records each minute for this service&apos;s app. No connection needed. Minutes with fewer than 5 requests are left out.</span>
        </label>
      ) : (
      <label className="text-xs text-zinc-400 sm:col-span-2">Query
        <textarea value={f.query} onChange={(e) => set("query", e.target.value)} rows={2} className={`${input} font-mono`} spellCheck={false} placeholder={METRIC_QUERY_HINT[f.provider]} />
        <span className="mt-1 block text-xs text-zinc-500">{isLogProvider(f.provider) ? "V19 counts the matching log lines each minute; a minute with none counts as 0, so check the search finds what you expect." : "It must return exactly one series."} V19 uses your connection in <Link href="/control/integrations" className="underline">Integrations → Release signals</Link> and only reads.</span>
      </label>
      )}
      <label className="text-xs text-zinc-400">Which way is better
        <select value={f.direction} onChange={(e) => set("direction", e.target.value as MetricDirection)} className={input}>
          {(Object.keys(METRIC_DIRECTION_LABEL) as MetricDirection[]).map((d) => <option key={d} value={d}>{METRIC_DIRECTION_LABEL[d]}</option>)}
        </select>
      </label>
      <label className="text-xs text-zinc-400">Smallest change that matters<input type="number" min={0} step="any" value={f.minChange} onChange={(e) => set("minChange", Number(e.target.value))} className={input} /></label>
      <label className="text-xs text-zinc-400">Worse at (% worse than before)<input type="number" min={1} max={500} value={f.warnPercent} onChange={(e) => set("warnPercent", Number(e.target.value))} className={input} /></label>
      <label className="text-xs text-zinc-400">Fails at (% worse than before)<input type="number" min={1} max={1000} value={f.failPercent} onChange={(e) => set("failPercent", Number(e.target.value))} className={input} /></label>
      <label className="flex items-center gap-2 self-end text-xs text-zinc-300"><input type="checkbox" checked={f.enabled} onChange={(e) => set("enabled", e.target.checked)} />Runs</label>
      {error && <p className="text-xs text-rose-300 sm:col-span-2">{error}</p>}
      <div className="flex gap-2 sm:col-span-2">
        <button type="button" disabled={busy} onClick={() => void save()} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm">{check ? "Save metric check" : "Add metric check"}</button>
        <button type="button" onClick={() => onDone()} className="cockpit-btn cockpit-btn-sm">Cancel</button>
      </div>
    </div>
  );
}

/**
 * A service's metric checks: during a gradual rollout and the soak window V19 queries the team's own Prometheus,
 * Datadog or CloudWatch, compares since the change with just before it, and a failing one counts like a failing check.
 */
export function MetricChecks({ serviceId, checks: given, canManage, hostingLinked = false, onChanged }: { serviceId: string; checks: MetricCheck[] | null | undefined; canManage: boolean; hostingLinked?: boolean; onChanged: (message?: string) => void }) {
  const [form, setForm] = useState<MetricCheck | "new" | null>(null);
  const [adding, setAdding] = useState(false);
  const checks = given === undefined ? [] : given;
  if (checks === null) return <p className="mt-3 text-xs text-zinc-500">Metric checks couldn&apos;t be read right now.</p>;
  if (!checks.length && !form && !canManage) return null;
  // The V19 Hosting checks need no setup: offer them in one press while any is missing and there is room.
  const missingHosting = checks ? HOSTING_CHECK_PRESETS.filter((p) => !checks.some((c) => c.provider === p.provider && c.query === p.query)) : [];
  const offerHosting = canManage && hostingLinked && !form && missingHosting.length > 0 && checks.length + missingHosting.length <= MAX_METRIC_CHECKS_PER_SERVICE;
  async function addHosting() {
    setAdding(true);
    const e = await post({ action: "add_hosting_checks", serviceId });
    setAdding(false);
    onChanged(e ?? `Added ${missingHosting.map((p) => p.name.replace(" (V19 Hosting)", "").toLowerCase()).join(" and ")} checks from V19 Hosting traffic. They compare the next release or gradual rollout with the traffic just before it.`);
  }
  return (
    <div className="mt-3">
      {checks.length > 0 && (
        <ul className="divide-y divide-white/5 text-xs">
          {checks.map((c) => {
            const verdict = (c.last?.verdict ?? null) as MetricVerdict | null;
            return (
              <li key={c.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className="text-zinc-200"><span aria-hidden className={`mr-2 inline-block h-2 w-2 rounded-full ${verdict ? DOT[verdict] : "bg-zinc-700"}`} />{c.name} <span className="text-zinc-500">· {METRIC_PROVIDER_LABEL[c.provider as MetricProvider] ?? c.provider} · fails at {c.failPercent}% worse{c.enabled ? "" : " · paused"}</span></p>
                  <p className="mt-0.5 text-zinc-400">{c.last ? `${METRIC_VERDICT_LABEL[verdict!] ?? c.last.verdict} (${c.last.subject === "canary" ? "gradual rollout" : "release soak"}): ${c.last.reason}` : "Not compared yet. It runs during a gradual rollout or a release's soak window."}</p>
                </div>
                {canManage && <div className="flex gap-3 text-zinc-400"><button type="button" onClick={() => setForm(c)} className="underline">Edit</button><button type="button" onClick={async () => { if (confirm(`Remove the metric check ${c.name}?`)) onChanged((await post({ action: "delete_metric_check", serviceId, id: c.id })) ?? "Metric check removed."); }} className="underline">Remove</button></div>}
              </li>
            );
          })}
        </ul>
      )}
      {offerHosting && (
        <div className="mt-2 rounded-lg border border-white/10 p-3 text-xs">
          <p className="text-zinc-200">Compare this app&apos;s own traffic, with no setup</p>
          <p className="mt-0.5 text-zinc-400">V19 Hosting already records every request to this app. Add {missingHosting.length === 2 ? "two checks" : "the check"} that compare {missingHosting.map((p) => (p.query === "5xx_share" ? "the share of server errors" : "the slowest 5% of responses")).join(" and ")} after each release with just before it; a much worse one counts like a failing check.</p>
          <button type="button" disabled={adding} onClick={() => void addHosting()} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm mt-2">{adding ? "Adding…" : "Add V19 Hosting checks"}</button>
        </div>
      )}
      {form && <MetricForm serviceId={serviceId} hostingLinked={hostingLinked} check={form === "new" ? null : form} onDone={(m) => { setForm(null); if (m) onChanged(m); }} />}
      {canManage && !form && checks.length < MAX_METRIC_CHECKS_PER_SERVICE && <button type="button" onClick={() => setForm("new")} className="mt-1 text-xs text-zinc-400 underline">Add metric check</button>}
    </div>
  );
}
