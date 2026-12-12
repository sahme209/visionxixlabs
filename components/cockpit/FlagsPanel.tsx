"use client";
import { useCallback, useEffect, useState } from "react";
import { AUDIENCE_OPS, audienceDraftOf as draftOf, audienceFromDraft, EMPTY_AUDIENCE, FLAG_STATUS_LABEL, flagsErrorText, PLAN_PRESETS, type AudienceDraft } from "@/lib/flags/v19/flagsShared";
import { anythingMoving, rolloutTrack, sortByAttention, type AttentionLevel, type TrackStep } from "@/lib/flags/v19/flagAttention";

interface ServedState { enabled: boolean; onVariant: string; offVariant: string; rolloutPercent: number; targeting?: { include: string[]; exclude: string[]; rules: Array<{ attribute: string; op: AudienceDraft["op"]; values: string[] }> } | null }
interface Flip { id: string; environment: string; enabled: boolean; onVariant: string; offVariant: string; plan: string; steps: number[]; currentStep: number; status: string; currentPercent: number | null; completedAt: string | null; scheduledFor: string | null; nextStepAt: string | null; holdReason: string | null; blockedReason: string | null; blockedDetail: string | null; revertedReason: string | null; reason: string; createdAt: string; audience?: string | null }
interface EnvState { environmentId: string; environment: string; slug: string; tier: string; state: ServedState; summary: string; openFlip: Flip | null }
interface Flag { id: string; key: string; name: string; description: string; type: string; variants: Record<string, boolean | string | number>; defaultOnVariant: string; defaultOffVariant: string; environments: EnvState[]; recentFlips: Flip[] }
interface Data { canChange: boolean; flags: Flag[] }

type Draft = { flagKey: string; environment: string; enabled: boolean; onVariant: string; plan: string; scheduledFor: string; autoRevert: boolean; reason: string; audience: AudienceDraft };

async function post(body: Record<string, unknown>): Promise<{ ok: boolean; error?: string; detail?: string }> {
  const res = await fetch("/api/control/flags", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  return (res ? await res.json().catch(() => null) : null) ?? { ok: false, error: "network" };
}

function flipLine(f: Flip): string {
  const what = f.enabled ? `Turn on (${f.onVariant}), ${f.plan}` : `Turn off (${f.offVariant})`;
  const status = FLAG_STATUS_LABEL[f.status] ?? f.status;
  const at = f.status === "scheduled" && f.scheduledFor ? ` for ${new Date(f.scheduledFor).toLocaleString()}` : f.currentPercent !== null && f.status === "rolling_out" ? ` · at ${f.currentPercent}%${f.nextStepAt ? `, next step ${new Date(f.nextStepAt).toLocaleTimeString()}` : ""}` : "";
  return `${what}${f.audience ? `. ${f.audience}` : ""} · ${status}${at}`;
}

const LEVEL_TONE: Record<AttentionLevel, string | undefined> = { act: "amber", watch: "blue", calm: undefined };

/** The rollout as steps (10 → 50 → 100) with the one serving now lit. */
function RolloutTrack({ steps, label }: { steps: TrackStep[]; label: string }) {
  return <span role="img" aria-label={label} className="mt-1 inline-flex items-center gap-1">
    {steps.map((step, i) => <span key={i} className={`rounded px-1.5 py-0.5 font-mono text-xs tabular-nums ${step.state === "current" ? "bg-emerald-400/15 text-emerald-200 ring-1 ring-emerald-400/40" : step.state === "done" ? "text-zinc-300" : "text-zinc-500"}`}>{step.percent}%</span>)}
  </span>;
}
function trackLabel(steps: TrackStep[]): string {
  const cur = steps.find((x) => x.state === "current");
  if (steps.length === 1) return cur ? `Serving ${cur.percent}%` : `Next: ${steps[0].percent}%`;
  return `Rollout ${steps.map((x) => `${x.percent}%`).join(", ")}; ${cur ? `now at ${cur.percent}%` : "not started"}`;
}

async function fetchFlags(): Promise<Data | null> {
  const res = await fetch("/api/control/flags", { cache: "no-store" }).catch(() => null);
  const body = res ? await res.json().catch(() => null) as { ok?: boolean; data?: Data } | null : null;
  return body?.ok && body.data ? body.data : null;
}

export function FlagsPanel() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [newFlag, setNewFlag] = useState({ key: "", name: "", description: "" });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => fetchFlags().then((d) => { if (d) { setData(d); setError(undefined); } else setError("Flags could not be read."); }), []);
  useEffect(() => { void load(); }, [load]);
  // Nothing stale: while a change is moving on its own, re-read every 30 seconds and keep "in 12 min" current.
  const [now, setNow] = useState(() => new Date());
  const moving = !!data && anythingMoving(data.flags);
  useEffect(() => {
    const timer = window.setInterval(() => { setNow(new Date()); if (moving && document.visibilityState === "visible") void load(); }, 30_000);
    return () => window.clearInterval(timer);
  }, [moving, load]);

  async function run(body: Record<string, unknown>, after?: () => void) {
    setBusy(true);
    const r = await post(body);
    setBusy(false);
    if (!r.ok) { setError(flagsErrorText(r.error, r.detail)); return; }
    setError(undefined);
    after?.();
    await load();
  }

  if (error && !data) return <div role="alert" className="cockpit-notice mt-6"><p>{error}</p><button type="button" onClick={() => void load()} className="cockpit-btn cockpit-btn-sm">Try again</button></div>;
  if (!data) return <p role="status" className="cockpit-loading mt-6">Loading…</p>;

  const input = "rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100";
  const ordered = sortByAttention(data.flags, now);
  const needYou = ordered.filter((x) => x.attention.level === "act");
  const showFlag = (id: string) => { const el = document.getElementById(`flag-${id}`); el?.scrollIntoView({ block: "nearest", behavior: "smooth" }); el?.focus({ preventScroll: true }); };
  return (
    <section className="mt-6">
      {needYou.length > 0 && (
        <div role="region" aria-label="Flags that need you" className="cockpit-notice mb-4">
          <div className="flex-1">
            <p className="font-medium">{needYou.length === 1 ? "1 flag needs you" : `${needYou.length} flags need you`}</p>
            <ul className="mt-1 space-y-1 text-xs text-zinc-300">{needYou.map(({ flag: f, attention }) => (
              <li key={f.id}><code className="text-zinc-100">{f.key}</code> · {attention.headline} <button type="button" className="ml-1 underline underline-offset-2" onClick={() => showFlag(f.id)}>Show</button></li>
            ))}</ul>
          </div>
        </div>
      )}
      {moving && <p role="status" className="mb-3 text-xs text-zinc-500">Changes in flight update here on their own every 30 seconds.</p>}
      {error && <div role="alert" className="cockpit-notice mb-4" data-tone="red"><p>{error}</p></div>}
      {data.canChange && (
        <div className="mb-4">
          {!creating ? <button type="button" className="cockpit-btn cockpit-btn-primary" onClick={() => setCreating(true)}>New flag</button> : (
            <form className="cockpit-card grid gap-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void run({ action: "create", ...newFlag, type: "boolean" }, () => { setCreating(false); setNewFlag({ key: "", name: "", description: "" }); }); }}>
              <label className="text-xs text-zinc-400">Key used in code<input className={`${input} mt-1 w-full font-mono`} value={newFlag.key} onChange={(e) => setNewFlag({ ...newFlag, key: e.target.value.toLowerCase() })} placeholder="new-checkout" required /></label>
              <label className="text-xs text-zinc-400">Name<input className={`${input} mt-1 w-full`} value={newFlag.name} onChange={(e) => setNewFlag({ ...newFlag, name: e.target.value })} placeholder="New checkout page" required /></label>
              <label className="text-xs text-zinc-400">What it controls<input className={`${input} mt-1 w-full`} value={newFlag.description} onChange={(e) => setNewFlag({ ...newFlag, description: e.target.value })} placeholder="Optional" /></label>
              <p className="text-xs text-zinc-500 sm:col-span-2">An on/off flag. It starts off in every environment; turning it on is a governed change.</p>
              <div className="flex justify-end gap-2"><button type="button" className="cockpit-btn" onClick={() => setCreating(false)}>Cancel</button><button type="submit" disabled={busy} className="cockpit-btn cockpit-btn-primary">Create flag</button></div>
            </form>
          )}
        </div>
      )}
      {data.flags.length === 0 ? (
        <div className="cockpit-empty"><p className="cockpit-empty-title">No V19 flags yet</p><p className="cockpit-empty-text">Create a flag, read it in your app with OpenFeature, and turn it on step by step under your environment&apos;s approvals and freezes.</p></div>
      ) : (
        <ul className="space-y-3">
          {ordered.map(({ flag: f, attention }) => (
            <li key={f.id} id={`flag-${f.id}`} tabIndex={-1} data-attention={attention.level} className={`rounded-xl border p-4 outline-none focus-visible:ring-1 focus-visible:ring-white/40 ${attention.level === "act" ? "border-white/25" : "border-white/10"}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium">{f.name} <code className="ml-1 text-xs text-zinc-400">{f.key}</code></span>
                <span className="text-xs text-zinc-500">{f.type}</span>
              </div>
              {attention.headline && <p className="mt-1 text-sm text-zinc-200"><i aria-hidden="true" className="cockpit-state-dot" data-tone={LEVEL_TONE[attention.level]} />{attention.headline}</p>}
              {f.description && <p className="mt-1 text-xs text-zinc-400">{f.description}</p>}
              <table className="mt-3 w-full text-left text-sm">
                <thead className="text-xs text-zinc-500"><tr><th className="py-1 font-normal">Environment</th><th className="py-1 font-normal">Serving now</th><th className="py-1 font-normal">Change in flight</th><th className="py-1"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {f.environments.map((e) => (
                    <tr key={e.environmentId} className="border-t border-white/5 align-top">
                      <td className="py-2 pr-3">{e.environment}{e.tier === "prod" && <span className="ml-1 text-xs text-zinc-500">production</span>}</td>
                      <td className="py-2 pr-3"><i aria-hidden="true" className="cockpit-state-dot" data-tone={e.state.enabled ? "green" : undefined} data-tip={e.state.enabled ? "On in this environment" : "Off in this environment"} />{e.summary}</td>
                      <td className="py-2 pr-3 text-xs text-zinc-300">{e.openFlip ? <>{flipLine(e.openFlip)}{e.openFlip.holdReason && <span className="block text-zinc-500">{e.openFlip.holdReason}</span>}<span className="block">{(() => { const steps = rolloutTrack(e); return <RolloutTrack steps={steps} label={`${e.environment}: ${trackLabel(steps)}`} />; })()}</span></> : <span className="text-zinc-500">None</span>}</td>
                      <td className="py-2 text-right">
                        {data.canChange && (
                          <div className="flex justify-end gap-2">
                            {e.openFlip && <button type="button" disabled={busy} className="cockpit-btn cockpit-btn-sm" onClick={() => void run({ action: "cancel", flipId: e.openFlip!.id })}>Stop</button>}
                            {e.state.enabled
                              ? <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => setDraft({ flagKey: f.key, environment: e.slug, enabled: false, onVariant: f.defaultOnVariant, plan: "all", scheduledFor: "", autoRevert: true, reason: "", audience: EMPTY_AUDIENCE })}>Turn off…</button>
                              : !e.openFlip && <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => setDraft({ flagKey: f.key, environment: e.slug, enabled: true, onVariant: f.defaultOnVariant, plan: e.tier === "prod" ? "gradual" : "all", scheduledFor: "", autoRevert: true, reason: "", audience: EMPTY_AUDIENCE })}>Turn on…</button>}
                            {e.state.enabled && !e.openFlip && <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => setDraft({ flagKey: f.key, environment: e.slug, enabled: true, onVariant: e.state.onVariant, plan: "all", scheduledFor: "", autoRevert: true, reason: "", audience: draftOf(e.state.targeting) })}>Who gets it…</button>}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {draft?.flagKey === f.key && (
                <form className="mt-3 grid gap-3 rounded-lg border border-white/10 p-3 sm:grid-cols-2" onSubmit={(ev) => {
                  ev.preventDefault();
                  const preset = PLAN_PRESETS.find((p) => p.id === draft.plan) ?? PLAN_PRESETS[0];
                  void run({ action: "flip", flagKey: draft.flagKey, environment: draft.environment, enabled: draft.enabled, ...(draft.enabled ? { onVariant: draft.onVariant, steps: preset.steps, stepMinutes: preset.stepMinutes, autoRevert: draft.autoRevert, ...(audienceFromDraft(draft.audience) ? { targeting: audienceFromDraft(draft.audience) } : {}) } : {}), ...(draft.scheduledFor ? { scheduledFor: new Date(draft.scheduledFor).toISOString() } : {}), reason: draft.reason }, () => setDraft(null));
                }}>
                  <p className="text-sm font-medium sm:col-span-2">{draft.enabled ? "Turn on" : "Turn off"} {f.key} in {f.environments.find((x) => x.slug === draft.environment)?.environment}</p>
                  {draft.enabled && (
                    <label className="text-xs text-zinc-400">Rollout<select className={`${input} mt-1 w-full`} value={draft.plan} onChange={(ev) => setDraft({ ...draft, plan: ev.target.value })}>
                      {PLAN_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                    </select></label>
                  )}
                  {draft.enabled && (
                    <details className="text-xs text-zinc-400 sm:col-span-2" open={!!audienceFromDraft(draft.audience)}>
                      <summary className="cursor-pointer text-zinc-300">Who gets it: {audienceFromDraft(draft.audience) ? "a chosen audience" : "everyone"}</summary>
                      <div className="mt-2 grid gap-3 sm:grid-cols-2">
                        <label>Always for these keys<textarea className={`${input} mt-1 w-full`} rows={2} value={draft.audience.always} onChange={(ev) => setDraft({ ...draft, audience: { ...draft.audience, always: ev.target.value } })} placeholder="acct_internal, acct_beta" /></label>
                        <label>Never for these keys<textarea className={`${input} mt-1 w-full`} rows={2} value={draft.audience.never} onChange={(ev) => setDraft({ ...draft, audience: { ...draft.audience, never: ev.target.value } })} placeholder="acct_big_bank" /></label>
                        <div className="sm:col-span-2 grid gap-2 sm:grid-cols-3">
                          <label>Only where attribute<input className={`${input} mt-1 w-full`} value={draft.audience.attribute} onChange={(ev) => setDraft({ ...draft, audience: { ...draft.audience, attribute: ev.target.value } })} placeholder="plan" /></label>
                          <label>Comparison<select className={`${input} mt-1 w-full`} value={draft.audience.op} onChange={(ev) => setDraft({ ...draft, audience: { ...draft.audience, op: ev.target.value as AudienceDraft["op"] } })}>{AUDIENCE_OPS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>
                          <label>Values<input className={`${input} mt-1 w-full`} value={draft.audience.values} onChange={(ev) => setDraft({ ...draft, audience: { ...draft.audience, values: ev.target.value } })} placeholder="enterprise, pro" /></label>
                        </div>
                        <p className="text-zinc-500 sm:col-span-2">Keys are the targetingKey your app sends. Never wins over Always; Always skips the rollout percentage; everyone else must match the attribute and then the rollout decides. The audience is part of what gets approved.</p>
                      </div>
                    </details>
                  )}
                  <label className="text-xs text-zinc-400">When<input type="datetime-local" className={`${input} mt-1 w-full`} value={draft.scheduledFor} onChange={(ev) => setDraft({ ...draft, scheduledFor: ev.target.value })} /><span className="mt-1 block text-zinc-500">Leave empty for now.</span></label>
                  {draft.enabled && <label className="flex items-center gap-2 text-xs text-zinc-300 sm:col-span-2"><input type="checkbox" checked={draft.autoRevert} onChange={(ev) => setDraft({ ...draft, autoRevert: ev.target.checked })} />Turn it back off on its own if V19 Watch sees a service in this environment start failing after the change, or your monitoring reports it unhealthy</label>}
                  <label className="text-xs text-zinc-400 sm:col-span-2">Why (approvers and the audit log see this)<input className={`${input} mt-1 w-full`} value={draft.reason} onChange={(ev) => setDraft({ ...draft, reason: ev.target.value })} minLength={10} required placeholder={draft.enabled ? "Launch the new checkout, ticket PAY-212" : "Checkout errors rising since the rollout"} /></label>
                  <p className="text-xs text-zinc-500 sm:col-span-2">{draft.enabled ? "Each step passes this environment's freezes, change window and approval rule. One approval covers every step." : "Turning a flag off returns it to its earlier off state, so a freeze doesn't stop it; the approval rule still applies."}</p>
                  <div className="flex justify-end gap-2 sm:col-span-2"><button type="button" className="cockpit-btn" onClick={() => setDraft(null)}>Cancel</button><button type="submit" disabled={busy} className="cockpit-btn cockpit-btn-primary">{draft.scheduledFor ? "Schedule" : "Request change"}</button></div>
                </form>
              )}
              {f.recentFlips.some((x) => !["scheduled", "awaiting_approval", "rolling_out"].includes(x.status)) && (
                <details className="mt-3 text-xs text-zinc-400">
                  <summary className="cursor-pointer">Recent changes</summary>
                  <ul className="mt-2 space-y-1">
                    {f.recentFlips.filter((x) => !["scheduled", "awaiting_approval", "rolling_out"].includes(x.status)).map((x) => (
                      <li key={x.id}>{new Date(x.createdAt).toLocaleString()} · {x.environment} · {flipLine(x)}{x.blockedReason ? ` (${flagsErrorText(x.blockedReason, x.blockedDetail ?? undefined)})` : ""}{x.revertedReason ? ` (${x.revertedReason})` : ""} · {x.reason}</li>
                    ))}
                  </ul>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
