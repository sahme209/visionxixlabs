"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { SectionTabs } from "@/components/cockpit/SectionTabs";
import { COVER_HOURS_CHOICES, ON_CALL_ERRORS, SEVERITIES, SHIFT_HOURS_CHOICES, describeShiftLength, describeStepDelay, formatCountdown, formatOnCallWindow, nextStepWords, pageStatusLabel, scheduleStrip, severityLabel } from "@/lib/onCall/onCallPresentation";

type Member = { id: string; name: string; email: string };
type Shift = { userId: string; from: string; until: string };
type Schedule = {
  id: string; name: string; timeZone: string; rotationStartAt: string; shiftHours: number; participantUserIds: string[];
  now: { userId: string | null; source: string; from: string | null; until: string | null }; next: Shift[];
  rotation?: { userId: string | null; from: string | null; until: string | null } | null; canCover?: boolean;
  overrides: Array<{ id: string; userId: string; startsAt: string; endsAt: string; canRelease?: boolean }>;
};
type Target = { kind: "schedule" | "user"; id: string };
type Step = { afterMinutes: number; target: Target; also?: Target[] };
type Policy = { id: string; name: string; severities: string[]; repeatTimes: number; steps: Step[] };
type Page = {
  id: string; status: string; stepIndex: number; triggeredAt: string; nextEscalationAt: string | null; currentUserIds: string[];
  nextStep?: { at: string | null; userId: string | null; userIds?: string[]; scheduleName: string | null } | null;
  acknowledgedByUserId: string | null; acknowledgedAt: string | null; resolvedAt: string | null; canAcknowledge: boolean; canEscalate?: boolean; canReassign?: boolean;
  incident: { id: string; title: string; severity: string; status: string; summary: string | null; externalUrl: string | null } | null;
  cause: { label: string; pullRequestUrl?: string | null; workflowUrl?: string | null } | null;
  events: Array<{ kind: string; userIds: string[]; channel: string | null; detail: string | null; at: string }>;
};
type NoiseCounts = { pages: number; answered: number; closedUnanswered: number; open: number; escalated: number; medianMinutesToAnswer: number | null };
type Noise = { days: number; total: NoiseCounts; sources: Array<NoiseCounts & { source: string; label: string; noisy: boolean; advice?: Array<{ text: string; href: string }> }>; repeats: Array<{ title: string; source: string; pages: number; answered: number }>; line: string };
type CoverageGap = { kind: "no_policy" | "nobody" | "late"; from: string; until: string; lateMinutes: number | null; formerMemberIds: string[] };
type Coverage = { days: number; clear: boolean; line: string; bySeverity: Array<{ severities: string[]; policyName: string | null; nobodyHours: number; lateHours: number; gaps: CoverageGap[] }> };
type Data = { canManage: boolean; me: string; pagingEnabled: boolean; now: string; members: Member[]; schedules: Schedule[]; policies: Policy[]; pages: Page[]; myPages: Page[]; noise?: Noise | null; coverage?: Coverage | null };

const errorText = (code?: string) => ON_CALL_ERRORS[code ?? ""] ?? "That didn't save. Try again.";

async function post(body: Record<string, unknown>): Promise<string | null> {
  const res = await fetch("/api/control/on-call", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const json = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
  return res?.ok && json?.ok ? null : errorText(json?.error);
}

const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const EVENT_WORDS: Record<string, string> = { triggered: "Page started", notified: "Paged", escalated: "Escalated", nobody_on_call: "Nobody on call", acknowledged: "Acknowledged", reassigned: "Handed to", resolved: "Closed" };

export function OnCallPanel({ initialPageId, initialTab }: { initialPageId?: string; initialTab?: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(async () => {
    const res = await fetch("/api/control/on-call", { cache: "no-store" }).catch(() => null);
    const json = res ? await res.json().catch(() => null) as { ok?: boolean; data?: Data; error?: string } | null : null;
    if (json?.ok && json.data) { setData(json.data); setError(null); } else setError(errorText(json?.error) === "That didn't save. Try again." ? "On-call couldn't be loaded. Refresh to try again." : errorText(json?.error));
  }, []);
  useEffect(() => { void load(); const t = setInterval(() => void load(), 30_000); return () => clearInterval(t); }, [load]);

  const name = useCallback((id: string | null | undefined) => (id ? data?.members.find((m) => m.id === id)?.name ?? "A former member" : "Nobody"), [data]);
  const after = async (message: string | null, success: string) => { setNotice(message ?? success); await load(); };

  if (error && !data) return <div role="alert" className="cockpit-notice mt-6"><p>{error}</p><button type="button" onClick={() => void load()} className="cockpit-btn cockpit-btn-sm">Try again</button></div>;
  if (!data) return <p role="status" className="cockpit-loading mt-6">Loading on-call…</p>;

  const open = data.pages.filter((p) => p.status !== "resolved");
  const items = [
    { id: "now", label: "Now", count: open.filter((p) => p.status === "triggered").length, tone: "red" as const, content: <NowSection data={data} name={name} onDone={after} initialPageId={initialPageId} /> },
    { id: "schedules", label: "Schedules", content: <SchedulesSection data={data} name={name} onDone={after} /> },
    { id: "escalation", label: "Escalation", content: <EscalationSection data={data} name={name} onDone={after} /> },
    { id: "history", label: "History", content: <PageList pages={data.pages.filter((p) => p.status === "resolved")} members={data.members} me={data.me} name={name} empty="No closed pages yet." onDone={after} /> },
    { id: "noise", label: "Noise", content: <NoiseSection noise={data.noise} /> },
  ];
  return (
    <div className="mt-6">
      {!data.pagingEnabled && <p className="mb-4 rounded-md border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-zinc-300">Paging is switched off on this server. Schedules and escalation still save; nobody is paged until it's switched back on.</p>}
      {notice && <p role="status" className="mb-4 text-sm text-zinc-300">{notice}</p>}
      <SectionTabs label="On-call sections" items={items} initialId={initialPageId ? "now" : initialTab} />
    </div>
  );
}

const SOURCE_LABELS: Record<string, string> = { production_guard: "Production guard", failed_deployment: "Failed deployments", v19_batch: "V19 Batch", v19_hosting: "V19 Hosting", v19_watch: "V19 Watch", batch_scheduler: "Other batch schedulers", reported: "Reported by a person" };

/** Alert noise over the last 30 days, every incident source: what paged, what was answered, what closed on its own. */
function NoiseSection({ noise }: { noise: Noise | null | undefined }) {
  if (!noise) return <p role="status" className="mt-2 text-sm text-zinc-400">The noise report couldn't be read just now. The pages above are unaffected; refresh to try again.</p>;
  return (
    <div className="space-y-6">
      <section aria-labelledby="oncall-noise">
        <h2 id="oncall-noise" className="text-sm font-medium text-zinc-100">Pages in the last {noise.days} days</h2>
        <p className="mt-2 max-w-3xl text-sm text-zinc-300">{noise.line}</p>
        <p className="mt-1 max-w-3xl text-xs text-zinc-500">A page that closed on its own before anyone answered means the signal cleared by itself. A source where that is most pages is worth a look: either the alert is too tight or nobody was really on call. This report only describes; it never mutes or changes a policy.</p>
      </section>
      {noise.sources.length > 0 && (
        <section aria-labelledby="oncall-noise-sources">
          <h3 id="oncall-noise-sources" className="text-xs font-medium uppercase tracking-wide text-zinc-400">By where the incident came from</h3>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="text-xs text-zinc-400">
                <tr><th scope="col" className="py-2 pr-4 font-normal">Source</th><th scope="col" className="py-2 pr-4 font-normal">Pages</th><th scope="col" className="py-2 pr-4 font-normal">Answered</th><th scope="col" className="py-2 pr-4 font-normal">Closed unanswered</th><th scope="col" className="py-2 pr-4 font-normal">Escalated</th><th scope="col" className="py-2 font-normal">Median time to answer</th></tr>
              </thead>
              <tbody className="tabular-nums text-zinc-200">
                {noise.sources.map((s) => (
                  <tr key={s.source} className="border-t border-white/10">
                    <th scope="row" className="py-2 pr-4 font-normal">{s.label}{s.noisy && <span className="ml-2 rounded border border-white/15 px-1.5 py-0.5 text-xs text-zinc-300">mostly unanswered</span>}</th>
                    <td className="py-2 pr-4">{s.pages}</td><td className="py-2 pr-4">{s.answered}</td><td className="py-2 pr-4">{s.closedUnanswered}</td><td className="py-2 pr-4">{s.escalated}</td>
                    <td className="py-2">{s.medianMinutesToAnswer === null ? "—" : `${s.medianMinutesToAnswer} min`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {noise.sources.some((s) => s.advice?.length) && (
        <section aria-labelledby="oncall-noise-advice">
          <h3 id="oncall-noise-advice" className="text-xs font-medium uppercase tracking-wide text-zinc-400">Worth a look</h3>
          <ul className="mt-2 space-y-2 text-sm">
            {noise.sources.flatMap((s) => (s.advice ?? []).map((a, i) => (
              <li key={`${s.source}:${i}`} className="rounded-md border border-white/10 px-3 py-2">
                <p className="text-xs text-zinc-400">{s.label}</p>
                <p className="mt-0.5 text-zinc-200">{a.text}</p>
                <Link href={a.href} className="mt-1 inline-block text-xs text-zinc-300 underline underline-offset-2 hover:text-zinc-100">Open</Link>
              </li>
            )))}
          </ul>
          <p className="mt-2 text-xs text-zinc-500">Suggestions only, from what the pages show. V19 changes nothing until you do.</p>
        </section>
      )}
      {noise.repeats.length > 0 && (
        <section aria-labelledby="oncall-noise-repeats">
          <h3 id="oncall-noise-repeats" className="text-xs font-medium uppercase tracking-wide text-zinc-400">Paged again and again</h3>
          <ul className="mt-2 space-y-2 text-sm">
            {noise.repeats.map((r) => (
              <li key={`${r.source}:${r.title}`} className="rounded-md border border-white/10 px-3 py-2">
                <p className="text-zinc-100">{r.title}</p>
                <p className="mt-0.5 text-xs text-zinc-400">{SOURCE_LABELS[r.source] ?? r.source} · paged {r.pages} times · answered {r.answered}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

type Named = { name: (id: string | null | undefined) => string; onDone: (message: string | null, success: string) => Promise<void> };

function NowSection({ data, name, onDone, initialPageId }: Named & { data: Data; initialPageId?: string }) {
  const open = data.pages.filter((p) => p.status !== "resolved");
  return (
    <div className="space-y-8">
      <section aria-labelledby="oncall-now">
        <h2 id="oncall-now" className="text-sm font-medium text-zinc-100">On call now</h2>
        {data.schedules.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-400">No schedules yet. {data.canManage ? "Add one under Schedules, then an escalation policy that pages it." : "An owner or admin sets them up."}</p>
        ) : (
          <ul className="mt-3 grid gap-3 lg:grid-cols-2">
            {data.schedules.map((s) => <li key={s.id}><ScheduleCard data={data} schedule={s} name={name} onDone={onDone} /></li>)}
          </ul>
        )}
      </section>
      <section aria-labelledby="oncall-open">
        <h2 id="oncall-open" className="text-sm font-medium text-zinc-100">Open pages</h2>
        <PageList pages={open} members={data.members} me={data.me} name={name} onDone={onDone} highlight={initialPageId} empty={data.policies.length ? "Nothing is paging right now. When a deployment incident opens in Tickets at a severity a policy covers, the person on call is paged here, in the desktop app and by email." : "No escalation policy yet, so incidents don't page anyone. Add one under Escalation."} />
      </section>
    </div>
  );
}

function PageList({ pages, members, me, name, onDone, empty, highlight }: Named & { pages: Page[]; members: Member[]; me: string; empty: string; highlight?: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const now = useTicking(pages.some((p) => p.status === "triggered"));
  if (!pages.length) return <p className="mt-2 text-sm text-zinc-400">{empty}</p>;
  return (
    <ul className="mt-3 space-y-3">
      {pages.map((p) => (
        <li key={p.id} id={`page-${p.id}`} className={`rounded-lg border px-4 py-3 ${highlight === p.id ? "border-white/40" : "border-white/10"}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm text-zinc-100">{p.incident?.title ?? "Incident removed"}</p>
              <p className="mt-1 text-xs text-zinc-400">{severityLabel(p.incident?.severity)} · {pageStatusLabel(p.status)}{p.status === "triggered" ? ` · paging ${p.currentUserIds.map(name).join(", ") || "nobody"}` : ""}{p.acknowledgedByUserId ? ` · acknowledged by ${name(p.acknowledgedByUserId)}` : ""}</p>
              <p className="mt-1 text-xs text-zinc-400">Linked change: {p.cause?.label ?? "not recorded for this incident"}
                {p.cause?.pullRequestUrl && <> · <a className="underline hover:text-zinc-200" href={p.cause.pullRequestUrl} target="_blank" rel="noreferrer">pull request</a></>}
                {p.cause?.workflowUrl && <> · <a className="underline hover:text-zinc-200" href={p.cause.workflowUrl} target="_blank" rel="noreferrer">workflow run</a></>}
              </p>
              {p.status === "triggered" && <p className="mt-1 text-xs tabular-nums text-zinc-300">{nextStepWords(p, name, now)}</p>}
            </div>
            <div className="flex shrink-0 gap-2">
              {p.canAcknowledge && <button type="button" disabled={busy === p.id} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm disabled:opacity-50" onClick={async () => { setBusy(p.id); await onDone(await post({ action: "acknowledge", pageId: p.id }), "Acknowledged. The page stops escalating."); setBusy(null); }}>Acknowledge</button>}
              {p.canEscalate && <button type="button" disabled={busy === p.id} className="cockpit-btn cockpit-btn-sm disabled:opacity-50" onClick={async () => { setBusy(p.id); await onDone(await post({ action: "escalate_now", pageId: p.id }), "Sent on to the next step. It keeps paging until someone acknowledges."); setBusy(null); }}>Escalate now</button>}
              {p.canReassign && <select aria-label={`Hand the page for ${p.incident?.title ?? "this incident"} to someone`} disabled={busy === p.id} value="" className="rounded-md border border-white/10 bg-black px-2 py-1 text-xs text-zinc-100 disabled:opacity-50" onChange={async (e) => { const to = e.target.value; if (!to) return; setBusy(p.id); await onDone(await post({ action: "reassign", pageId: p.id, toUserId: to }), `Handed to ${name(to)}, who is being paged now.`); setBusy(null); }}>
                <option value="">Hand to…</option>
                {members.filter((m) => !(p.currentUserIds.length === 1 && p.currentUserIds[0] === m.id) && m.id !== me).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>}
              <Link href="/control/tickets" className="cockpit-btn cockpit-btn-sm">Open in Tickets</Link>
            </div>
          </div>
          <details className="mt-2 text-xs text-zinc-400">
            <summary className="cursor-pointer text-zinc-300">Timeline</summary>
            <ol className="mt-2 space-y-1 border-l border-white/10 pl-3">
              {p.events.map((e, i) => <li key={i}><span className="text-zinc-300">{EVENT_WORDS[e.kind] ?? e.kind}</span>{e.userIds.length ? ` · ${e.userIds.map(name).join(", ")}` : ""}{e.detail ? ` · ${e.detail}` : ""} · {formatOnCallWindow(e.at)}</li>)}
            </ol>
          </details>
        </li>
      ))}
    </ul>
  );
}

/** Re-renders every second while `active`, so countdowns move without a reload. */
function useTicking(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

/** Who holds which hours for the next 3 or 7 days, with covers laid on top. Same picture as the desktop app. */
function ShiftStrip({ schedule: s, data, name }: { schedule: Schedule; data: Data; name: Named["name"] }) {
  const { hours, rotation, covering } = scheduleStrip(s, data.now);
  const first = (id: string | null) => name(id).split(" ")[0];
  const when = (iso: string) => formatOnCallWindow(iso, s.timeZone);
  const label = `Next ${hours / 24} days: ${rotation.map((r) => `${name(r.userId)} from ${when(r.from)}`).join("; ") || "no shifts"}${covering.length ? `; covers: ${covering.map((c) => `${name(c.userId)} from ${when(c.from)} to ${when(c.until)}`).join("; ")}` : ""}`;
  return (
    <div className="mt-3">
      <div role="img" aria-label={label} className="relative h-6 overflow-hidden rounded-md bg-white/[0.04]">
        {rotation.map((seg) => (
          <span key={`r-${seg.from}`} title={`${name(seg.userId)} · ${when(seg.from)} to ${when(seg.until)}`} style={{ left: `${seg.left}%`, width: `${seg.width}%` }}
            className={`absolute inset-y-[3px] flex items-center overflow-hidden whitespace-nowrap rounded border-r-2 border-black px-1.5 text-xs text-zinc-100 ${seg.userId === data.me ? "bg-sky-400/35" : "bg-white/[0.14]"}`}>{seg.width > 9 ? first(seg.userId) : ""}</span>
        ))}
        {covering.map((seg) => (
          <span key={`c-${seg.id ?? seg.from}`} title={`${name(seg.userId)} covers · ${when(seg.from)} to ${when(seg.until)}`} style={{ left: `${seg.left}%`, width: `${Math.max(seg.width, 0.8)}%`, backgroundImage: "repeating-linear-gradient(135deg, rgba(255,255,255,.16) 0 4px, transparent 4px 8px)" }}
            className={`absolute inset-y-0 z-[1] flex items-center overflow-hidden whitespace-nowrap rounded border bg-zinc-900 px-1.5 text-xs text-zinc-100 ${seg.userId === data.me ? "border-sky-400" : "border-zinc-400"}`}>{seg.width > 9 ? first(seg.userId) : ""}</span>
        ))}
        <i aria-hidden="true" className="absolute inset-y-0 left-0 z-[2] w-0.5 bg-zinc-100" />
      </div>
      <p aria-hidden="true" className="mt-1 flex justify-between text-xs text-zinc-500"><span>Now</span><span>{hours === 72 ? "In 3 days" : "In 7 days"}</span></p>
    </div>
  );
}

/** One schedule on the Now tab: who holds it, the strip, and covering it yourself or handing it back. */
function ScheduleCard({ data, schedule: s, name, onDone }: Named & { data: Data; schedule: Schedule }) {
  const [busy, setBusy] = useState(false);
  const imOn = s.now.userId === data.me;
  const myCover = s.overrides.find((o) => o.userId === data.me && o.canRelease !== false && Date.parse(o.startsAt) <= Date.parse(data.now));
  const myNext = s.next.find((n) => n.userId === data.me);
  const canCover = s.canCover !== false && !imOn && s.now.source !== "nobody";
  const act = async (body: Record<string, unknown>, success: string) => { setBusy(true); await onDone(await post(body), success); setBusy(false); };
  const cover = (endsAt: string, words: string) => act({ action: "cover", scheduleId: s.id, endsAt }, `You're on call for ${s.name} ${words}.${s.now.userId ? ` ${name(s.now.userId)} won't be paged until then.` : ""}`);
  const plus = (h: number) => new Date(Date.parse(data.now) + h * 3_600_000).toISOString();
  return (
    <div className={`rounded-lg border px-4 py-3 ${imOn ? "border-white/30" : "border-white/10"}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs text-zinc-400">{s.name}</p>
          <p className="mt-1 text-base text-zinc-100">{s.now.userId ? name(s.now.userId) : s.now.source === "not_started" ? "Rotation hasn't started" : "Nobody"}{imOn && <span className="ml-2 text-xs text-zinc-400">(you)</span>}</p>
          <p className="mt-1 text-xs text-zinc-500">{s.now.source === "override" ? "Covering" : s.now.source === "rotation" ? "On rotation" : ""}{s.now.until ? ` · until ${formatOnCallWindow(s.now.until, s.timeZone)}` : ""}</p>
          {!imOn && myNext && <p className="mt-1 text-xs text-zinc-400">Your next shift starts in {formatCountdown(Date.parse(myNext.from) - Date.parse(data.now))}</p>}
        </div>
        {myCover && <button type="button" disabled={busy} className="cockpit-btn cockpit-btn-sm disabled:opacity-50" onClick={() => act({ action: "release_cover", id: myCover.id }, "Handed back. The rotation has the shift again.")}>Hand back</button>}
      </div>
      <ShiftStrip schedule={s} data={data} name={name} />
      {canCover && (
        <div role="group" aria-label={`Cover ${s.name} yourself`} className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-zinc-400">
          <span className="mr-1">I&apos;ll cover</span>
          {COVER_HOURS_CHOICES.map((h) => <button key={h} type="button" disabled={busy} className="cockpit-btn cockpit-btn-sm disabled:opacity-50" onClick={() => cover(plus(h), `for the next ${h} h`)}>{h} h</button>)}
          {s.now.until && <button type="button" disabled={busy} className="cockpit-btn cockpit-btn-sm disabled:opacity-50" onClick={() => cover(s.now.until!, `until ${formatOnCallWindow(s.now.until!, s.timeZone)}`)}>Rest of shift</button>}
        </div>
      )}
    </div>
  );
}

function PeoplePicker({ members, value, onChange }: { members: Member[]; value: string[]; onChange: (ids: string[]) => void }) {
  const add = members.filter((m) => value[value.length - 1] !== m.id);
  return (
    <div className="text-xs text-zinc-400">
      <p>Rotation order</p>
      <ol className="mt-1 space-y-1">
        {value.map((id, i) => (
          <li key={`${id}-${i}`} className="flex items-center gap-2 text-sm text-zinc-200">
            <span className="w-5 text-right text-xs text-zinc-500">{i + 1}.</span>{members.find((m) => m.id === id)?.name ?? "A former member"}
            <button type="button" className="text-xs text-zinc-400 hover:text-zinc-100" disabled={i === 0} onClick={() => { const next = [...value]; [next[i - 1], next[i]] = [next[i], next[i - 1]]; onChange(next); }} aria-label="Move up">↑</button>
            <button type="button" className="text-xs text-zinc-400 hover:text-zinc-100" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label="Remove">Remove</button>
          </li>
        ))}
      </ol>
      <select className="mt-2 rounded-md border border-white/10 bg-black px-2 py-1 text-sm text-zinc-100" value="" onChange={(e) => { if (e.target.value) onChange([...value, e.target.value]); }} aria-label="Add a person to the rotation">
        <option value="">Add a person…</option>
        {add.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.email})</option>)}
      </select>
    </div>
  );
}

const TIME_ZONES = (() => { try { return (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? ["UTC"]; } catch { return ["UTC"]; } })();

function ScheduleForm({ data, initial, onDone, onCancel }: { data: Data; initial?: Schedule; onDone: Named["onDone"]; onCancel?: () => void }) {
  const defaultStart = useMemo(() => { const d = new Date(); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); d.setHours(9, 0, 0, 0); return d; }, []);
  const [nameValue, setName] = useState(initial?.name ?? "");
  const [timeZone, setTimeZone] = useState(initial?.timeZone ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"));
  const [start, setStart] = useState(localInput(initial ? new Date(initial.rotationStartAt) : defaultStart));
  const [shiftHours, setShiftHours] = useState(initial?.shiftHours ?? 168);
  const [people, setPeople] = useState<string[]>(initial?.participantUserIds ?? []);
  const [busy, setBusy] = useState(false);
  return (
    <form className="mt-3 space-y-3 rounded-lg border border-white/10 p-4" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true);
      await onDone(await post({ action: "save_schedule", id: initial?.id, name: nameValue, timeZone, rotationStartAt: new Date(start).toISOString(), shiftHours, participantUserIds: people }), initial ? "Schedule saved." : "Schedule added.");
      setBusy(false); onCancel?.();
    }}>
      <div className="flex flex-wrap gap-3">
        <label className="text-xs text-zinc-400">Name<input required maxLength={80} value={nameValue} onChange={(e) => setName(e.target.value)} placeholder="Platform team" className="mt-1 block w-56 rounded-md border border-white/10 bg-black px-2 py-1 text-sm text-zinc-100" /></label>
        <label className="text-xs text-zinc-400">First shift starts<input type="datetime-local" required value={start} onChange={(e) => setStart(e.target.value)} className="mt-1 block rounded-md border border-white/10 bg-black px-2 py-1 text-sm text-zinc-100" /></label>
        <label className="text-xs text-zinc-400">Shift length<select value={shiftHours} onChange={(e) => setShiftHours(Number(e.target.value))} className="mt-1 block rounded-md border border-white/10 bg-black px-2 py-1 text-sm text-zinc-100">{SHIFT_HOURS_CHOICES.map((h) => <option key={h} value={h}>{describeShiftLength(h)}</option>)}</select></label>
        <label className="text-xs text-zinc-400">Time zone<select value={timeZone} onChange={(e) => setTimeZone(e.target.value)} className="mt-1 block max-w-[14rem] rounded-md border border-white/10 bg-black px-2 py-1 text-sm text-zinc-100">{TIME_ZONES.map((z) => <option key={z} value={z}>{z}</option>)}</select></label>
      </div>
      <PeoplePicker members={data.members} value={people} onChange={setPeople} />
      <div className="flex gap-2">
        <button type="submit" disabled={busy || !people.length} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm disabled:opacity-50">{initial ? "Save schedule" : "Add schedule"}</button>
        {onCancel && <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}

function OverrideForm({ data, schedule, onDone }: { data: Data; schedule: Schedule; onDone: Named["onDone"] }) {
  const [userId, setUserId] = useState("");
  const [from, setFrom] = useState(localInput(new Date()));
  const [until, setUntil] = useState(localInput(new Date(Date.now() + 8 * 3_600_000)));
  const [busy, setBusy] = useState(false);
  return (
    <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true);
      await onDone(await post({ action: "add_override", scheduleId: schedule.id, userId, startsAt: new Date(from).toISOString(), endsAt: new Date(until).toISOString() }), "Override added.");
      setBusy(false);
    }}>
      <label className="text-xs text-zinc-400">Who covers<select required value={userId} onChange={(e) => setUserId(e.target.value)} className="mt-1 block rounded-md border border-white/10 bg-black px-2 py-1 text-sm text-zinc-100"><option value="">Pick a person…</option>{data.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
      <label className="text-xs text-zinc-400">From<input type="datetime-local" required value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1 block rounded-md border border-white/10 bg-black px-2 py-1 text-sm text-zinc-100" /></label>
      <label className="text-xs text-zinc-400">Until<input type="datetime-local" required value={until} onChange={(e) => setUntil(e.target.value)} className="mt-1 block rounded-md border border-white/10 bg-black px-2 py-1 text-sm text-zinc-100" /></label>
      <button type="submit" disabled={busy} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">Add override</button>
    </form>
  );
}

const GAP_WORDS: Record<CoverageGap["kind"], string> = { no_policy: "No escalation policy pages for these.", nobody: "a page would reach nobody", late: "the first step reaches nobody" };

/** Who critical and high pages would reach over the next days, as the schedules stand now (a forecast, not a promise). */
function CoverageBlock({ coverage, timeZone }: { coverage: Coverage | null | undefined; timeZone: string }) {
  if (coverage === undefined) return null;
  if (!coverage) return <p className="cockpit-unread">Who would be paged over the next days could not be worked out right now.</p>;
  const rows = coverage.bySeverity.filter((s) => s.gaps.length);
  return (
    <section aria-labelledby="oncall-coverage" className="rounded-lg border border-white/10 px-4 py-3">
      <h3 id="oncall-coverage" className="text-xs font-medium uppercase tracking-wide text-zinc-400">Next {coverage.days} days</h3>
      <p className="mt-1 text-xs leading-5 text-zinc-300">{coverage.line}</p>
      {rows.map((r) => (
        <div key={r.severities.join("-")} className="mt-2">
          <p className="text-xs text-zinc-400">{r.severities.map((x) => severityLabel(x)).join(" and ")}{r.policyName ? ` · ${r.policyName}` : ""}</p>
          <ul className="mt-1 space-y-1 text-xs text-zinc-400">
            {r.gaps.slice(0, 6).map((g) => (
              <li key={`${g.kind}-${g.from}`}>
                <span aria-hidden="true" className={`mr-2 inline-block h-1.5 w-1.5 rounded-full ${g.kind === "late" ? "bg-zinc-400" : "bg-rose-400"}`} />
                {g.kind === "no_policy" ? GAP_WORDS.no_policy : `${formatOnCallWindow(g.from, timeZone)} to ${formatOnCallWindow(g.until, timeZone)}: ${g.kind === "late" ? `${GAP_WORDS.late}, the step ${describeStepDelay(g.lateMinutes ?? 0).toLowerCase()} reaches someone` : GAP_WORDS.nobody}`}
                {g.formerMemberIds.length > 0 && " (the shift belongs to someone no longer in the workspace)"}
              </li>
            ))}
          </ul>
          {r.gaps.length > 6 && <p className="mt-1 text-xs text-zinc-500">And {r.gaps.length - 6} more.</p>}
        </div>
      ))}
      {!coverage.clear && <p className="mt-2 text-xs text-zinc-500">Fix it with a schedule change, an override or a second step in Escalation. V19 changes nothing on its own.</p>}
    </section>
  );
}

function SchedulesSection({ data, name, onDone }: Named & { data: Data }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  return (
    <div className="space-y-4">
      <CoverageBlock coverage={data.coverage} timeZone={data.schedules[0]?.timeZone ?? "UTC"} />
      {data.schedules.map((s) => (
        <section key={s.id} aria-label={s.name} className="rounded-lg border border-white/10 px-4 py-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm text-zinc-100">{s.name}</h3>
              <p className="mt-1 text-xs text-zinc-400">{describeShiftLength(s.shiftHours)} shifts · {s.participantUserIds.map(name).join(" → ")} · {s.timeZone}</p>
            </div>
            {data.canManage && editing !== s.id && <div className="flex gap-2"><button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => setEditing(s.id)}>Edit</button><button type="button" className="cockpit-btn cockpit-btn-sm cockpit-btn-danger" onClick={async () => { if (window.confirm(`Delete the schedule "${s.name}"? Its overrides go too.`)) await onDone(await post({ action: "delete_schedule", id: s.id }), "Schedule deleted."); }}>Delete</button></div>}
          </div>
          {editing === s.id && <ScheduleForm data={data} initial={s} onDone={onDone} onCancel={() => setEditing(null)} />}
          <ShiftStrip schedule={s} data={data} name={name} />
          <p className="mt-3 text-xs font-medium text-zinc-300">Overrides</p>
          {s.overrides.length ? (
            <ul className="mt-1 space-y-1 text-xs text-zinc-400">{s.overrides.map((o) => <li key={o.id} className="flex items-center gap-2">{name(o.userId)}{o.userId === data.me ? " (you)" : ""} covers {formatOnCallWindow(o.startsAt, s.timeZone)} to {formatOnCallWindow(o.endsAt, s.timeZone)}{o.userId === data.me && o.canRelease !== false ? <button type="button" className="text-zinc-400 underline hover:text-zinc-100" onClick={async () => onDone(await post({ action: "release_cover", id: o.id }), "Handed back. The rotation has the shift again.")}>Hand back</button> : data.canManage && <button type="button" className="text-zinc-400 underline hover:text-zinc-100" onClick={async () => onDone(await post({ action: "delete_override", id: o.id }), "Override removed.")}>Remove</button>}</li>)}</ul>
          ) : <p className="mt-1 text-xs text-zinc-500">None. Add one when someone swaps a shift or goes on leave.</p>}
          {data.canManage && <OverrideForm data={data} schedule={s} onDone={onDone} />}
        </section>
      ))}
      {data.canManage ? (adding ? <ScheduleForm data={data} onDone={onDone} onCancel={() => setAdding(false)} /> : <button type="button" className="cockpit-btn cockpit-btn-primary cockpit-btn-sm" onClick={() => setAdding(true)}>Add a schedule</button>)
        : !data.schedules.length && <p className="cockpit-empty-line">No schedules yet. An owner or admin sets them up.</p>}
    </div>
  );
}

function PolicyForm({ data, initial, onDone, onCancel }: { data: Data; initial?: Policy; onDone: Named["onDone"]; onCancel?: () => void }) {
  const firstTarget = data.schedules[0] ? { kind: "schedule" as const, id: data.schedules[0].id } : { kind: "user" as const, id: data.me };
  const [nameValue, setName] = useState(initial?.name ?? "Production incidents");
  const [severities, setSeverities] = useState<string[]>(initial?.severities ?? ["high", "critical"]);
  const [repeatTimes, setRepeat] = useState(initial?.repeatTimes ?? 1);
  const [steps, setSteps] = useState<Step[]>(initial?.steps ?? [{ afterMinutes: 0, target: firstTarget }]);
  const [busy, setBusy] = useState(false);
  const targets = [...data.schedules.map((s) => ({ value: `schedule:${s.id}`, label: `On call in ${s.name}` })), ...data.members.map((m) => ({ value: `user:${m.id}`, label: m.name }))];
  return (
    <form className="mt-3 space-y-3 rounded-lg border border-white/10 p-4" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true);
      await onDone(await post({ action: "save_policy", id: initial?.id, name: nameValue, severities, repeatTimes, steps }), initial ? "Escalation policy saved." : "Escalation policy added.");
      setBusy(false); onCancel?.();
    }}>
      <div className="flex flex-wrap items-end gap-4">
        <label className="text-xs text-zinc-400">Name<input required maxLength={80} value={nameValue} onChange={(e) => setName(e.target.value)} className="mt-1 block w-56 rounded-md border border-white/10 bg-black px-2 py-1 text-sm text-zinc-100" /></label>
        <fieldset className="text-xs text-zinc-400"><legend>Pages for</legend><div className="mt-1 flex gap-3">{SEVERITIES.map((s) => <label key={s} className="flex items-center gap-1 text-sm text-zinc-200"><input type="checkbox" checked={severities.includes(s)} onChange={(e) => setSeverities(e.target.checked ? [...severities, s] : severities.filter((x) => x !== s))} />{severityLabel(s)}</label>)}</div></fieldset>
        <label className="text-xs text-zinc-400">If nobody acknowledges, repeat<select value={repeatTimes} onChange={(e) => setRepeat(Number(e.target.value))} className="mt-1 block rounded-md border border-white/10 bg-black px-2 py-1 text-sm text-zinc-100">{[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n === 0 ? "Don't repeat" : `${n} more time${n === 1 ? "" : "s"}`}</option>)}</select></label>
      </div>
      <ol className="space-y-2">
        {steps.map((step, i) => (
          <li key={i} className="flex flex-wrap items-end gap-2 text-sm text-zinc-200">
            <span className="w-14 text-xs text-zinc-500">Step {i + 1}</span>
            <label className="text-xs text-zinc-400">Minutes after the page starts<input type="number" min={0} max={1440} disabled={i === 0} value={step.afterMinutes} onChange={(e) => setSteps(steps.map((s, j) => (j === i ? { ...s, afterMinutes: Number(e.target.value) } : s)))} className="mt-1 block w-24 rounded-md border border-white/10 bg-black px-2 py-1 text-sm text-zinc-100 disabled:opacity-60" /></label>
            <label className="text-xs text-zinc-400">Page<select value={`${step.target.kind}:${step.target.id}`} onChange={(e) => { const [kind, id] = e.target.value.split(":"); setSteps(steps.map((s, j) => (j === i ? { ...s, target: { kind: kind as Step["target"]["kind"], id } } : s))); }} className="mt-1 block rounded-md border border-white/10 bg-black px-2 py-1 text-sm text-zinc-100">{targets.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></label>
            {(step.also ?? []).map((extra, k) => (
              <label key={k} className="text-xs text-zinc-400">and at the same time<select value={`${extra.kind}:${extra.id}`} onChange={(e) => { const [kind, id] = e.target.value.split(":"); setSteps(steps.map((s, j) => (j === i ? { ...s, also: e.target.value ? (s.also ?? []).map((x, m) => (m === k ? { kind: kind as Target["kind"], id } : x)) : (s.also ?? []).filter((_, m) => m !== k) } : s))); }} className="mt-1 block rounded-md border border-white/10 bg-black px-2 py-1 text-sm text-zinc-100"><option value="">Nobody else (remove)</option>{targets.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></label>
            ))}
            {(step.also?.length ?? 0) < 4 && <button type="button" className="text-xs text-zinc-400 underline hover:text-zinc-100" onClick={() => { const used = new Set([`${step.target.kind}:${step.target.id}`, ...(step.also ?? []).map((x) => `${x.kind}:${x.id}`)]); const free = targets.find((t) => !used.has(t.value)); if (!free) return; const [kind, id] = free.value.split(":"); setSteps(steps.map((s, j) => (j === i ? { ...s, also: [...(s.also ?? []), { kind: kind as Target["kind"], id }] } : s))); }}>Also page…</button>}
            {i > 0 && <button type="button" className="text-xs text-zinc-400 hover:text-zinc-100" onClick={() => setSteps(steps.filter((_, j) => j !== i))}>Remove</button>}
          </li>
        ))}
      </ol>
      {steps.length < 5 && <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => setSteps([...steps, { afterMinutes: (steps[steps.length - 1]?.afterMinutes ?? 0) + 15, target: steps[steps.length - 1]?.target ?? firstTarget }])}>Add a step</button>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy || !severities.length} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm disabled:opacity-50">{initial ? "Save policy" : "Add policy"}</button>
        {onCancel && <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}

function EscalationSection({ data, name, onDone }: Named & { data: Data }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const target = (t: Step["target"]) => (t.kind === "schedule" ? `whoever is on call in ${data.schedules.find((s) => s.id === t.id)?.name ?? "a deleted schedule"}` : name(t.id));
  return (
    <div className="space-y-4">
      <p className="max-w-2xl text-xs leading-5 text-zinc-400">When a deployment incident opens in Tickets, the oldest policy that covers its severity pages step 1 right away, then each later step at its time until someone acknowledges. If a step finds nobody on call, owners and admins are paged instead so a page is never missed.</p>
      {data.policies.map((p) => (
        <section key={p.id} aria-label={p.name} className="rounded-lg border border-white/10 px-4 py-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm text-zinc-100">{p.name}</h3>
              <p className="mt-1 text-xs text-zinc-400">Pages for {p.severities.map(severityLabel).join(", ").toLowerCase()} incidents · {p.repeatTimes ? `repeats ${p.repeatTimes} more time${p.repeatTimes === 1 ? "" : "s"}` : "doesn't repeat"}</p>
            </div>
            {data.canManage && editing !== p.id && <div className="flex gap-2"><button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => setEditing(p.id)}>Edit</button><button type="button" className="cockpit-btn cockpit-btn-sm cockpit-btn-danger" onClick={async () => { if (window.confirm(`Delete the policy "${p.name}"? Incidents it covers will stop paging.`)) await onDone(await post({ action: "delete_policy", id: p.id }), "Escalation policy deleted."); }}>Delete</button></div>}
          </div>
          {editing === p.id ? <PolicyForm data={data} initial={p} onDone={onDone} onCancel={() => setEditing(null)} /> : (
            <ol className="mt-2 space-y-0.5 text-xs text-zinc-300">{p.steps.map((s, i) => <li key={i}>{i + 1}. {describeStepDelay(s.afterMinutes)}: page {[s.target, ...(s.also ?? [])].map(target).join(" and ")}</li>)}</ol>
          )}
        </section>
      ))}
      {data.canManage ? (adding ? <PolicyForm data={data} onDone={onDone} onCancel={() => setAdding(false)} /> : <button type="button" className="cockpit-btn cockpit-btn-primary cockpit-btn-sm" onClick={() => setAdding(true)}>Add an escalation policy</button>)
        : !data.policies.length && <p className="cockpit-empty-line">No escalation policy yet. An owner or admin sets one up.</p>}
    </div>
  );
}
