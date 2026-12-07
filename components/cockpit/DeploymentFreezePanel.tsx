"use client";
import { useCallback, useEffect, useState } from "react";
import { SetupAssist } from "@/components/cockpit/SetupAssist";
import type { SetupValues } from "@/lib/setupAssist/setupAssist";
import { IncidentWebhookConnect } from "./IncidentWebhookConnect";
import { checkFreezeEndJustification, FREEZE_END_WHY_MAX_LENGTH, FREEZE_END_WHY_MIN_LENGTH } from "@/lib/releaseops/freezeEndJustification";

interface FreezeData { canEdit: boolean; environments: Array<{ id: string; name: string; tier: string }>; freezes: Array<{ reason: string; until: string; environments: string[] }>; unreadable: string[]; calendar?: Array<{ environment: string; reason: string; startUtc: string; endUtc: string; weekly: boolean }>; maxHours?: number }
const ERRORS: Record<string, string> = {
  workspace_admin_required: "Only workspace owners and admins can freeze deployments.",
  no_environments_to_freeze: "There is no environment in that scope to freeze.",
  no_matching_freeze: "No active freeze has that reason any more.",
  freeze_end_reason_too_short: `Say why you're ending this freeze early (at least ${FREEZE_END_WHY_MIN_LENGTH} characters).`,
  freeze_end_reason_repeats_freeze: "Give a new reason for ending the freeze, not the reason it was started with.",
  environments_changed: "An environment changed while saving. Nothing was changed; try again.",
  governance_configuration_mutation_unavailable: "Governance enrollment is active, so environment changes are paused.",
  owner_required_for_long_freeze: "Only a workspace owner can freeze for longer than two weeks.",
  owner_required_to_end_long_freeze: "Only a workspace owner can end a freeze longer than 24 hours early.",
  selector_invalid: "Use tags like tenant:* region:us.",
  starts_at_invalid: "Start now or up to 180 days ahead.",
  too_many_environments: "This workspace has more environments than one freeze can cover.",
};
const DURATIONS = [1, 4, 12, 24, 72, 168, 336, 672, 1176, 1680];
const durationLabel = (h: number) => (h < 24 ? `${h} ${h === 1 ? "hour" : "hours"}` : h < 336 ? `${h / 24} ${h === 24 ? "day" : "days"}` : `${h / 168} weeks`);
/** Opt-in: freeze production while a P1 incident is open (at most 12 hours). */
function IncidentAutoFreezeToggle() {
  const [state, setState] = useState<{ enabled: boolean; canEdit: boolean; webhookConnected?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => { void (async () => {
    try { const res = await fetch("/api/control/environments/freeze/auto", { cache: "no-store" }); const body = await res.json(); if (res.ok && body.ok) setState(body.data); } catch { /* hidden when unavailable */ }
  })(); }, []);
  if (!state) return null;
  async function toggle(enabled: boolean) {
    setBusy(true); setNote("");
    try {
      const res = await fetch("/api/control/environments/freeze/auto", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled }) });
      const body = await res.json().catch(() => null);
      if (res.ok && body?.ok) { setState((s) => s && { ...s, enabled: body.data.enabled }); setNote(body.data.enabled ? "On. A P1 incident from your connected PagerDuty or Opsgenie freezes production until it resolves." : "Off. Incidents no longer freeze deployments."); }
      else setNote("The setting could not be saved. Try again.");
    } catch { setNote("The setting could not be saved. Try again."); }
    finally { setBusy(false); }
  }
  return (
    <div className="mt-4 border-t border-white/5 pt-3">
      <label className="flex items-start gap-2 text-sm text-zinc-200">
        <input type="checkbox" checked={state.enabled} disabled={!state.canEdit || busy} onChange={(e) => void toggle(e.target.checked)} className="mt-1 accent-zinc-200" />
        <span>Freeze production while a critical incident is open<span className="mt-0.5 block text-xs text-zinc-500">A P1 incident from a connected PagerDuty or Opsgenie webhook freezes production until it resolves, for at most 12 hours. You can end it early here.</span></span>
      </label>
      {state.webhookConnected === false && <p className="mt-1 text-xs text-amber-300">No incident tool is connected yet, so incidents can&apos;t trigger a freeze. Connect PagerDuty or Opsgenie below.</p>}
      {state.canEdit && <IncidentWebhookConnect onChanged={() => setState((s) => s && { ...s, webhookConnected: true })} />}
      {note && <p aria-live="polite" className="mt-1 text-xs text-zinc-300">{note}</p>}
    </div>
  );
}

/** ISO time → the value a datetime-local input shows, in this browser's time zone. */
const localInput = (iso: string) => { const d = new Date(iso); const p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/**
 * Stop deployments now: freeze production or every environment for a set time with a reason, and end a
 * freeze early. The freeze is enforced by the change window gate for people and AI agents alike.
 */
export function DeploymentFreezePanel() {
  const [data, setData] = useState<FreezeData | "error" | null>(null);
  const [scope, setScope] = useState<"production" | "all" | "selector">("production");
  const [selector, setSelector] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [hours, setHours] = useState(4);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The freeze being ended or cancelled, and the fresh reason the person gives (same rule as the desktop app). */
  const [ending, setEnding] = useState<{ reason: string; kind: "end" | "cancel" } | null>(null);
  const [endWhy, setEndWhy] = useState("");
  const load = useCallback(async () => {
    try { const res = await fetch("/api/control/environments/freeze", { cache: "no-store" }); const body = await res.json(); setData(res.ok && body.ok ? body.data : "error"); } catch { setData("error"); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  function applyAgent(v: SetupValues) {
    if (v.scope === "production" || v.scope === "all" || v.scope === "selector") setScope(v.scope);
    if (typeof v.selector === "string") setSelector(v.selector);
    if (typeof v.startsAt === "string") setStartsAt(localInput(v.startsAt));
    if (typeof v.hours === "string" && Number.isFinite(Number(v.hours))) setHours(Number(v.hours));
    if (typeof v.reason === "string") setReason(v.reason);
  }
  async function send(payload: Record<string, unknown>, done: (names: string[], skipped: string[]) => string) {
    setBusy(true); setMessage(null);
    try {
      const res = await fetch("/api/control/environments/freeze", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const body = await res.json().catch(() => null) as { ok?: boolean; error?: string; data?: { environments: string[]; skipped: string[] } } | null;
      if (res.ok && body?.data) { setMessage(done(body.data.environments, body.data.skipped)); setReason(""); setEnding(null); setEndWhy(""); await load(); }
      else setMessage(ERRORS[body?.error ?? ""] ?? "The freeze could not be saved. Try again.");
    } catch { setMessage("The request could not be reached. Try again."); }
    finally { setBusy(false); }
  }
  if (!data) return null;
  if (data === "error") return <div role="alert" className="cockpit-notice mt-6"><p>Deployment freeze status could not be loaded. Refresh to try again.</p><button type="button" onClick={() => void load()} className="cockpit-btn cockpit-btn-sm">Try again</button></div>;
  const prodCount = data.environments.filter((e) => e.tier === "prod").length;
  const endForm = (freezeReason: string, kind: "end" | "cancel") => {
    const check = checkFreezeEndJustification(endWhy, freezeReason);
    const finish = kind === "end"
      ? (names: string[]) => `Freeze ended for ${names.join(", ")}. Deployments there follow their change windows again. Your reason is in the audit log.`
      : () => `Cancelled the scheduled freeze "${freezeReason}". Your reason is in the audit log.`;
    return (
      <form className="basis-full space-y-2" onSubmit={(e) => { e.preventDefault(); if (check.ok) void send({ action: "end", reason: freezeReason, why: check.why }, finish); }}>
        <label className="block text-xs text-zinc-300">{kind === "end" ? "Why end this freeze early?" : "Why cancel this scheduled freeze?"} (a new reason, at least {FREEZE_END_WHY_MIN_LENGTH} characters, recorded in the audit log)
          <input value={endWhy} onChange={(e) => setEndWhy(e.target.value)} maxLength={FREEZE_END_WHY_MAX_LENGTH} autoFocus className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100" />
        </label>
        {endWhy.trim().length >= FREEZE_END_WHY_MIN_LENGTH && !check.ok && <p className="text-xs text-amber-300">{check.message}</p>}
        <div className="flex gap-3">
          <button type="submit" disabled={busy || !check.ok} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">{kind === "end" ? "End freeze now" : "Cancel scheduled freeze"}</button>
          <button type="button" onClick={() => { setEnding(null); setEndWhy(""); }} className="text-xs text-zinc-400">Keep it</button>
        </div>
      </form>);
  };
  return (
    <section aria-labelledby="deployment-freeze-heading" className="cockpit-card mt-6">
      <h2 id="deployment-freeze-heading" className="text-xs font-normal text-zinc-400">Deployment freeze</h2>
      {data.freezes.length === 0 ? <p className="cockpit-empty-line mt-3">No environment is frozen right now.</p> : (
        <ul aria-label="Active freezes" className="mt-3 space-y-2 text-sm">{data.freezes.map((f) => (
          <li key={`${f.reason}-${f.until}`} className="flex flex-wrap items-center gap-3 text-zinc-200">
            <span>{f.environments.join(", ")} frozen: {f.reason}, until {when(f.until)}.</span>
            {data.canEdit && !(ending?.kind === "end" && ending.reason === f.reason) && <button type="button" disabled={busy} onClick={() => { setEnding({ reason: f.reason, kind: "end" }); setEndWhy(""); setMessage(null); }} className="text-xs text-zinc-300 underline underline-offset-2">End freeze now</button>}
            {data.canEdit && ending?.kind === "end" && ending.reason === f.reason && endForm(f.reason, "end")}
          </li>))}</ul>)}
      {(() => {
        // Scheduled (not yet started) one-off freezes, grouped by reason; cancelling uses the same end action.
        const now = Date.now();
        const upcoming = new Map<string, { startUtc: string; endUtc: string; environments: string[] }>();
        for (const c of data.calendar ?? []) {
          if (c.weekly || Date.parse(c.startUtc) <= now) continue;
          const g = upcoming.get(c.reason) ?? { startUtc: c.startUtc, endUtc: c.endUtc, environments: [] };
          if (!g.environments.includes(c.environment)) g.environments.push(c.environment);
          upcoming.set(c.reason, g);
        }
        if (!upcoming.size) return null;
        return <ul aria-label="Scheduled freezes" className="mt-3 space-y-2 text-sm">{[...upcoming].map(([r, g]) => (
          <li key={r} className="flex flex-wrap items-center gap-3 text-zinc-300">
            <span>Scheduled: {r}, {when(g.startUtc)} to {when(g.endUtc)} ({g.environments.length} environment{g.environments.length === 1 ? "" : "s"}).</span>
            {data.canEdit && !(ending?.kind === "cancel" && ending.reason === r) && <button type="button" disabled={busy} onClick={() => { setEnding({ reason: r, kind: "cancel" }); setEndWhy(""); setMessage(null); }} className="text-xs text-zinc-300 underline underline-offset-2">Cancel</button>}
            {data.canEdit && ending?.kind === "cancel" && ending.reason === r && endForm(r, "cancel")}
          </li>))}</ul>;
      })()}
      {data.unreadable.length > 0 && <p className="mt-2 text-xs text-amber-300">Change window unreadable, so deployments are refused: {data.unreadable.join(", ")}.</p>}
      {data.canEdit && data.environments.length > 0 && (
        <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void send({ action: "start", scope, hours, reason: reason.trim(), ...(scope === "selector" ? { selector: selector.trim() } : {}), ...(startsAt ? { startsAt: new Date(startsAt).toISOString() } : {}) }, (names, skipped) => `${startsAt ? "Scheduled" : "Frozen"}: ${names.join(", ")}.${skipped.length ? ` Not changed: ${skipped.join("; ")}.` : ""}`); }}>
          <SetupAssist task="deployment_freeze" className="w-full" onApply={applyAgent} options={{ hours: DURATIONS.filter((h) => h <= (data.maxHours ?? 336)).map((h) => ({ value: String(h), label: durationLabel(h) })) }} />
          <label className="text-xs text-zinc-400">Environments
            <select value={scope} onChange={(e) => setScope(e.target.value as "production" | "all" | "selector")} className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-sm text-zinc-100">
              <option value="production" disabled={prodCount === 0}>Production ({prodCount})</option>
              <option value="all">All ({data.environments.length})</option>
              <option value="selector">Matching tags</option>
            </select></label>
          {scope === "selector" && <label className="text-xs text-zinc-400">Tags
            <input required value={selector} onChange={(e) => setSelector(e.target.value)} placeholder="tenant:* region:us" className="mt-1 block w-44 rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-sm text-zinc-100" /></label>}
          <label className="text-xs text-zinc-400">Starts
            <input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} aria-describedby="freeze-starts-help" className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-sm text-zinc-100" />
            <span id="freeze-starts-help" className="sr-only">Leave empty to start now.</span></label>
          <label className="text-xs text-zinc-400">For
            <select value={hours} onChange={(e) => setHours(Number(e.target.value))} className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-sm text-zinc-100">
              {DURATIONS.filter((h) => h <= (data.maxHours ?? 336)).map((h) => <option key={h} value={h}>{durationLabel(h)}</option>)}
            </select></label>
          <label className="min-w-56 flex-1 text-xs text-zinc-400">Reason
            <input required minLength={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Incident 42: checkout errors" className="mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-sm text-zinc-100" /></label>
          <button type="submit" disabled={busy || reason.trim().length < 3} className="cockpit-btn cockpit-btn-primary disabled:opacity-50">Freeze deployments</button>
        </form>)}
      <p aria-live="polite" className="mt-2 text-sm text-zinc-300">{message}</p>
      <IncidentAutoFreezeToggle />
      <p className="mt-2 text-xs text-zinc-500">A freeze refuses every deployment to those environments, including ones an AI agent requests. Ending it early returns them to their change windows.</p>
    </section>);
}
