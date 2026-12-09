"use client";

import { useEffect, useState } from "react";
import { ALERT_REVIEW_ERROR_TEXT, ALERT_REVIEW_LABEL, alertReviewSummary, NOTE_MAX, NOTE_MIN, type AlertReviewOutcome } from "@/lib/security/alertReview";

interface ReviewView { outcome: AlertReviewOutcome; note: string; by: string; at: string; soleAdmin: boolean }
interface AlertRow { id: string; kind: string; severity: "high" | "medium"; title: string; summary: string; who: string; occurredAt: string; notified: boolean; ownBlocked?: boolean; review?: ReviewView | null }
interface Loaded { emailEnabled: boolean; canEdit: boolean; reviewsKnown?: boolean; summary?: string | null; alerts: AlertRow[] }

/** Checking one alert: what the person found, in their own words (lib/security/alertReview.ts). */
function CheckAlert({ alert, onSaved }: { alert: AlertRow; onSaved: (r: ReviewView) => void }) {
  const handling = alert.review?.outcome === "acting";
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState<AlertReviewOutcome>(handling ? "resolved" : "expected");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  if (!open) {
    return <button type="button" className="mt-2 rounded border border-white/15 px-2.5 py-1 text-xs text-zinc-100 hover:border-white/30" onClick={() => setOpen(true)}>{handling ? "Mark handled" : "Mark checked"}</button>;
  }
  async function save() {
    setSaving(true); setError("");
    const res = await fetch("/api/control/settings/security-alerts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ alertId: alert.id, outcome, note }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    setSaving(false);
    if (res?.ok && body?.ok) { onSaved(body.data.review); setOpen(false); return; }
    setError(ALERT_REVIEW_ERROR_TEXT[body?.error as keyof typeof ALERT_REVIEW_ERROR_TEXT] ?? "Couldn't save. Try again.");
  }
  return (
    <div className="mt-2 max-w-xl rounded-lg border border-white/10 p-3">
      {handling ? <p className="text-xs text-zinc-300">Say how it was handled.</p> : (
        <fieldset className="flex flex-wrap gap-4 text-xs text-zinc-300">
          <legend className="sr-only">What you found</legend>
          {(["expected", "acting"] as const).map((o) => (
            <label key={o} className="flex items-center gap-1.5"><input type="radio" name={`outcome-${alert.id}`} checked={outcome === o} onChange={() => setOutcome(o)} />{ALERT_REVIEW_LABEL[o]}</label>
          ))}
        </fieldset>
      )}
      <label className="mt-2 block text-xs text-zinc-400">
        {handling ? "What was done" : outcome === "expected" ? "Why it was expected" : "What is being done"}
        <textarea className="mt-1 block w-full rounded border border-white/10 bg-black/30 p-2 text-xs text-zinc-100" rows={2} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <p className="mt-1 text-xs text-zinc-500">{NOTE_MIN} to {NOTE_MAX} characters. Kept in the audit log with your name.</p>
      {error && <p role="alert" className="mt-1 text-xs text-zinc-200">{error}</p>}
      <div className="mt-2 flex gap-2">
        <button type="button" disabled={saving} className="rounded bg-white px-2.5 py-1 text-xs font-medium text-black disabled:opacity-50" onClick={() => void save()}>{saving ? "Saving…" : "Save"}</button>
        <button type="button" className="rounded px-2.5 py-1 text-xs text-zinc-400" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </div>
  );
}

function reviewLine(r: ReviewView): string {
  const verb = r.outcome === "acting" ? "Being handled" : r.outcome === "resolved" ? "Handled" : "Expected";
  return `${verb}, checked by ${r.by} on ${new Date(r.at).toLocaleString()}${r.soleAdmin ? " (their own change; the only owner or admin)" : ""}: ${r.note}`;
}

/** Owners and admins see recent sensitive changes; owners choose whether they're emailed. */
export function SecurityAlertsPanel() {
  const [data, setData] = useState<Loaded | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => { void (async () => {
    try { const res = await fetch("/api/control/settings/security-alerts", { cache: "no-store" }); const body = await res.json(); if (res.ok && body.ok) setData(body.data); } catch { /* hidden when unavailable */ }
  })(); }, []);
  if (!data) return null;

  async function toggle(next: boolean) {
    setSaving(true); setNote("");
    const res = await fetch("/api/control/settings/security-alerts", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ emailEnabled: next }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    setSaving(false);
    if (res?.ok && body?.ok) { setData((d) => (d ? { ...d, emailEnabled: body.data.emailEnabled } : d)); setNote(next ? "Saved. Owners and admins get an email for each new alert." : "Saved. Alerts stay listed here, and the other owners and admins get one last email saying emails were switched off."); }
    else setNote(body?.error === "workspace_owner_required" ? "Only a workspace owner can change this." : "Couldn't save. Try again.");
  }

  const high = data.alerts.filter((a) => a.severity === "high").length;
  return (
    <section id="security-alerts" className="mt-6 rounded-xl border border-white/8 bg-[#171717] p-6" aria-labelledby="security-alerts-heading">
      <h2 id="security-alerts-heading" className="text-base font-medium">Security alerts</h2>
      <p className="mt-2 max-w-2xl text-xs leading-6 text-zinc-400">V19 tells owners and admins within about five minutes when someone makes a sensitive change: a new owner or admin, company sign-in removed or no longer required, audit retention changed, an audit stream switched off, break-glass access, the network allow list changed, a new API key, and similar. Each alert also sends the <code>security.alert_raised</code> webhook.</p>

      <label className="mt-4 flex items-start gap-3 text-sm">
        <input type="checkbox" className="mt-1" checked={data.emailEnabled} disabled={!data.canEdit || saving} onChange={(e) => void toggle(e.target.checked)} />
        <span className="text-zinc-300">Email owners and admins<span className="block text-xs leading-5 text-zinc-500">One email per five-minute check, listing every new alert. Switching this off is itself an alert.</span></span>
      </label>
      {note && <p aria-live="polite" className="mt-2 text-xs text-zinc-300">{note}</p>}
      {!data.canEdit && <p className="mt-2 text-xs text-zinc-500">Only a workspace owner can change this.</p>}

      <div className="mt-6 border-t border-white/8 pt-5">
        <h3 className="text-sm text-zinc-300">Last 30 days</h3>
        {data.alerts.length === 0 ? (
          <p className="mt-2 text-xs text-zinc-500">No sensitive changes in the last 30 days.</p>
        ) : (
          <>
            <p className="mt-1 text-xs text-zinc-400">{data.alerts.length} alert{data.alerts.length === 1 ? "" : "s"}{high ? `, ${high} high` : ""}. The full detail of each is in the audit log.</p>
            {data.reviewsKnown === false ? <p className="mt-1 text-xs text-zinc-400">Who checked each alert can&apos;t be read right now.</p> : data.summary ? <p className="mt-1 text-xs text-zinc-300">{data.summary}</p> : null}
            <ul className="mt-3 divide-y divide-white/5 text-xs">
              {data.alerts.map((a) => (
                <li key={a.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-zinc-100">{a.severity === "high" && <span className="mr-2 rounded border border-white/20 px-1.5 py-0.5 text-xs font-medium text-zinc-100">High</span>}{a.title}</p>
                    <p className="mt-0.5 break-words text-zinc-400">{a.summary}</p>
                    <p className="mt-0.5 break-all text-zinc-500">By {a.who}</p>
                    {a.review && <p className="mt-1 break-words text-zinc-300">{reviewLine(a.review)}</p>}
                    {data.reviewsKnown !== false && a.review?.outcome !== "expected" && a.review?.outcome !== "resolved" && (
                      a.ownBlocked ? <p className="mt-1 text-zinc-500">Your own change: another owner or admin checks it.</p>
                        : <CheckAlert alert={a} onSaved={(r) => setData((d) => {
                          if (!d) return d;
                          const alerts = d.alerts.map((x) => (x.id === a.id ? { ...x, review: r } : x));
                          return { ...d, alerts, summary: alertReviewSummary(alerts.map((x) => ({ severity: x.severity, occurredAt: x.occurredAt, review: x.review ? { outcome: x.review.outcome, note: x.review.note, byUserId: x.review.by, at: x.review.at } : null })), new Date()).line };
                        })} />
                    )}
                  </div>
                  <time dateTime={a.occurredAt} className="shrink-0 text-zinc-400">{new Date(a.occurredAt).toLocaleString()}</time>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
