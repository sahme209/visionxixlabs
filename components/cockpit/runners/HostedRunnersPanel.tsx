"use client";

import { useCallback, useEffect, useState } from "react";

type Speed = "standard" | "fast";
type Mode = "ask" | "auto";
type Waiting = { ciJobId: string; repository: string; label: string; sentence: string; mostCents: number };
type Charge = { ciJobId: string; repository: string | null; commitSha: string | null; status: string; cents: number; holdCents: number | null; sentence: string | null; at: string };
type Data =
  | { live: false }
  | {
      live: true; canManage: boolean; enabled: boolean; speed: Speed; mode: Mode; waiting: Waiting[]; monthlyLimitCents: number; limits: { min: number; max: number };
      speeds: Array<{ speed: Speed; label: string; cpus: number; memoryGb: number; rate: string }>;
      money: { spentCents: number; heldCents: number };
      meter: { usedPercent: number; heldPercent: number; leftCents: number; tone: "blue" | "red"; label: string };
      charges: Charge[];
    };

const ERRORS: Record<string, string> = {
  workspace_admin_required: "Only owners and admins change hosted runners.",
  hosted_runners_not_offered: "V19 doesn't offer hosted runners right now.",
  invalid_payload: "Choose a speed and a monthly limit from $5 to $5,000.",
};
const STATUS: Record<string, string> = { held: "Waiting, amount held", refused: "Didn't start", charged: "Charged", free: "Not charged" };
const dollars = (cents: number) => (cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`);

/**
 * V19-hosted runners on the Runners page: one switch, the speed with its rate, the monthly limit with
 * its meter, and each run's charge in a sentence. Shows nothing while V19 doesn't offer them.
 */
export function HostedRunnersPanel() {
  const [data, setData] = useState<Data | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const [speed, setSpeed] = useState<Speed>("standard");
  const [limit, setLimit] = useState("20");
  const [mode, setMode] = useState<Mode>("ask");
  const [starting, setStarting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/control/hosted-runners", { cache: "no-store" }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; data?: Data } | null : null;
    if (!res?.ok || !body?.ok || !body.data) { setUnreadable(true); return; }
    setUnreadable(false);
    setData(body.data);
    if (body.data.live) { setSpeed(body.data.speed); setMode(body.data.mode); setLimit(String(body.data.monthlyLimitCents / 100)); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (unreadable) return <section className="mt-10" aria-labelledby="hosted-runners-heading"><h2 id="hosted-runners-heading" className="text-lg font-semibold text-zinc-100">Tests on V19&apos;s machines</h2><p className="mt-2 text-sm text-zinc-400">V19 couldn&apos;t read this right now. Nothing is charged while it can&apos;t.</p></section>;
  if (!data || !data.live) return null;

  async function save(enabled: boolean) {
    const cents = Math.round(Number(limit) * 100);
    setBusy(true); setMessage(null);
    const res = await fetch("/api/control/hosted-runners", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled, speed, monthlyLimitCents: cents, mode }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
    setBusy(false);
    if (res?.ok && body?.ok) { setMessage(enabled ? (mode === "auto" ? "Saved. Waiting test runs start on V19's machine within a minute." : "Saved. Each waiting run shows its price here; start the ones you want.") : "Switched off. Runs wait for your own runners again."); await load(); }
    else setMessage(ERRORS[body?.error ?? ""] ?? "The setting couldn't be saved. Try again.");
  }

  async function start(w: Waiting) {
    setStarting(w.ciJobId); setMessage(null);
    const res = await fetch("/api/control/hosted-runners", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "start", ciJobId: w.ciJobId }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string; sentence?: string; fix?: string; data?: { holdCents: number } } | null : null;
    setStarting(null);
    if (res?.ok && body?.ok && body.data) setMessage(`Started. ${dollars(body.data.holdCents)} is held from your balance; you pay only for the seconds it runs.`);
    else setMessage(body?.sentence ? `${body.sentence} ${body.fix ?? ""}`.trim() : ERRORS[body?.error ?? ""] ?? "It couldn't start. Nothing was charged. Try again.");
    await load();
  }

  const chosen = data.speeds.find((s) => s.speed === speed) ?? data.speeds[0];
  return (
    <section id="hosted-runners" className="mt-10" aria-labelledby="hosted-runners-heading">
      <h2 id="hosted-runners-heading" className="text-lg font-semibold text-zinc-100">Tests on V19&apos;s machines</h2>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">No server to set up. When a commit needs testing, V19 starts a machine for this workspace only, runs your <span className="font-mono text-zinc-300">.v19/ci.json</span>, and removes it two minutes after the last run. You pay by the second for the time your tests ran ({chosen.rate}, 2¢ minimum) from your prepaid balance. Waiting and start-up are free, a run V19&apos;s machine fails to finish is free, and the monthly limit is never passed. Your own runners stay free.</p>

      <div className="mt-4 rounded-xl border border-white/10 bg-white/[0.02] p-4">
        <p className="text-sm text-zinc-100"><span className="cockpit-state-dot" data-tone={data.enabled ? "green" : undefined} aria-hidden="true" />{data.enabled ? "On: runs with no free runner of your own start here." : "Off: tests only run on your own runners."}</p>
        <div className="mt-3" aria-label="Monthly limit">
          <div className="flex h-1.5 overflow-hidden rounded-full bg-white/10">
            <span style={{ width: `${data.meter.usedPercent}%` }} className={data.meter.tone === "red" ? "bg-rose-400" : "bg-[#5a9ff5]"} />
            <span style={{ width: `${data.meter.heldPercent}%` }} className="bg-[#5a9ff5]/40" />
          </div>
          <p className="mt-2 text-xs text-zinc-400">{data.meter.label}{data.money.heldCents > 0 ? `, ${dollars(data.money.heldCents)} held for runs in progress` : ""}. {dollars(data.meter.leftCents)} left.</p>
        </div>

        {data.canManage ? (
          <div className="mt-4 flex flex-wrap items-end gap-4">
            <fieldset className="flex gap-2">
              <legend className="mb-1 text-xs text-zinc-400">Speed</legend>
              {data.speeds.map((s) => (
                <label key={s.speed} className={`cursor-pointer rounded-lg border px-3 py-2 text-xs ${speed === s.speed ? "border-white/40 text-zinc-100" : "border-white/10 text-zinc-400"}`}>
                  <input type="radio" name="hosted-speed" className="sr-only" checked={speed === s.speed} onChange={() => setSpeed(s.speed)} />
                  {s.label}: {s.cpus} CPUs, {s.memoryGb} GB, {s.rate}
                </label>
              ))}
            </fieldset>
            <fieldset className="text-xs text-zinc-400">
              <legend className="mb-1">When a run waits</legend>
              <div className="flex gap-2">
                {([["ask", "Ask me, with the price"], ["auto", "Start it right away"]] as const).map(([m, label]) => (
                  <label key={m} className={`cursor-pointer rounded-lg border px-3 py-2 text-xs ${mode === m ? "border-white/40 text-zinc-100" : "border-white/10 text-zinc-400"}`}>
                    <input type="radio" name="hosted-mode" className="sr-only" checked={mode === m} onChange={() => setMode(m)} />{label}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="text-xs text-zinc-400">Monthly limit ($)
              <input type="number" min={data.limits.min / 100} max={data.limits.max / 100} step={1} value={limit} onChange={(e) => setLimit(e.target.value)} className="mt-1 block w-28 rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-sm text-zinc-100" />
            </label>
            <button type="button" disabled={busy} onClick={() => save(true)} className="rounded-lg bg-zinc-100 px-3 py-2 text-sm font-medium text-zinc-950 disabled:opacity-50">{data.enabled ? "Save" : `Run tests on V19's machines, ${chosen.rate}`}</button>
            {data.enabled ? <button type="button" disabled={busy} onClick={() => save(false)} className="rounded-lg border border-white/15 px-3 py-2 text-sm text-zinc-200 disabled:opacity-50">Switch off</button> : null}
          </div>
        ) : <p className="mt-4 text-xs text-zinc-500">Owners and admins switch this on and set the limit.</p>}
        {message ? <p className="mt-3 text-sm text-zinc-300" role="status">{message}</p> : null}
      </div>

      {data.enabled && data.waiting.length ? (
        <div className="mt-4 rounded-xl border border-white/10" aria-label="Runs waiting for a runner">
          <p className="border-b border-white/8 px-4 py-2.5 text-sm text-zinc-200">{data.waiting.length === 1 ? "1 run is" : `${data.waiting.length} runs are`} waiting for a runner</p>
          <ul className="divide-y divide-white/5">
            {data.waiting.map((w) => (
              <li key={w.ciJobId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 text-zinc-400"><a href={`/control/runners/${w.ciJobId}`} className="font-mono text-zinc-200 hover:underline">{w.repository}</a> · {w.sentence} Never more than {dollars(w.mostCents)}; no renewal.</span>
                {data.canManage ? (
                  <span className="flex items-center gap-3">
                    <button type="button" disabled={starting !== null} aria-busy={starting === w.ciJobId} onClick={() => void start(w)} className="rounded-lg bg-zinc-100 px-3 py-1.5 text-xs font-medium text-zinc-950 disabled:opacity-50">{starting === w.ciJobId ? "Starting…" : w.label}</button>
                    <a href="/control/hosting" className="text-xs text-zinc-400 underline">Or add your own runner, free</a>
                  </span>
                ) : <span className="text-xs text-zinc-500">An owner or admin can start it.</span>}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {data.charges.length ? (
        <ul className="mt-4 divide-y divide-white/5 rounded-xl border border-white/10">
          {data.charges.map((c) => (
            <li key={c.ciJobId} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5 text-sm">
              <span className="min-w-0 text-zinc-200"><a href={`/control/runners/${c.ciJobId}`} className="hover:underline">{c.repository ?? "Test run"}</a>{c.commitSha ? <span className="ml-2 font-mono text-xs text-zinc-500">{c.commitSha.slice(0, 7)}</span> : null}</span>
              <span className="text-zinc-400">{STATUS[c.status] ?? c.status}: {c.sentence ?? ""}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
