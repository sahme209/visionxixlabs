"use client";
import { useCallback, useEffect, useState } from "react";
import { privilegedAccessErrorText, ELEVATABLE_ROLES, BREAK_GLASS_MAX_MINUTES, MIN_MINUTES } from "@/lib/iam/privilegedAccess";

interface Grant {
  id: string; userId: string; userLabel: string; role: string; reason: string; ticket: string | null; minutes: number; status: string; breakGlass: boolean;
  requestedAt: string; decidedByUserId: string | null; decisionNote: string | null; expiresAt: string | null; minutesLeft: number; endReason: string | null;
  reviewedAt: string | null; reviewNote: string | null; needsReview: boolean;
}
interface Policy { enabled: boolean; maxMinutes: number; allowedRoles: string[]; breakGlass: boolean; requireTicket: boolean }
interface Data { policy: Policy; mine: Grant[]; active: Grant | null; grants: Grant[] | null; counts: { pending: number; active: number; needsReview: number } | null; me: { userId: string; isAdmin: boolean } }

const ROLE_LABEL: Record<string, string> = { admin: "Admin", operator: "Operator", security_reviewer: "Security reviewer", finance_viewer: "Finance viewer" };
const STATUS_TONE: Record<string, string> = {
  pending: "border-amber-400/30 text-amber-200", active: "border-emerald-400/30 text-emerald-200", denied: "border-white/10 text-zinc-400",
  cancelled: "border-white/10 text-zinc-500", expired: "border-white/10 text-zinc-400", revoked: "border-white/10 text-zinc-400", lapsed: "border-white/10 text-zinc-500",
};
const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "");
const input = "mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100";
const button = "inline-flex min-h-9 items-center rounded-lg bg-zinc-100 px-3 text-sm font-medium text-zinc-950 disabled:opacity-50";
const ghost = "inline-flex min-h-8 items-center rounded-lg border border-white/10 px-2.5 text-xs text-zinc-200 disabled:opacity-50";

function Status({ g }: { g: Grant }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <span className={`rounded-full border px-2 py-0.5 text-[11px] ${STATUS_TONE[g.status] ?? "border-white/10 text-zinc-400"}`}>{g.status === "active" ? `Active · ${g.minutesLeft} min left` : g.status}</span>
      {g.breakGlass && <span className="rounded-full border border-rose-400/40 px-2 py-0.5 text-[11px] text-rose-200">Break-glass</span>}
      {g.needsReview && <span className="rounded-full border border-amber-400/40 px-2 py-0.5 text-[11px] text-amber-200">Needs review</span>}
    </span>
  );
}

/**
 * Just-in-time privileged access in the cockpit: ask for a higher role for a limited time, approve or deny
 * other people's requests, end access early, review break-glass use, and set the workspace policy.
 */
export function PrivilegedAccessBoard() {
  const [data, setData] = useState<Data | "error" | null>(null);
  const [form, setForm] = useState({ role: "operator", minutes: 60, reason: "", ticket: "", breakGlass: false });
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [policyDraft, setPolicyDraft] = useState<Policy | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/control/privileged-access", { cache: "no-store" });
      const b = await r.json();
      if (r.ok && b.ok) { setData(b.data); setPolicyDraft((d) => d ?? b.data.policy); } else setData("error");
    } catch { setData("error"); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function act(payload: Record<string, unknown>, done: string) {
    setBusy(true); setMessage(null);
    try {
      const r = await fetch("/api/control/privileged-access", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const b = await r.json().catch(() => null) as { ok?: boolean; error?: string } | null;
      if (r.ok && b?.ok) { setMessage({ tone: "ok", text: done }); await load(); return true; }
      setMessage({ tone: "warn", text: privilegedAccessErrorText(b?.error) }); return false;
    } catch { setMessage({ tone: "warn", text: privilegedAccessErrorText(undefined) }); return false; }
    finally { setBusy(false); }
  }

  if (data === null) return <p className="text-sm text-zinc-400">Loading time-limited access…</p>;
  if (data === "error") return <p role="alert" className="text-sm text-amber-300">Time-limited access could not be loaded.</p>;
  const { policy } = data;
  const open = data.mine.find((g) => g.status === "pending" || g.status === "active") ?? null;
  const cap = form.breakGlass ? Math.min(BREAK_GLASS_MAX_MINUTES, policy.maxMinutes) : policy.maxMinutes;
  const pending = (data.grants ?? []).filter((g) => g.status === "pending" && g.userId !== data.me.userId);
  const reviewQueue = (data.grants ?? []).filter((g) => g.needsReview && g.userId !== data.me.userId);

  return (
    <div className="space-y-8">
      {data.counts && (
        <dl className="grid gap-3 sm:grid-cols-3">
          {[["Waiting for a decision", data.counts.pending], ["Active now", data.counts.active], ["Break-glass to review", data.counts.needsReview]].map(([label, n]) => (
            <div key={String(label)} className="rounded-xl border border-white/8 p-4"><dt className="text-xs text-zinc-400">{label}</dt><dd className="mt-1 text-2xl font-semibold text-zinc-100">{n}</dd></div>
          ))}
        </dl>
      )}

      <section aria-labelledby="pam-mine">
        <h2 id="pam-mine" className="text-lg font-semibold text-zinc-100">Your access</h2>
        {!policy.enabled ? (
          <p className="mt-2 text-sm text-zinc-400">Time-limited access isn&apos;t turned on for this workspace.{data.me.isAdmin ? " Turn it on in the policy below." : " An owner or admin can turn it on."}</p>
        ) : open ? (
          <div className="mt-3 rounded-xl border border-white/8 p-4">
            <div className="flex flex-wrap items-center gap-3"><p className="text-sm text-zinc-100">{ROLE_LABEL[open.role] ?? open.role} for {open.minutes} minutes</p><Status g={open} /></div>
            <p className="mt-1 text-xs text-zinc-400">{open.reason}{open.ticket ? ` · ${open.ticket}` : ""}</p>
            {open.status === "active" && <p className="mt-1 text-xs text-zinc-400">Ends {fmt(open.expiresAt)}. It applies to the cockpit and the desktop app, never to API keys.</p>}
            <div className="mt-3 flex gap-2">
              {open.status === "pending" && <button type="button" disabled={busy} className={ghost} onClick={() => void act({ action: "cancel", grantId: open.id }, "Request cancelled.")}>Cancel request</button>}
              {open.status === "active" && <button type="button" disabled={busy} className={ghost} onClick={() => void act({ action: "revoke", grantId: open.id }, "Access ended. You're back on your own role.")}>End access now</button>}
            </div>
          </div>
        ) : (
          <form className="mt-3 rounded-xl border border-white/8 p-4" onSubmit={(e) => { e.preventDefault(); void act({ action: "request", role: form.role, minutes: form.minutes, reason: form.reason, ticket: form.ticket || undefined, breakGlass: form.breakGlass }, form.breakGlass ? "Break-glass access is active. Another owner or admin will review it." : "Request sent. Another owner or admin decides.").then((ok) => { if (ok) setForm({ ...form, reason: "", ticket: "" }); }); }}>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-xs text-zinc-400">Role<select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} className={input}>{policy.allowedRoles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r] ?? r}</option>)}</select></label>
              <label className="text-xs text-zinc-400">Minutes ({MIN_MINUTES}–{cap})<input type="number" min={MIN_MINUTES} max={cap} step={15} value={form.minutes} onChange={(e) => setForm({ ...form, minutes: Number(e.target.value) })} className={input} /></label>
              <label className="text-xs text-zinc-400">Ticket or change reference{policy.requireTicket ? " (required)" : ""}<input value={form.ticket} maxLength={120} onChange={(e) => setForm({ ...form, ticket: e.target.value })} placeholder="CHG-1042" className={input} /></label>
            </div>
            <label className="mt-3 block text-xs text-zinc-400">Why you need it<textarea value={form.reason} maxLength={500} rows={2} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Roll back the payments service after the 14:02 incident" className={input} /></label>
            {policy.breakGlass && (
              <label className="mt-3 flex items-start gap-2 text-xs text-zinc-300"><input type="checkbox" checked={form.breakGlass} onChange={(e) => setForm({ ...form, breakGlass: e.target.checked, minutes: Math.min(form.minutes, e.target.checked ? Math.min(BREAK_GLASS_MAX_MINUTES, policy.maxMinutes) : policy.maxMinutes) })} className="mt-0.5" /><span>Break-glass: start now without an approver (up to {Math.min(BREAK_GLASS_MAX_MINUTES, policy.maxMinutes)} minutes). It&apos;s flagged for review and announced to the workspace&apos;s webhooks.</span></label>
            )}
            <button type="submit" disabled={busy} className={`${button} mt-3`}>{form.breakGlass ? "Start break-glass access" : "Ask for access"}</button>
          </form>
        )}
      </section>

      {data.me.isAdmin && (
        <section aria-labelledby="pam-decide">
          <h2 id="pam-decide" className="text-lg font-semibold text-zinc-100">Requests to decide</h2>
          <p className="mt-1 text-xs text-zinc-400">You can&apos;t decide your own request. Only an owner can approve admin access. Unanswered requests lapse after 24 hours.</p>
          {pending.length === 0 ? <p className="mt-3 text-sm text-zinc-400">Nothing waiting.</p> : (
            <ul className="mt-3 divide-y divide-white/[0.07] rounded-xl border border-white/8">{pending.map((g) => (
              <li key={g.id} className="p-4">
                <div className="flex flex-wrap items-center gap-3"><p className="text-sm text-zinc-100">{g.userLabel} asks for {ROLE_LABEL[g.role] ?? g.role}, {g.minutes} minutes</p><Status g={g} /></div>
                <p className="mt-1 text-xs text-zinc-400">{g.reason}{g.ticket ? ` · ${g.ticket}` : ""} · asked {fmt(g.requestedAt)}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <label className="sr-only" htmlFor={`note-${g.id}`}>Note for {g.userLabel}</label>
                  <input id={`note-${g.id}`} value={notes[g.id] ?? ""} maxLength={500} onChange={(e) => setNotes({ ...notes, [g.id]: e.target.value })} placeholder="Note (optional)" className="min-w-[14rem] flex-1 rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 text-xs text-zinc-100" />
                  <button type="button" disabled={busy} className={ghost} onClick={() => void act({ action: "approve", grantId: g.id, note: notes[g.id] }, `Approved. ${g.userLabel} has ${ROLE_LABEL[g.role] ?? g.role} access for ${Math.min(g.minutes, policy.maxMinutes)} minutes.`)}>Approve</button>
                  <button type="button" disabled={busy} className={ghost} onClick={() => void act({ action: "deny", grantId: g.id, note: notes[g.id] }, "Denied.")}>Deny</button>
                </div>
              </li>))}</ul>)}

          <h2 className="mt-8 text-lg font-semibold text-zinc-100">Break-glass to review</h2>
          {reviewQueue.length === 0 ? <p className="mt-3 text-sm text-zinc-400">Nothing to review.</p> : (
            <ul className="mt-3 divide-y divide-white/[0.07] rounded-xl border border-white/8">{reviewQueue.map((g) => (
              <li key={g.id} className="p-4">
                <div className="flex flex-wrap items-center gap-3"><p className="text-sm text-zinc-100">{g.userLabel} used {ROLE_LABEL[g.role] ?? g.role} access</p><Status g={g} /></div>
                <p className="mt-1 text-xs text-zinc-400">{g.reason}{g.ticket ? ` · ${g.ticket}` : ""} · started {fmt(g.requestedAt)}. Check what they did in Audit &amp; Security.</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <label className="sr-only" htmlFor={`review-${g.id}`}>Review note</label>
                  <input id={`review-${g.id}`} value={notes[g.id] ?? ""} maxLength={500} onChange={(e) => setNotes({ ...notes, [g.id]: e.target.value })} placeholder="What you checked and concluded" className="min-w-[14rem] flex-1 rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 text-xs text-zinc-100" />
                  <button type="button" disabled={busy} className={ghost} onClick={() => void act({ action: "review", grantId: g.id, note: notes[g.id] }, "Review recorded.")}>Mark reviewed</button>
                  {g.status === "active" && <button type="button" disabled={busy} className={ghost} onClick={() => void act({ action: "revoke", grantId: g.id, note: notes[g.id] }, "Access revoked.")}>Revoke now</button>}
                </div>
              </li>))}</ul>)}

          <h2 className="mt-8 text-lg font-semibold text-zinc-100">History</h2>
          {(data.grants ?? []).length === 0 ? <p className="mt-3 text-sm text-zinc-400">No requests yet.</p> : (
            <div className="mt-3 overflow-x-auto rounded-xl border border-white/8">
              <table className="w-full text-left text-xs">
                <thead className="text-zinc-400"><tr><th className="p-3 font-medium">Person</th><th className="p-3 font-medium">Role</th><th className="p-3 font-medium">Status</th><th className="p-3 font-medium">Reason</th><th className="p-3 font-medium">Asked</th><th className="p-3 font-medium" /></tr></thead>
                <tbody className="divide-y divide-white/[0.07] text-zinc-200">{(data.grants ?? []).map((g) => (
                  <tr key={g.id}><td className="p-3">{g.userLabel}</td><td className="p-3">{ROLE_LABEL[g.role] ?? g.role} · {g.minutes} min</td><td className="p-3"><Status g={g} /></td><td className="max-w-xs truncate p-3" title={g.reason}>{g.reason}</td><td className="p-3 text-zinc-400">{fmt(g.requestedAt)}</td>
                    <td className="p-3">{g.status === "active" && g.userId !== data.me.userId && <button type="button" disabled={busy} className={ghost} onClick={() => void act({ action: "revoke", grantId: g.id }, "Access revoked.")}>Revoke</button>}</td></tr>))}</tbody>
              </table>
            </div>)}

          {policyDraft && (
            <form className="mt-8 rounded-xl border border-white/8 p-4" onSubmit={(e) => { e.preventDefault(); void act({ action: "policy", ...policyDraft }, "Policy saved."); }}>
              <h2 className="text-lg font-semibold text-zinc-100">Policy</h2>
              <label className="mt-3 flex items-center gap-2 text-sm text-zinc-200"><input type="checkbox" checked={policyDraft.enabled} onChange={(e) => setPolicyDraft({ ...policyDraft, enabled: e.target.checked })} />Let members ask for time-limited higher access</label>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="text-xs text-zinc-400">Longest grant, in minutes ({MIN_MINUTES}–1440)<input type="number" min={MIN_MINUTES} max={1440} step={15} value={policyDraft.maxMinutes} onChange={(e) => setPolicyDraft({ ...policyDraft, maxMinutes: Number(e.target.value) })} className={input} /></label>
                <fieldset className="text-xs text-zinc-400"><legend>Roles members may ask for</legend>
                  <div className="mt-1 flex flex-wrap gap-3">{ELEVATABLE_ROLES.map((r) => <label key={r} className="flex items-center gap-1.5 text-zinc-200"><input type="checkbox" checked={policyDraft.allowedRoles.includes(r)} onChange={(e) => setPolicyDraft({ ...policyDraft, allowedRoles: e.target.checked ? [...policyDraft.allowedRoles, r] : policyDraft.allowedRoles.filter((x) => x !== r) })} />{ROLE_LABEL[r]}</label>)}</div>
                </fieldset>
              </div>
              <label className="mt-3 flex items-center gap-2 text-sm text-zinc-200"><input type="checkbox" checked={policyDraft.requireTicket} onChange={(e) => setPolicyDraft({ ...policyDraft, requireTicket: e.target.checked })} />Require a ticket or change reference</label>
              <label className="mt-2 flex items-center gap-2 text-sm text-zinc-200"><input type="checkbox" checked={policyDraft.breakGlass} onChange={(e) => setPolicyDraft({ ...policyDraft, breakGlass: e.target.checked })} />Allow break-glass (starts at once for up to {BREAK_GLASS_MAX_MINUTES} minutes, reviewed afterwards)</label>
              <button type="submit" disabled={busy} className={`${button} mt-3`}>Save policy</button>
            </form>
          )}
        </section>
      )}
      <p aria-live="polite" className={`text-sm ${message?.tone === "warn" ? "text-amber-300" : "text-zinc-300"}`}>{message?.text ?? ""}</p>
    </div>
  );
}
