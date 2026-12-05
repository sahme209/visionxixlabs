"use client";

import { useEffect, useState } from "react";

interface AlertRow { id: string; kind: string; severity: "high" | "medium"; title: string; summary: string; who: string; occurredAt: string; notified: boolean }
interface Loaded { emailEnabled: boolean; canEdit: boolean; alerts: AlertRow[] }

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
            <ul className="mt-3 divide-y divide-white/5 text-xs">
              {data.alerts.map((a) => (
                <li key={a.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-zinc-100">{a.severity === "high" && <span className="mr-2 rounded border border-white/20 px-1.5 py-0.5 text-xs font-medium text-zinc-100">High</span>}{a.title}</p>
                    <p className="mt-0.5 break-words text-zinc-400">{a.summary}</p>
                    <p className="mt-0.5 break-all text-zinc-500">By {a.who}</p>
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
