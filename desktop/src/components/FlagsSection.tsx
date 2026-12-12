/**
 * Changes → Flags: V19 Flags in the desktop app. Turning a flag on or off in an environment is daily work, so it
 * lives here; it passes that environment's freezes, change window, approval rule and staged rollout on the server
 * (lib/flags/v19/flagsHttp.ts). Creating flags is setup and stays in the cockpit, linked from here.
 */
import { useCallback, useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { CraftEmpty } from "./CraftEmpty";
import { desktopClient, type DesktopFlagFlip, type DesktopFlagsData } from "../lib/desktopClient";
import { openCockpitPage } from "../lib/cockpitLinks";
import { AUDIENCE_OPS, FLAG_STATUS_LABEL, PLAN_PRESETS, audienceDraftOf, audienceFromDraft, EMPTY_AUDIENCE, flagsErrorText, type AudienceDraft } from "../../../lib/flags/v19/flagsShared";
import { anythingMoving, rolloutTrack, sortByAttention, type AttentionLevel, type TrackStep } from "../../../lib/flags/v19/flagAttention";

type Draft = { flagKey: string; environment: string; environmentName: string; enabled: boolean; onVariant: string; plan: string; scheduledFor: string; autoRevert: boolean; reason: string; audience: AudienceDraft };
const OPEN = ["scheduled", "awaiting_approval", "rolling_out"];
const LEVEL_TONE: Record<AttentionLevel, string | undefined> = { act: "amber", watch: "blue", calm: undefined };
const REFRESH_MS = 30_000;

/** The rollout as steps (10 → 50 → 100) with the one serving now lit, so progress reads at a glance. */
function RolloutTrack({ steps, label }: { steps: TrackStep[]; label: string }) {
  return <span role="img" aria-label={label} className="inline-flex items-center gap-1">
    {steps.map((step, i) => <span key={i} className={`rounded px-1.5 py-0.5 font-mono text-xs tabular-nums ${step.state === "current" ? "bg-emerald-400/15 text-emerald-200 ring-1 ring-emerald-400/40" : step.state === "done" ? "text-zinc-300" : "text-zinc-500"}`}>{step.percent}%</span>)}
  </span>;
}
function trackLabel(steps: TrackStep[]): string {
  const cur = steps.find(x => x.state === "current");
  if (steps.length === 1) return cur ? `Serving ${cur.percent}%` : `Next: ${steps[0].percent}%`;
  return `Rollout ${steps.map(x => `${x.percent}%`).join(", ")}; ${cur ? `now at ${cur.percent}%` : "not started"}`;
}

const input = "rounded-md border border-white/10 bg-black/30 px-2 py-1.5 text-xs text-zinc-100";

export function flipLine(f: DesktopFlagFlip): string {
  const what = f.enabled ? `Turn on (${f.onVariant}), ${f.plan}` : `Turn off (${f.offVariant})`;
  const status = FLAG_STATUS_LABEL[f.status] ?? f.status;
  const at = f.status === "scheduled" && f.scheduledFor ? ` for ${new Date(f.scheduledFor).toLocaleString()}`
    : f.currentPercent !== null && f.status === "rolling_out" ? ` · at ${f.currentPercent}%${f.nextStepAt ? `, next step ${new Date(f.nextStepAt).toLocaleTimeString()}` : ""}` : "";
  return `${what}${f.audience ? `. ${f.audience}` : ""} · ${status}${at}`;
}

export function FlagsSection({ active, onCount }: { active: boolean; onCount?: (count: number | undefined) => void }) {
  const [data, setData] = useState<DesktopFlagsData | null>();
  const [loadError, setLoadError] = useState<string>();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string }>();

  const load = useCallback(async () => {
    const r = await desktopClient.getFlags().catch(() => ({ ok: false as const, error: undefined }));
    if (!r.ok) { setLoadError(flagsErrorText(r.error ?? "network")); setData(null); onCount?.(undefined); return; }
    setLoadError(undefined); setData(r.data); onCount?.(r.data.flags.length);
  }, [onCount]);
  useEffect(() => { if (active) void load(); }, [load, active]);
  // Nothing stale: while a change is moving on its own, re-read every 30 seconds and keep "in 12 min" current.
  const [now, setNow] = useState(() => new Date());
  const moving = !!data && anythingMoving(data.flags);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => { setNow(new Date()); if (moving) void load(); }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [active, moving, load]);

  async function submit(d: Draft) {
    const preset = PLAN_PRESETS.find(p => p.id === d.plan) ?? PLAN_PRESETS[0];
    setBusy(true); setMessage(undefined);
    try {
      const r = await desktopClient.requestFlagChange({
        flagKey: d.flagKey, environment: d.environment, enabled: d.enabled, reason: d.reason.trim(),
        ...(d.enabled ? { onVariant: d.onVariant, steps: preset.steps, stepMinutes: preset.stepMinutes, autoRevert: d.autoRevert, ...(audienceFromDraft(d.audience) ? { targeting: audienceFromDraft(d.audience) } : {}) } : {}),
        ...(d.scheduledFor ? { scheduledFor: new Date(d.scheduledFor).toISOString() } : {}),
      }).catch(() => ({ ok: false as const, error: undefined }));
      if (!r.ok) { setMessage({ tone: "error", text: flagsErrorText(r.error ?? "network") }); return; }
      setDraft(null);
      setMessage({ tone: "ok", text: `${d.flagKey} in ${d.environmentName}: ${flipLine(r.data)}. It is in the audit log and under Governed changes.` });
      await load();
    } finally { setBusy(false); }
  }

  async function stop(flip: DesktopFlagFlip) {
    setBusy(true); setMessage(undefined);
    try {
      const r = await desktopClient.cancelFlagChange(flip.id).catch(() => ({ ok: false as const, error: undefined }));
      setMessage(r.ok ? { tone: "ok", text: "Change stopped. Steps already out stay out; turn the flag off to take it back." } : { tone: "error", text: flagsErrorText(r.error ?? "network") });
      await load();
    } finally { setBusy(false); }
  }

  const cockpitLink = <button type="button" className="btn-secondary" onClick={() => void openCockpitPage("/control/flags")}>Create flags in the cockpit<ExternalLink aria-hidden="true" size={13}/></button>;

  if (loadError && !data) return <div role="alert" className="read-notice"><span aria-hidden="true" className="read-notice-dot" /><p>{loadError}</p>
    <button type="button" className="read-notice-retry" onClick={() => { setLoadError(undefined); setData(undefined); void load(); }}>Try again</button></div>;
  if (!data) return <p role="status" className="craft-loading">Loading flags…</p>;
  if (data.flags.length === 0) return <CraftEmpty figure="changes" title="No V19 flags yet" action={cockpitLink}>
    Create a flag in the cockpit and read it in your app with OpenFeature. Turning it on in an environment then happens here, under that environment&apos;s approvals and freezes.
  </CraftEmpty>;

  const ordered = sortByAttention(data.flags, now);
  const needYou = ordered.filter(x => x.attention.level === "act");
  const showFlag = (id: string) => { const el = document.getElementById(`flag-${id}`); el?.scrollIntoView({ block: "nearest", behavior: "smooth" }); el?.focus({ preventScroll: true }); };

  return <div className="space-y-3">
    {needYou.length > 0 && <section aria-label="Flags that need you" className="rounded-lg border border-white/15 p-3 text-xs">
      <p className="font-medium text-zinc-100"><span aria-hidden="true" className="delivery-pulse-dot" data-tone="amber"/>{needYou.length === 1 ? "1 flag needs you" : `${needYou.length} flags need you`}</p>
      <ul className="mt-1.5 space-y-1">{needYou.map(({ flag: f, attention }) => <li key={f.id} className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-zinc-300"><span className="font-mono text-zinc-100">{f.key}</span> · {attention.headline}</span>
        <button type="button" className="underline underline-offset-4 text-zinc-200" onClick={() => showFlag(f.id)}>Show</button>
      </li>)}</ul>
    </section>}
    {moving && <p role="status" className="text-xs text-zinc-500">Changes in flight update here on their own every 30 seconds.</p>}
    {message && <p role={message.tone === "error" ? "alert" : "status"} className={`text-xs ${message.tone === "error" ? "text-amber-300" : "text-emerald-300"}`}>{message.text}</p>}
    {!data.canChange && <p className="text-xs text-zinc-500">Owners, admins and operators whose session can deploy turn flags on or off.</p>}
    <ul className="space-y-2" aria-label="V19 flags">{ordered.map(({ flag: f, attention }) => <li key={f.id} id={`flag-${f.id}`} tabIndex={-1} data-attention={attention.level} className={`rounded-lg border p-3 text-xs outline-none focus-visible:ring-1 focus-visible:ring-white/40 ${attention.level === "act" ? "border-white/25" : "border-white/10"}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium text-zinc-100">{f.name} <code className="ml-1 text-zinc-400">{f.key}</code></span>
        <span className="text-zinc-500">{f.type}</span>
      </div>
      {attention.headline && <p className="mt-1 text-zinc-200"><span aria-hidden="true" className="delivery-pulse-dot" data-tone={LEVEL_TONE[attention.level]}/>{attention.headline}</p>}
      {f.description && <p className="mt-1 text-zinc-400">{f.description}</p>}
      <ul className="mt-2 space-y-1.5" aria-label={`${f.key} by environment`}>{f.environments.map(e => <li key={e.environmentId} className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-zinc-200"><span aria-hidden="true" className="delivery-pulse-dot" data-tone={e.state.enabled ? "green" : undefined}/>{e.environment} · {e.summary}
          {e.openFlip && <span className="block text-zinc-400">{flipLine(e.openFlip)}{e.openFlip.holdReason ? ` · ${e.openFlip.holdReason}` : ""}</span>}</span>
        {(() => { const steps = rolloutTrack(e); return steps.length > 1 || e.openFlip ? <RolloutTrack steps={steps} label={`${e.environment}: ${trackLabel(steps)}`} /> : null; })()}
        {data.canChange && <span className="flex gap-2">
          {e.openFlip && <button type="button" className="btn-secondary" disabled={busy} onClick={() => void stop(e.openFlip!)}>Stop</button>}
          {e.state.enabled
            ? <button type="button" className="btn-secondary" disabled={busy} onClick={() => setDraft({ flagKey: f.key, environment: e.slug, environmentName: e.environment, enabled: false, onVariant: f.defaultOnVariant, plan: "all", scheduledFor: "", autoRevert: true, reason: "", audience: EMPTY_AUDIENCE })}>Turn off…</button>
            : !e.openFlip && <button type="button" className="btn-secondary" disabled={busy} onClick={() => setDraft({ flagKey: f.key, environment: e.slug, environmentName: e.environment, enabled: true, onVariant: f.defaultOnVariant, plan: e.tier === "prod" ? "gradual" : "all", scheduledFor: "", autoRevert: true, reason: "", audience: EMPTY_AUDIENCE })}>Turn on…</button>}
          {e.state.enabled && !e.openFlip && <button type="button" className="btn-secondary" disabled={busy} onClick={() => setDraft({ flagKey: f.key, environment: e.slug, environmentName: e.environment, enabled: true, onVariant: e.state.onVariant, plan: "all", scheduledFor: "", autoRevert: true, reason: "", audience: audienceDraftOf(e.state.targeting) })}>Who gets it…</button>}
        </span>}
      </li>)}</ul>
      {draft?.flagKey === f.key && <form aria-label={`${draft.enabled ? "Turn on" : "Turn off"} ${f.key} in ${draft.environmentName}`} className="mt-3 grid gap-2 rounded-md border border-white/10 p-3 sm:grid-cols-2"
        onSubmit={event => { event.preventDefault(); void submit(draft); }}>
        <p className="font-medium text-zinc-100 sm:col-span-2">{draft.enabled ? "Turn on" : "Turn off"} {f.key} in {draft.environmentName}</p>
        {draft.enabled && <label className="text-zinc-400">Rollout<select className={`${input} mt-1 w-full`} value={draft.plan} onChange={event => setDraft({ ...draft, plan: event.target.value })}>
          {PLAN_PRESETS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select></label>}
        {draft.enabled && <details className="text-zinc-400 sm:col-span-2" open={!!audienceFromDraft(draft.audience)}>
          <summary className="cursor-pointer text-zinc-300">Who gets it: {audienceFromDraft(draft.audience) ? "a chosen audience" : "everyone"}</summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <label>Always for these keys<textarea className={`${input} mt-1 w-full`} rows={2} value={draft.audience.always} onChange={event => setDraft({ ...draft, audience: { ...draft.audience, always: event.target.value } })} placeholder="acct_internal, acct_beta" /></label>
            <label>Never for these keys<textarea className={`${input} mt-1 w-full`} rows={2} value={draft.audience.never} onChange={event => setDraft({ ...draft, audience: { ...draft.audience, never: event.target.value } })} placeholder="acct_big_bank" /></label>
            <label>Only where attribute<input className={`${input} mt-1 w-full`} value={draft.audience.attribute} onChange={event => setDraft({ ...draft, audience: { ...draft.audience, attribute: event.target.value } })} placeholder="plan" /></label>
            <label>Comparison<select className={`${input} mt-1 w-full`} value={draft.audience.op} onChange={event => setDraft({ ...draft, audience: { ...draft.audience, op: event.target.value as AudienceDraft["op"] } })}>{AUDIENCE_OPS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>
            <label className="sm:col-span-2">Values<input className={`${input} mt-1 w-full`} value={draft.audience.values} onChange={event => setDraft({ ...draft, audience: { ...draft.audience, values: event.target.value } })} placeholder="enterprise, pro" /></label>
            <p className="text-zinc-500 sm:col-span-2">Keys are the targetingKey your app sends. Never wins over Always; Always skips the rollout percentage; everyone else must match the attribute and then the rollout decides. The audience is part of what gets approved.</p>
          </div>
        </details>}
        <label className="text-zinc-400">When<input type="datetime-local" className={`${input} mt-1 w-full`} value={draft.scheduledFor} onChange={event => setDraft({ ...draft, scheduledFor: event.target.value })} /><span className="mt-1 block text-zinc-500">Leave empty for now.</span></label>
        {draft.enabled && <label className="flex items-center gap-2 text-zinc-300 sm:col-span-2"><input type="checkbox" checked={draft.autoRevert} onChange={event => setDraft({ ...draft, autoRevert: event.target.checked })} />Turn it back off on its own if V19 Watch sees a service in this environment start failing after the change, or your monitoring reports it unhealthy</label>}
        <label className="text-zinc-400 sm:col-span-2">Why (approvers and the audit log see this)<input className={`${input} mt-1 w-full`} value={draft.reason} maxLength={1000} onChange={event => setDraft({ ...draft, reason: event.target.value })}
          placeholder={draft.enabled ? "Launch the new checkout, ticket PAY-212" : "Checkout errors rising since the rollout"} /></label>
        <p className="text-zinc-500 sm:col-span-2">{draft.enabled ? "Each step passes this environment's freezes, change window and approval rule. One approval covers every step." : "Turning a flag off returns it to its earlier off state, so a freeze doesn't stop it; the approval rule still applies."}</p>
        <div className="flex justify-end gap-2 sm:col-span-2">
          <button type="button" className="btn-secondary" onClick={() => setDraft(null)}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={busy || draft.reason.trim().length < 10}>{busy ? "Sending…" : draft.scheduledFor ? "Schedule" : "Request change"}</button>
        </div>
      </form>}
      {f.recentFlips.some(x => !OPEN.includes(x.status)) && <details className="mt-2 text-zinc-400"><summary className="cursor-pointer">Recent changes</summary>
        <ul className="mt-1 space-y-1">{f.recentFlips.filter(x => !OPEN.includes(x.status)).map(x => <li key={x.id}>
          {new Date(x.createdAt).toLocaleString()} · {x.environment} · {flipLine(x)}{x.blockedReason ? ` (${flagsErrorText(x.blockedReason, x.blockedDetail ?? undefined)})` : ""}{x.revertedReason ? ` (${x.revertedReason})` : ""} · {x.reason}
        </li>)}</ul></details>}
    </li>)}</ul>
    <div>{cockpitLink}</div>
  </div>;
}
