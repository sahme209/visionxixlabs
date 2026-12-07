/**
 * Tickets → On-call: who is on call now, pages sent to you (with Acknowledge) and recent pages, each
 * naming the change that caused the incident. Same data and rules as the cockpit's On-call page
 * (lib/onCall/onCallHttp.ts). Schedules, overrides and escalation are set up in the cockpit, linked here.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { desktopClient, type OnCallData, type OnCallPageRead } from "../lib/desktopClient";
import { openCockpitPage } from "../lib/cockpitLinks";
import { CraftEmpty } from "../components/CraftEmpty";
import { Notice } from "../components/Notice";
import { ON_CALL_ERRORS, formatOnCallWindow, pageStatusLabel, severityLabel } from "../../../lib/onCall/onCallPresentation";

const REFRESH_MS = 30_000;
const errorText = (code: string) => ON_CALL_ERRORS[code] ?? "On-call couldn't be read. Try again.";

export function OnCallView({ active, revision, subTabs }: { active: boolean; revision?: unknown; subTabs?: ReactNode }) {
  const [data, setData] = useState<OnCallData | null>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const load = useCallback(async () => {
    const r = await desktopClient.getOnCall();
    if (r.ok) { setData(r.data); setError(undefined); } else { setError(errorText(r.error)); setData(current => current ?? null); }
  }, []);
  useEffect(() => {
    if (!active) return;
    void load();
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [active, revision, load]);

  const name = (id: string | null | undefined) => (id ? data?.members.find(m => m.id === id)?.name ?? "A former member" : "Nobody");
  const acknowledge = async (page: OnCallPageRead) => {
    setBusy(page.id);
    const r = await desktopClient.acknowledgeOnCallPage(page.id);
    setBusy(undefined);
    setNotice(r.ok ? "Acknowledged. The page stops escalating; resolve the incident in Tickets when it's fixed." : errorText(r.error));
    await load();
  };
  const open = data?.pages.filter(p => p.status !== "resolved") ?? [];

  return <section aria-label="On-call" className="studio-tickets">
    <header className="studio-tickets-heading">
      <div><h1>On-call</h1><p>Who is on call, and pages for deployment incidents. Each page names the change that caused it.</p></div>
      <div className="studio-ticket-header-actions">
        <button type="button" className="btn-secondary btn-quiet" onClick={() => void openCockpitPage("/control/on-call")}>{data?.canManage ? "Set up schedules and escalation" : "Open in the cockpit"}<ExternalLink aria-hidden="true" size={13}/></button>
      </div>
    </header>
    {subTabs}
    {notice && <p role="status" className="mt-3 text-xs text-zinc-300">{notice}</p>}
    {error && !data && <Notice onRetry={() => void load()}>{error}</Notice>}
    {data === undefined && !error && <p className="mt-4 text-xs text-zinc-400">Loading on-call…</p>}
    {data && <div className="mt-4 space-y-6 overflow-y-auto pb-6">
      {!data.pagingEnabled && <p className="text-xs text-zinc-400">Paging is switched off on this V19 server. Nobody is paged until it's switched back on.</p>}
      {data.myPages.length > 0 && <section aria-labelledby="oncall-mine" className="space-y-2">
        <h2 id="oncall-mine" className="text-sm font-medium text-zinc-100">Paging you now</h2>
        {data.myPages.map(page => <PageCard key={page.id} page={page} name={name} busy={busy === page.id} onAcknowledge={acknowledge} />)}
      </section>}
      <section aria-labelledby="oncall-now" className="space-y-2">
        <h2 id="oncall-now" className="text-sm font-medium text-zinc-100">On call now</h2>
        {data.schedules.length === 0 ? <p className="text-xs text-zinc-400">No on-call schedules yet. {data.canManage ? "Set one up in the cockpit, then an escalation policy that pages it." : "An owner or admin sets them up in the cockpit."}</p>
          : <ul className="grid gap-2 sm:grid-cols-2">{data.schedules.map(s => <li key={s.id} className="oncall-shift rounded-lg border border-white/10 p-3 text-xs" data-me={s.now.userId === data.me ? "true" : undefined}>
            <p className="text-zinc-400">{s.name}</p>
            <p className="mt-1 text-sm text-zinc-100">{s.now.userId ? name(s.now.userId) : s.now.source === "not_started" ? "Rotation hasn't started" : "Nobody"}{s.now.userId === data.me ? " (you)" : ""}</p>
            <p className="mt-1 text-zinc-500">{s.now.until ? `Until ${formatOnCallWindow(s.now.until, s.timeZone)}` : ""}{s.next[0] ? `${s.now.until ? " · " : ""}next: ${name(s.next[0].userId)}` : ""}{s.now.source === "override" ? " · covering an override" : ""}</p>
            {s.now.from && s.now.until && <span aria-hidden="true" className="oncall-shift-bar" data-tip={`${Math.round(shiftDone(s.now.from, s.now.until, data.now))}% of this shift is done`}><i style={{ width: `${shiftDone(s.now.from, s.now.until, data.now)}%` }} /></span>}
          </li>)}</ul>}
      </section>
      <div className="oncall-pair">
      <section aria-labelledby="oncall-open" className="space-y-2">
        <h2 id="oncall-open" className="text-sm font-medium text-zinc-100">Open pages</h2>
        {open.filter(p => !data.myPages.some(m => m.id === p.id)).length === 0
          ? (data.myPages.length ? null : <CraftEmpty figure="tickets" title="Nothing is paging right now">{data.policies.length ? "When a deployment incident opens at a severity your escalation policy covers, the person on call is paged here, as a notification and by email." : "No escalation policy yet, so incidents don't page anyone. An owner or admin adds one in the cockpit."}</CraftEmpty>)
          : open.filter(p => !data.myPages.some(m => m.id === p.id)).map(page => <PageCard key={page.id} page={page} name={name} busy={busy === page.id} onAcknowledge={acknowledge} />)}
      </section>
      {data.pages.some(p => p.status === "resolved") && <section aria-labelledby="oncall-closed" className="space-y-2">
        <h2 id="oncall-closed" className="text-sm font-medium text-zinc-100">Recently closed</h2>
        {data.pages.filter(p => p.status === "resolved").slice(0, 5).map(page => <PageCard key={page.id} page={page} name={name} busy={false} onAcknowledge={acknowledge} />)}
      </section>}
      </div>
    </div>}
  </section>;
}

/** How far through the current shift we are, 0–100, for the thin bar under each schedule. */
function shiftDone(from: string, until: string, now: string): number {
  const a = Date.parse(from), b = Date.parse(until), n = Date.parse(now);
  if (!(b > a)) return 0;
  return Math.round(Math.min(1, Math.max(0, (n - a) / (b - a))) * 100);
}

function PageCard({ page, name, busy, onAcknowledge }: { page: OnCallPageRead; name: (id: string | null | undefined) => string; busy: boolean; onAcknowledge: (page: OnCallPageRead) => void }) {
  return <article className="oncall-page rounded-lg border border-white/10 p-3 text-xs" data-status={page.status}>
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <p className="font-medium text-zinc-100">{page.incident?.title ?? "Incident removed"}</p>
      {page.canAcknowledge && <button type="button" className="btn-primary" disabled={busy} onClick={() => onAcknowledge(page)}>{busy ? "Acknowledging…" : "Acknowledge"}</button>}
    </div>
    <p className="mt-1 text-zinc-400">{severityLabel(page.incident?.severity)} · {pageStatusLabel(page.status)} · started {formatOnCallWindow(page.triggeredAt)}{page.status === "triggered" && page.currentUserIds.length ? ` · paging ${page.currentUserIds.map(name).join(", ")}` : ""}{page.acknowledgedByUserId ? ` · acknowledged by ${name(page.acknowledgedByUserId)}` : ""}</p>
    <p className="mt-1 text-zinc-300">Linked change: {page.cause?.label ?? "not recorded for this incident"}</p>
    {page.status === "triggered" && page.nextEscalationAt && <p className="mt-1 text-zinc-500">Escalates to the next step at {formatOnCallWindow(page.nextEscalationAt)} if nobody acknowledges.</p>}
  </article>;
}
