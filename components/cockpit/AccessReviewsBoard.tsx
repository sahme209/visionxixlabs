"use client";
import { useCallback, useEffect, useState } from "react";
import { accessReviewErrorText, BUILT_IN_ROLES } from "@/lib/iam/accessReviewShared";
import {
  DEFAULT_REVIEW_DUE_DAYS, DEFAULT_REVIEW_UNUSED_DAYS, REVIEW_CADENCES, REVIEW_CADENCE_LABELS, lastRunText, reviewScheduleSummary,
  type ReviewCadence, type ReviewScheduleView,
} from "@/lib/iam/accessReviewSchedule";

interface Progress { total: number; decided: number; pending: number; keep: number; revoke: number; change: number; percent: number }
interface Campaign { id: string; name: string; status: string; dueAt: string | null; overdue: boolean; unusedDays: number; createdAt: string; completedAt: string | null; digest: string | null; signed: boolean; scheduled?: boolean; progress: Progress }
interface Item { id: string; userId: string; userLabel: string; role: string; customRoleId: string | null; grantedAt: string | null; lastActivityAt: string | null; recommendation: string; reason: string; decision: string; newRole: string | null; note: string | null; applyResult: string | null }

const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString() : "—");
const input = "mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100";
const button = "inline-flex min-h-9 items-center rounded-lg bg-zinc-100 px-3 text-sm font-medium text-zinc-950 disabled:opacity-50";
const ghost = "inline-flex min-h-8 items-center rounded-lg border border-white/10 px-2.5 text-xs text-zinc-200 disabled:opacity-50";
const REC_TONE: Record<string, string> = { keep: "text-emerald-200", revoke: "text-rose-200", investigate: "text-amber-200" };
const DECISION_LABEL: Record<string, string> = { pending: "Not decided", keep: "Keep", revoke: "Remove", change: "Change role" };

/**
 * Access review campaigns: snapshot everyone's access, decide keep / remove / change per person, then
 * complete to apply the decisions and get a signed certification report (JSON and CSV).
 */
export function AccessReviewsBoard({ api = "/api/control/access-reviews" }: { api?: string }) {
  const [campaigns, setCampaigns] = useState<Campaign[] | "error" | null>(null);
  const [schedule, setSchedule] = useState<ReviewScheduleView | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ campaign: Campaign; items: Item[] } | null>(null);
  const [draft, setDraft] = useState({ name: `Access review ${new Date().toLocaleDateString(undefined, { month: "long", year: "numeric" })}`, dueAt: "", unusedDays: 90 });
  const [edits, setEdits] = useState<Record<string, { newRole: string; note: string }>>({});
  const [filter, setFilter] = useState<"all" | "pending" | "revoke">("pending");
  const [message, setMessage] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { const r = await fetch(api, { cache: "no-store" }); const b = await r.json(); setCampaigns(r.ok && b.ok ? b.data.campaigns : "error"); if (r.ok && b.ok) setSchedule(b.data.schedule ?? null); } catch { setCampaigns("error"); }
  }, [api]);
  const loadDetail = useCallback(async (id: string) => {
    try { const r = await fetch(`${api}?id=${encodeURIComponent(id)}`, { cache: "no-store" }); const b = await r.json(); if (r.ok && b.ok) setDetail(b.data); } catch { /* the list still shows */ }
  }, [api]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (openId) void loadDetail(openId); else setDetail(null); }, [openId, loadDetail]);

  async function act(payload: Record<string, unknown>, done: string) {
    setBusy(true); setMessage(null);
    try {
      const r = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const b = await r.json().catch(() => null) as { ok?: boolean; error?: string; data?: { id?: string } } | null;
      if (r.ok && b?.ok) { setMessage({ tone: "ok", text: done }); await load(); if (payload.action === "create" && b.data?.id) setOpenId(b.data.id); else if (openId) await loadDetail(openId); return true; }
      setMessage({ tone: "warn", text: accessReviewErrorText(b?.error) }); return false;
    } catch { setMessage({ tone: "warn", text: accessReviewErrorText(undefined) }); return false; }
    finally { setBusy(false); }
  }

  if (campaigns === null) return <div className="cockpit-card" aria-busy="true"><p role="status" className="cockpit-loading">Loading access reviews…</p></div>;
  if (campaigns === "error") return <div role="alert" className="cockpit-notice"><p>Access reviews could not be loaded. Only owners and admins can see them.</p><button type="button" onClick={() => { setCampaigns(null); void load(); }} className="cockpit-btn cockpit-btn-sm">Try again</button></div>;
  const hasOpen = campaigns.some((c) => c.status === "open");
  const items = (detail?.items ?? []).filter((i) => filter === "all" || (filter === "pending" ? i.decision === "pending" : i.recommendation === "revoke" || i.recommendation === "investigate"));

  return (
    <div className="space-y-6">
      <RecurringReviews schedule={schedule} busy={busy} onSave={(payload) => act({ action: "schedule", ...payload }, payload.enabled ? "Recurring reviews saved." : "Recurring reviews turned off.")} />
      {!hasOpen && (
        <form className="cockpit-card" onSubmit={(e) => { e.preventDefault(); void act({ action: "create", name: draft.name, dueAt: draft.dueAt ? new Date(`${draft.dueAt}T23:59:00`).toISOString() : undefined, unusedDays: draft.unusedDays }, "Review started. Everyone's access is listed below."); }}>
          <h3 className="text-sm font-medium text-zinc-100">Start an access review</h3>
          <p className="mt-1 text-xs text-zinc-400">V19 lists every member with their role, when they got it and when they last did something, and recommends keeping or removing access. You decide for each person; nothing changes until you complete the review.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <label className="text-xs text-zinc-400">Name<input value={draft.name} maxLength={120} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={input} /></label>
            <label className="text-xs text-zinc-400">Due date (optional)<input type="date" value={draft.dueAt} onChange={(e) => setDraft({ ...draft, dueAt: e.target.value })} className={input} /></label>
            <label className="text-xs text-zinc-400">Recommend removal after this many idle days<input type="number" min={7} max={365} value={draft.unusedDays} onChange={(e) => setDraft({ ...draft, unusedDays: Number(e.target.value) })} className={input} /></label>
          </div>
          <button type="submit" disabled={busy} className={`${button} mt-3`}>Start review</button>
        </form>
      )}

      {campaigns.length === 0 ? <p className="cockpit-empty">No access reviews yet. Start one above; each review and its signed report stays listed here.</p> : (
        <ul className="cockpit-card cockpit-card-list">{campaigns.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-3 p-4">
            <div className="min-w-0 flex-1">
              <p className="text-sm text-zinc-100">{c.name} <span className="text-xs text-zinc-400">· {c.status}{c.scheduled ? " · scheduled" : ""}{c.overdue ? " · overdue" : ""}</span></p>
              <p className="mt-1 text-xs text-zinc-400">{c.progress.decided} of {c.progress.total} decided · {c.progress.keep} kept · {c.progress.revoke} removed · {c.progress.change} changed{c.dueAt ? ` · due ${fmtDate(c.dueAt)}` : ""}{c.completedAt ? ` · completed ${fmtDate(c.completedAt)}${c.signed ? " · signed" : " · not signed"}` : ""}</p>
              <div className="mt-2 h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={c.progress.percent} aria-valuemin={0} aria-valuemax={100} aria-label={`${c.name} progress`}><div className="h-full bg-zinc-200" style={{ width: `${c.progress.percent}%` }} /></div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={ghost} onClick={() => setOpenId(openId === c.id ? null : c.id)}>{openId === c.id ? "Close" : c.status === "open" ? "Review" : "View"}</button>
              {c.status === "completed" && <><a className={ghost} href={`${api}?id=${encodeURIComponent(c.id)}&format=json`} download={`v19-access-review-${c.id}.json`}>Signed report (JSON)</a><a className={ghost} href={`${api}?id=${encodeURIComponent(c.id)}&format=csv`}>CSV</a></>}
            </div>
          </li>))}</ul>)}

      {detail && (
        <section aria-label={`${detail.campaign.name} decisions`} className="cockpit-card">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="flex-1 text-sm font-medium text-zinc-100">{detail.campaign.name}</h3>
            {(["pending", "revoke", "all"] as const).map((f) => <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} className={`${ghost} ${filter === f ? "bg-white/10" : ""}`}>{f === "pending" ? "Not decided" : f === "revoke" ? "Flagged" : "Everyone"}</button>)}
          </div>
          <p className="mt-1 text-xs text-zinc-400">Activity is the newest audit event by the person or desktop check-in; browsing the cockpit isn&apos;t recorded. You can&apos;t review your own access, and only an owner decides about an owner. Removing or changing access needs a short note.</p>
          {items.length === 0 ? <p className="mt-3 text-sm text-zinc-400">{filter === "pending" ? "Everyone is decided." : "Nobody here."}</p> : (
            <ul className="mt-3 divide-y divide-white/[0.07]">{items.map((i) => {
              const e = edits[i.id] ?? { newRole: i.newRole ?? "", note: i.note ?? "" };
              const open = detail.campaign.status === "open";
              return (
                <li key={i.id} className="py-3">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <p className="min-w-0 flex-1 truncate text-sm text-zinc-100">{i.userLabel} <span className="text-xs text-zinc-400">· {i.role.replaceAll("_", " ")}{i.customRoleId ? " (custom)" : ""}</span></p>
                    <span className={`text-xs ${REC_TONE[i.recommendation] ?? "text-zinc-300"}`}>V19 suggests: {i.recommendation}</span>
                    <span className="text-xs text-zinc-300">· {DECISION_LABEL[i.decision] ?? i.decision}{i.newRole ? ` → ${i.newRole.replaceAll("_", " ")}` : ""}{i.applyResult ? ` · ${i.applyResult.replaceAll("_", " ")}` : ""}</span>
                  </div>
                  <p className="mt-0.5 text-xs text-zinc-400">{i.reason} · since {fmtDate(i.grantedAt)} · last active {fmtDate(i.lastActivityAt)}</p>
                  {open && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <label className="sr-only" htmlFor={`note-${i.id}`}>Note for {i.userLabel}</label>
                      <input id={`note-${i.id}`} value={e.note} maxLength={500} onChange={(ev) => setEdits({ ...edits, [i.id]: { ...e, note: ev.target.value } })} placeholder="Note (needed to remove or change)" className="min-w-[12rem] flex-1 rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 text-xs text-zinc-100" />
                      <button type="button" disabled={busy} className={ghost} onClick={() => void act({ action: "decide", campaignId: detail.campaign.id, itemId: i.id, decision: "keep", note: e.note || undefined }, `Keeping ${i.userLabel}.`)}>Keep</button>
                      <button type="button" disabled={busy} className={ghost} onClick={() => void act({ action: "decide", campaignId: detail.campaign.id, itemId: i.id, decision: "revoke", note: e.note }, `${i.userLabel} will be removed when the review is completed.`)}>Remove</button>
                      <label className="sr-only" htmlFor={`role-${i.id}`}>New role for {i.userLabel}</label>
                      <select id={`role-${i.id}`} value={e.newRole} onChange={(ev) => setEdits({ ...edits, [i.id]: { ...e, newRole: ev.target.value } })} className="rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-xs text-zinc-100"><option value="">New role…</option>{BUILT_IN_ROLES.filter((r) => r !== i.role).map((r) => <option key={r} value={r}>{r.replaceAll("_", " ")}</option>)}</select>
                      <button type="button" disabled={busy || !e.newRole} className={ghost} onClick={() => void act({ action: "decide", campaignId: detail.campaign.id, itemId: i.id, decision: "change", newRole: e.newRole, note: e.note }, `${i.userLabel} will become ${e.newRole.replaceAll("_", " ")} when the review is completed.`)}>Change</button>
                    </div>
                  )}
                </li>
              );
            })}</ul>)}
          {detail.campaign.status === "open" && (
            <div className="mt-4 flex flex-wrap gap-2 border-t border-white/[0.07] pt-4">
              <button type="button" disabled={busy || detail.campaign.progress.pending > 0} className={button} onClick={() => void act({ action: "complete", campaignId: detail.campaign.id }, "Review completed. Decisions are applied and the report is signed.")}>Complete and apply ({detail.campaign.progress.revoke} removal{detail.campaign.progress.revoke === 1 ? "" : "s"}, {detail.campaign.progress.change} change{detail.campaign.progress.change === 1 ? "" : "s"})</button>
              <button type="button" disabled={busy} className={ghost} onClick={() => void act({ action: "cancel", campaignId: detail.campaign.id }, "Review cancelled. Nothing was changed.")}>Cancel review</button>
              {detail.campaign.progress.pending > 0 && <p className="self-center text-xs text-zinc-400">{detail.campaign.progress.pending} still to decide.</p>}
            </div>
          )}
          {detail.campaign.digest && <p className="mt-3 break-all text-[12px] text-zinc-500">SHA-256 {detail.campaign.digest}{detail.campaign.signed ? " · signed with V19's published key (the JSON report says where to verify it)" : ""}</p>}
        </section>
      )}
      <p aria-live="polite" className={`text-sm ${message?.tone === "warn" ? "text-amber-300" : "text-zinc-300"}`}>{message?.text ?? ""}</p>
    </div>
  );
}

/** Owner/admin setting: open a review automatically every month, quarter, half-year or year. */
function RecurringReviews({ schedule, busy, onSave }: { schedule: ReviewScheduleView | null; busy: boolean; onSave: (p: { enabled: boolean; cadence: ReviewCadence; dueDays: number; unusedDays: number }) => Promise<boolean> }) {
  const [draft, setDraft] = useState({ cadence: (schedule?.cadence ?? "quarterly") as ReviewCadence, dueDays: schedule?.dueDays ?? DEFAULT_REVIEW_DUE_DAYS, unusedDays: schedule?.unusedDays ?? DEFAULT_REVIEW_UNUSED_DAYS });
  useEffect(() => { if (schedule) setDraft({ cadence: schedule.cadence, dueDays: schedule.dueDays, unusedDays: schedule.unusedDays }); }, [schedule]);
  const on = !!schedule?.enabled;
  const last = lastRunText(schedule);
  return (
    <form className="cockpit-card" aria-labelledby="recurring-reviews" onSubmit={(e) => { e.preventDefault(); void onSave({ enabled: true, ...draft }); }}>
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 id="recurring-reviews" className="flex-1 text-sm font-medium text-zinc-100">Recurring reviews</h3>
        <span className="text-xs text-zinc-400">{on ? "On" : "Off"}</span>
      </div>
      <p className="mt-1 text-xs text-zinc-400">{reviewScheduleSummary(schedule)} V19 opens each review on its own at the start of the period and emails owners and admins once if it runs past its due date. If the last review is still open, it waits rather than stacking a second one.</p>
      {last && <p className="mt-1 text-xs text-zinc-400">{last}</p>}
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <label className="text-xs text-zinc-400">How often<select value={draft.cadence} onChange={(e) => setDraft({ ...draft, cadence: e.target.value as ReviewCadence })} className={input}>{REVIEW_CADENCES.map((c) => <option key={c} value={c}>{REVIEW_CADENCE_LABELS[c]}</option>)}</select></label>
        <label className="text-xs text-zinc-400">Days to finish each review<input type="number" min={3} max={60} value={draft.dueDays} onChange={(e) => setDraft({ ...draft, dueDays: Number(e.target.value) })} className={input} /></label>
        <label className="text-xs text-zinc-400">Recommend removal after this many idle days<input type="number" min={7} max={365} value={draft.unusedDays} onChange={(e) => setDraft({ ...draft, unusedDays: Number(e.target.value) })} className={input} /></label>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={button}>{on ? "Save schedule" : "Turn on"}</button>
        {on && <button type="button" disabled={busy} className={ghost} onClick={() => void onSave({ enabled: false, ...draft })}>Turn off</button>}
      </div>
    </form>
  );
}
