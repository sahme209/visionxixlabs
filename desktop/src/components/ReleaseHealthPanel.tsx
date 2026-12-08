import { useState } from "react";
import { desktopClient, type ReleaseSignalsDto } from "../lib/desktopClient";
import { openCockpitPage } from "../lib/cockpitLinks";

/** Release health after a deployment, from connected read-only signals and Verify checks. Reading changes nothing. */
const VERDICT: Record<ReleaseSignalsDto["verification"]["verdict"], { label: string; tone: string }> = {
  healthy: { label: "Healthy", tone: "text-emerald-300" },
  investigate: { label: "Investigate", tone: "text-amber-300" },
  unhealthy: { label: "Unhealthy", tone: "text-rose-300" },
  no_signals: { label: "No signals connected", tone: "text-zinc-400" },
};

const WATCH_LABEL = { healthy: "Healthy", degraded: "Degraded", failing: "Failing", unknown: "Not enough data yet" } as const;
const WATCH_TONE = { healthy: "text-emerald-300", degraded: "text-zinc-200", failing: "text-rose-300", unknown: "text-zinc-400" } as const;

/**
 * When the verdict is unhealthy and a last good version is recorded, the panel offers to prepare a
 * rollback to it. Preparing only fills the deployment form; dispatch still goes through every gate.
 */
export function ReleaseHealthPanel({ defaultRelease, commit, rollback = null }: { defaultRelease: string; commit: string | null; rollback?: { commit: string; prepare: () => void } | null }) {
  const [release, setRelease] = useState(defaultRelease);
  const [state, setState] = useState<{ kind: "idle" | "busy" } | { kind: "done"; data: ReleaseSignalsDto } | { kind: "error"; message: string }>({ kind: "idle" });
  async function check() {
    setState({ kind: "busy" });
    const r = await desktopClient.releaseSignals(release.trim(), commit).catch(() => ({ ok: false as const, error: "unavailable" }));
    setState(r.ok ? { kind: "done", data: r.data } : { kind: "error", message: r.error === "invalid_query" ? "Use the release name your error tracker uses, for example web@1.4.0." : "Release health could not be read. Try again." });
  }
  const d = state.kind === "done" ? state.data : null;
  return (
    <div className="mt-3 rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2 text-[12px]">
      <p className="text-zinc-300">Release health</p>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="text-[12px] text-zinc-500">Release name in your tools
          <input value={release} onChange={(e) => { setRelease(e.target.value); setState({ kind: "idle" }); }} spellCheck={false} className="mt-1 block w-48 rounded-md border border-white/10 bg-black/30 px-2 py-1 font-mono text-[12px] text-zinc-200" />
        </label>
        <button data-help-id="settings.workspace.release-health" type="button" disabled={!release.trim() || state.kind === "busy"} onClick={() => void check()} className="btn-secondary btn-sm">{state.kind === "busy" ? "Checking…" : "Check release health"}</button>
      </div>
      <div aria-live="polite">
        {state.kind === "error" && <p className="mt-2 text-amber-300">{state.message}</p>}
        {d && <div className="mt-2 space-y-1">
          <p className={VERDICT[d.verification.verdict].tone}>{VERDICT[d.verification.verdict].label}</p>
          {d.verification.reasons.map((r) => <p key={r} className="text-zinc-300">{r}</p>)}
          {(() => {
            const open = ([["PagerDuty", d.incidents.pagerduty], ["Opsgenie", d.incidents.opsgenie], ["incident.io", d.incidents.incidentio ?? null], ["Rootly", d.incidents.rootly ?? null], ["Splunk On-Call", d.incidents.splunk_oncall ?? null], ["FireHydrant", d.incidents.firehydrant ?? null], ["Grafana IRM", d.incidents.grafana_oncall ?? null]] as const).filter(([, n]) => n !== null && n !== undefined);
            return open.length > 0 && <p className="text-zinc-400">Open incidents: {open.map(([name, n]) => `${name} ${n}`).join(" · ")}</p>;
          })()}
          {d.watch && d.watch.length > 0 && <div className="space-y-0.5">{d.watch.map((w) => (
            <p key={w.serviceId} className="text-zinc-400">V19 Watch · {w.service}: <span className={WATCH_TONE[w.verdict]}>{WATCH_LABEL[w.verdict]}</span> · {w.probes.runs} check {w.probes.runs === 1 ? "run" : "runs"}, {w.probes.failed} failed{w.probes.p95Ms !== null ? `, p95 ${w.probes.p95Ms} ms` : ""}{w.traffic ? ` · ${w.traffic.errors} server errors in ${w.traffic.requests} requests` : ""}
              {(w.verdict === "failing" || w.verdict === "degraded") && <>{w.reasons[0] ? <span className="block text-zinc-300">{w.reasons[0]}</span> : null}<button type="button" className="underline" onClick={() => void openCockpitPage(`/control/watch#watch-${w.serviceId}`)}>Roll back or look closer in Watch</button></>}</p>))}</div>}
          {d.staleFlags && d.staleFlags.length > 0 && <p className="text-zinc-400">Temporary flags still on after 30 days: {d.staleFlags.join(", ")}</p>}
          {d.verification.missing.length > 0 && <p className="text-zinc-500">Not available: {d.verification.missing.join(", ")}.</p>}
          {d.verification.verdict === "unhealthy" && (rollback
            ? <button data-help-id="settings.workspace.release-health-rollback" type="button" onClick={rollback.prepare} className="mt-1 rounded-md border border-rose-400/30 px-2.5 py-1 text-[12px] text-rose-100 hover:bg-rose-400/10">Prepare rollback to <span className="font-mono">{rollback.commit.slice(0, 12)}</span></button>
            : <p className="craft-empty-line">No earlier good version is recorded here to roll back to.</p>)}
        </div>}
      </div>
    </div>);
}
