"use client";
/**
 * What a build on the server took, above the deployment's output: how long, how much the cache reused, and how that
 * compares with the environment's builds before it (a row of small bars, this one marked). Plus "Clear build cache"
 * for Settings. Rules and wording live in lib/hosting/hostingBuildCache.ts.
 */
import { useState } from "react";
import { api, errorText } from "./hostingUi";
import { buildDuration, buildHistory, buildSummary, previousBuild, type BuildStats } from "@/lib/hosting/hostingBuildCache";

type Row = { id: string; slot: string; buildStats?: BuildStats | null };

export function BuildStrip({ release, releases }: { release: Row; releases: readonly Row[] }) {
  if (!release.buildStats) return null;
  const rows = releases.map((r) => ({ id: r.id, slot: r.slot, buildStats: r.buildStats ?? null }));
  const summary = buildSummary(release.buildStats, previousBuild(rows, release.id));
  const history = buildHistory(rows, release.slot);
  const longest = Math.max(1, ...history.map((h) => h.stats.seconds));
  const faster = summary.deltaSeconds !== null && summary.deltaSeconds <= -2;
  return (
    <section className="hosting-build" aria-label="Build">
      <div className="min-w-0">
        <p className="hosting-build-headline">{summary.headline}{faster && <span className="hosting-build-gain">{buildDuration(Math.abs(summary.deltaSeconds!))} faster</span>}</p>
        <ul className="hosting-build-facts">{summary.facts.filter((f) => !(faster && f.endsWith("faster than the build before"))).map((f) => <li key={f}>{f}</li>)}</ul>
        {release.buildStats.steps > 0 && (
          <div className="hosting-build-share" role="img" aria-label={`${Math.round(summary.reusedShare * 100)}% of build steps reused`}>
            <span style={{ width: `${Math.round(summary.reusedShare * 100)}%` }} />
          </div>
        )}
      </div>
      {history.length > 1 && (
        <ol className="hosting-build-history" aria-label="Recent builds of this environment, oldest first">
          {history.map((h) => (
            <li key={h.id} className={h.id === release.id ? "is-this" : ""} title={`${buildDuration(h.stats.seconds)} · ${h.stats.cachedSteps} of ${h.stats.steps} steps reused`}>
              <span className="hosting-build-bar" style={{ height: `${Math.max(12, Math.round((h.stats.seconds / longest) * 100))}%` }}>
                <span style={{ height: `${h.stats.steps ? Math.round((h.stats.cachedSteps / h.stats.steps) * 100) : 0}%` }} />
              </span>
              <span className="sr-only">{buildDuration(h.stats.seconds)}{h.id === release.id ? " (this build)" : ""}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** Settings: start the next build of every environment from nothing, confirmed in place. */
export function ClearBuildCache({ appId, onDone }: { appId: string; onDone: (message: string) => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function clear() {
    setBusy(true); setError(null);
    const res = await api(`/api/control/hosting/apps/${appId}/ops`, { method: "POST", json: { action: "clear_build_cache" } });
    setBusy(false);
    if (!res.ok) { setError(errorText(res.error)); return; }
    setAsking(false);
    onDone("Build cache cleared. The next build of each environment runs every step.");
  }
  if (!asking) return <button type="button" className="hosting-btn" onClick={() => setAsking(true)}>Clear build cache</button>;
  return (
    <div className="hosting-undo" role="group" aria-label="Clear build cache">
      <p className="text-sm text-zinc-100">Clear the build cache?</p>
      <p className="mt-1 text-xs text-zinc-400">The next build of each environment reinstalls dependencies and compiles everything again, so it takes longer once. Nothing that is running changes.</p>
      {error && <p className="mt-2 text-xs text-red-200" role="alert">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-1">
        <button type="button" className="hosting-btn hosting-btn-primary text-xs" disabled={busy} autoFocus onClick={() => void clear()}>{busy ? "Clearing…" : "Clear build cache"}</button>
        <button type="button" className="hosting-btn hosting-btn-quiet text-xs" disabled={busy} onClick={() => setAsking(false)}>Keep it</button>
      </div>
    </div>
  );
}
