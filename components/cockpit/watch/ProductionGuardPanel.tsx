"use client";

/**
 * Cockpit Watch → Production guard. For each production environment: whether the guard is on, its soak time, and the
 * four rules with what holds them up right now. Owners and admins switch it on or off (POST /api/control/guard,
 * audited guard.*; switching off is a security alert). The same rules hold every deploy to that environment. While the
 * guard is on, a failing Watch service or an error-budget burn pages whoever is on call; the last line says how those
 * pages were handled in the last 30 days (unreadable is said, never shown as "no pages").
 */
import { useCallback, useEffect, useState } from "react";
import { COVERAGE_HOLD_HOURS, GUARD_RULE_TEXT, MAX_SOAK_MINUTES, MIN_SOAK_MINUTES, type GuardReport, type RuleStatus } from "@/lib/guard/guardKernel";

type Row = { environmentId: string; slug: string; name: string; on: boolean; soakMinutes: number; coverageHold?: boolean; sloTarget: number | null; report: GuardReport | null; preview?: { change: "switch_on" | "coverage_hold"; verdict: GuardReport["verdict"]; line: string } | null };
type Data = { canManage: boolean; environments: Row[]; pages?: { line: string } | null; coverage?: { line: string; clear: boolean } | null };

const DOT: Record<RuleStatus, string> = { met: "bg-emerald-400", broken: "bg-rose-400", unknown: "bg-zinc-500", not_applicable: "bg-zinc-600" };
const PREVIEW_DOT: Record<GuardReport["verdict"], string> = { clear: "bg-emerald-400", blocked: "bg-rose-400", unknown: "bg-zinc-500" };
const STATUS: Record<RuleStatus, string> = { met: "Holds", broken: "Broken", unknown: "Can't check", not_applicable: "Per deploy" };
const VERDICT: Record<GuardReport["verdict"], string> = { clear: "Deploys may go out", blocked: "Deploys are held", unknown: "Deploys are held until V19 can check" };
const ERRORS: Record<string, string> = {
  soak_invalid: `Soak time is ${MIN_SOAK_MINUTES} to ${MAX_SOAK_MINUTES} minutes.`,
  not_production: "The guard is for production environments.",
  forbidden_role: "Only owners and admins can change the production guard.",
  not_found: "That environment no longer exists.",
  coverage_hold_invalid: "That setting could not be read. Try again.",
};

export function ProductionGuardPanel() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const res = await fetch("/api/control/guard", { cache: "no-store" }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as { ok?: boolean; data?: Data } | null;
    if (json?.ok && json.data) { setData(json.data); setError(null); } else setError("The production guard could not be loaded right now. Nothing is shown rather than a guess.");
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <section aria-labelledby="guard-heading" className="mb-8 rounded-xl border border-white/10 p-4">
      <h2 id="guard-heading" className="text-base font-semibold text-zinc-100">Production guard</h2>
      <p className="mt-1 max-w-3xl text-sm leading-6 text-zinc-400">
        Monitoring tells you about a problem after customers feel it. The guard stops the usual causes before a release goes out. With it on, a production deploy needs four things: the release is watched by V19 Watch, the same commit has already run below production for the soak time, production isn&apos;t already failing, and someone is on call. Anything V19 can&apos;t check holds the deploy. Rollbacks are never held, a fix can go out during an incident with a written reason, and an audited emergency bypass still works.
      </p>
      <p className="mt-2 max-w-3xl text-sm leading-6 text-zinc-400">
        While the guard is on, a failing V19 Watch service or an error budget burning too fast or too slowly opens an incident, and V19 On-call pages whoever is on call. The incident closes itself when the signal clears.
      </p>
      {data && (data.pages ? <p className="mt-2 text-xs leading-5 text-zinc-300">{data.pages.line}</p> : <p className="cockpit-unread mt-2">How the guard&apos;s pages were handled could not be read right now.</p>)}
      {data && (data.coverage ? (
        <p className="mt-1 text-xs leading-5 text-zinc-300">{data.coverage.line}{!data.coverage.clear && <> <a href="/control/on-call?tab=schedules" className="text-zinc-100 underline">See the gaps</a></>}</p>
      ) : data.coverage === null && <p className="cockpit-unread mt-1">Who would be paged over the next days could not be worked out right now.</p>)}
      {error && <p role="status" className="cockpit-unread mt-3">{error}</p>}
      {data && !data.environments.length && <p className="cockpit-empty-line mt-3">No production environment yet. The guard appears here once one exists.</p>}
      {data && data.environments.length > 0 && (
        <ul className="mt-4 space-y-4">
          {data.environments.map((row) => <EnvironmentRow key={row.environmentId} row={row} canManage={data.canManage} onChanged={load} />)}
        </ul>
      )}
    </section>
  );
}

function EnvironmentRow({ row, canManage, onChanged }: { row: Row; canManage: boolean; onChanged: () => Promise<void> }) {
  const [soak, setSoak] = useState(String(row.soakMinutes));
  const [busy, setBusy] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const post = async (body: Record<string, unknown>) => {
    setBusy(true); setError(null);
    const res = await fetch("/api/control/guard", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ environmentId: row.environmentId, ...body }) }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    setBusy(false);
    if (!json?.ok) { setError(ERRORS[json?.error ?? ""] ?? "That did not work. Try again."); return; }
    setConfirmOff(false);
    await onChanged();
  };
  const soakNumber = Number(soak);
  return (
    <li className="rounded-lg border border-white/10 p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-sm font-medium text-zinc-100">{row.name}</span>
        <span className="font-mono text-xs text-zinc-500">{row.slug}</span>
        <span className="text-xs text-zinc-300">{row.on ? `Guard on · soak ${row.soakMinutes} min` : "Guard off"}</span>
        {row.report && <span className="text-xs text-zinc-400">{VERDICT[row.report.verdict]}</span>}
      </div>
      {row.report && (
        <ul className="mt-3 space-y-2">
          {row.report.rules.map((r) => (
            <li key={r.rule} className="text-sm leading-6">
              <span className="inline-flex items-center gap-2 text-zinc-100"><span aria-hidden="true" className={`h-2 w-2 rounded-full ${DOT[r.status]}`} />{GUARD_RULE_TEXT[r.rule].title}<span className="text-xs text-zinc-500">{STATUS[r.status]}</span></span>
              <span className="block pl-4 text-zinc-400">{r.why}{r.fix ? ` ${r.fix}` : ""}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-xs leading-5 text-zinc-400">
        {row.sloTarget !== null
          ? `Error budget: ${row.sloTarget}% target, counted every 5 minutes from this environment's V19 Watch checks and V19 Hosting traffic.`
          : "No error budget yet. Switching the guard on sets a 99.9% target, counted automatically from V19 Watch and V19 Hosting."}
      </p>
      {row.on && (
        <p className="mt-2 text-xs leading-5 text-zinc-400">
          {row.coverageHold
            ? `Someone is on call also looks ahead: deploys wait while a critical or high page would reach nobody in the next ${COVERAGE_HOLD_HOURS} hours.`
            : `Someone is on call only checks that a rotation has people on it. You can also make deploys wait while a critical or high page would reach nobody in the next ${COVERAGE_HOLD_HOURS} hours.`}
        </p>
      )}
      {row.preview && (
        <p className="mt-2 text-xs leading-5 text-zinc-300">
          <span aria-hidden="true" className={`mr-2 inline-block h-2 w-2 rounded-full ${PREVIEW_DOT[row.preview.verdict]}`} />
          {row.preview.line}
        </p>
      )}
      {row.preview === null && <p className="mt-2 text-xs leading-5 text-zinc-500">V19 couldn't work out what {row.on ? "waiting for On-call gaps" : "switching the guard on"} would do right now.</p>}
      {!row.on && <p className="mt-2 text-xs leading-5 text-zinc-500">Without the guard, the other gates (approvals, change windows, freezes, error budget) still apply.</p>}
      {canManage && (
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="text-xs text-zinc-400">Soak time (minutes)
            <input inputMode="numeric" value={soak} onChange={(e) => setSoak(e.target.value.replace(/[^0-9]/g, ""))} className="mt-1 block w-28 rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100" />
          </label>
          {!row.on && <button type="button" disabled={busy} onClick={() => void post({ on: true, soakMinutes: soakNumber })} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm disabled:opacity-50">Switch on</button>}
          {row.on && soakNumber !== row.soakMinutes && <button type="button" disabled={busy} onClick={() => void post({ on: true, soakMinutes: soakNumber })} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">Save soak time</button>}
          {row.on && !row.coverageHold && <button type="button" disabled={busy} onClick={() => void post({ on: true, soakMinutes: row.soakMinutes, coverageHold: true })} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">Wait for On-call gaps</button>}
          {row.on && row.coverageHold && <button type="button" disabled={busy} onClick={() => void post({ on: true, soakMinutes: row.soakMinutes, coverageHold: false })} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">Stop waiting for On-call gaps</button>}
          {row.on && !confirmOff && <button type="button" disabled={busy} onClick={() => setConfirmOff(true)} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">Switch off</button>}
          {row.on && confirmOff && (
            <span className="flex items-center gap-2 text-xs text-zinc-300">
              This raises a security alert.
              <button type="button" disabled={busy} onClick={() => void post({ on: false })} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">Switch off</button>
              <button type="button" onClick={() => setConfirmOff(false)} className="cockpit-btn cockpit-btn-sm">Keep it on</button>
            </span>
          )}
          {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
        </div>
      )}
    </li>
  );
}
