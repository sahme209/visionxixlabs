/**
 * Settings → Privileged access: the same just-in-time access and access reviews as the cockpit's
 * Privileged access page. Anyone can ask for a higher role for a limited time; owners and admins decide
 * requests, review break-glass use, set the policy and run access reviews. The server rechecks every rule
 * against the person's membership role and records each step in the audit log.
 */
import { useCallback, useEffect, useState } from "react";
import { SkeletonRows } from "./SkeletonRows";
import { Notice } from "./Notice";
import { SetupAssist } from "./SetupAssist";
import { BorrowedTime } from "./BorrowedTime";
import { desktopClient, type AccessReviewCampaignView, type AccessReviewItemView, type PrivilegedAccessData } from "../lib/desktopClient";
import { BREAK_GLASS_MAX_MINUTES, ELEVATABLE_ROLES, MIN_MINUTES, privilegedAccessErrorText } from "../../../lib/iam/privilegedAccess";
import { BUILT_IN_ROLES, accessReviewErrorText } from "../../../lib/iam/accessReviewShared";
import { lastRunText, reviewScheduleSummary, type ReviewScheduleView } from "../../../lib/iam/accessReviewSchedule";
import { openCockpitPage } from "../lib/cockpitLinks";
import { accessApplyResultLabel, playbookRoleLabel } from "../lib/releaseLabels";

const ROLE_LABEL: Record<string, string> = { admin: "Admin", operator: "Operator", security_reviewer: "Security reviewer", finance_viewer: "Finance viewer" };
const field = "mt-1 block w-full rounded-md border border-white/10 bg-black/30 px-2 py-1.5 text-xs text-zinc-100";
/** Scrolls the note box of one request or review into view and puts the cursor in it. */
function bringIntoView(id: string) {
  const node = document.getElementById(id);
  if (!node) return;
  const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  node.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "center" });
  node.focus({ preventScroll: true });
}
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "—");
type Note = { tone: "ok" | "error"; text: string } | null;

export function PrivilegedAccessPanel() {
  const [data, setData] = useState<PrivilegedAccessData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState({ role: "operator", minutes: 60, reason: "", ticket: "", breakGlass: false });
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [policy, setPolicy] = useState<PrivilegedAccessData["policy"] | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await desktopClient.getPrivilegedAccess();
    if (!r.ok) { setLoadError(privilegedAccessErrorText(r.error)); return; }
    setLoadError(null); setData(r.data); setPolicy((p) => p ?? r.data.policy);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function act(body: Record<string, unknown>, success: string) {
    setBusy(true); setNote(null);
    try {
      const r = await desktopClient.privilegedAccessAction(body);
      if (r.ok) { setNote({ tone: "ok", text: success }); await load(); return true; }
      setNote({ tone: "error", text: privilegedAccessErrorText(r.error) }); return false;
    } catch { setNote({ tone: "error", text: privilegedAccessErrorText(undefined) }); return false; }
    finally { setBusy(false); }
  }

  if (loadError) return <Notice tone="warning" onRetry={() => void load()}>{loadError}</Notice>;
  if (!data) return <SkeletonRows rows={3} label="Loading time-limited access…" />;
  const open = data.mine.find((g) => g.status === "pending" || g.status === "active") ?? null;
  const cap = form.breakGlass ? Math.min(BREAK_GLASS_MAX_MINUTES, data.policy.maxMinutes) : data.policy.maxMinutes;
  const pending = (data.grants ?? []).filter((g) => g.status === "pending" && g.userId !== data.me.userId);
  const toReview = (data.grants ?? []).filter((g) => g.needsReview && g.userId !== data.me.userId);

  return (
    <div className="space-y-4">
      {data.policy.enabled && <BorrowedTime grants={data.grants ?? data.mine} standing={data.me.isAdmin ? data.standing : undefined} viewer={data.me} onStep={(step, grantId) => {
        if (step.kind === "give_back") void act({ action: "revoke", grantId }, "Access ended. You're back on your own role.");
        else if (step.kind === "cancel") void act({ action: "cancel", grantId }, "Request cancelled.");
        else if (step.kind === "end") void act({ action: "revoke", grantId }, "Access revoked.");
        else bringIntoView(step.kind === "review" ? `pam-review-${grantId}` : `pam-note-${grantId}`);
      }} />}
      <div>
        <h3 className="text-sm font-medium text-zinc-100">Your access</h3>
        {!data.policy.enabled ? <p className="mt-1 text-xs text-zinc-400">Time-limited access isn&apos;t turned on for this workspace.{data.me.isAdmin ? " Turn it on in the policy below." : " An owner or admin can turn it on."}</p>
          : open ? (
            <div className="mt-2 rounded-md border border-white/10 p-3 text-xs">
              <p className="text-zinc-100">{ROLE_LABEL[open.role] ?? open.role} for {open.minutes} minutes · {open.status === "active" ? `active, ${open.minutesLeft} min left` : open.status}{open.breakGlass ? " · break-glass" : ""}</p>
              <p className="mt-1 text-zinc-400">{open.reason}{open.ticket ? ` · ${open.ticket}` : ""}</p>
              <div className="mt-2 flex gap-2">
                {open.status === "pending" && <button type="button" className="btn-secondary" disabled={busy} onClick={() => void act({ action: "cancel", grantId: open.id }, "Request cancelled.")}>Cancel request</button>}
                {open.status === "active" && <button type="button" className="btn-secondary" disabled={busy} onClick={() => void act({ action: "revoke", grantId: open.id }, "Access ended. You're back on your own role.")}>End access now</button>}
              </div>
            </div>
          ) : (
            <form className="mt-2 space-y-2 rounded-md border border-white/10 p-3" onSubmit={(e) => { e.preventDefault(); void act({ action: "request", role: form.role, minutes: form.minutes, reason: form.reason, ticket: form.ticket || undefined, breakGlass: form.breakGlass }, form.breakGlass ? "Break-glass access is active and flagged for review." : "Request sent. Another owner or admin decides.").then((ok) => { if (ok) setForm({ ...form, reason: "", ticket: "" }); }); }}>
              <SetupAssist task="privileged_access_request" onApply={(v) => setForm((f) => ({ ...f, ...(typeof v.role === "string" ? { role: v.role } : {}), ...(typeof v.minutes === "string" ? { minutes: Number(v.minutes) } : {}), ...(typeof v.reason === "string" ? { reason: v.reason } : {}), ...(typeof v.ticket === "string" ? { ticket: v.ticket } : {}) }))} options={{
                role: data.policy.allowedRoles.map((r) => ({ value: r, label: ROLE_LABEL[r] ?? r })),
                minutes: Array.from({ length: Math.floor(data.policy.maxMinutes / 15) }, (_, i) => String((i + 1) * 15)).filter((m) => Number(m) >= MIN_MINUTES).map((m) => ({ value: m, label: `${m} minutes` })),
              }} />
              <div className="grid gap-2 sm:grid-cols-3">
                <label className="text-xs text-zinc-400">Role<select className={field} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>{data.policy.allowedRoles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r] ?? r}</option>)}</select></label>
                <label className="text-xs text-zinc-400">Minutes ({MIN_MINUTES}–{cap})<input className={field} type="number" min={MIN_MINUTES} max={cap} step={15} value={form.minutes} onChange={(e) => setForm({ ...form, minutes: Number(e.target.value) })} /></label>
                <label className="text-xs text-zinc-400">Ticket{data.policy.requireTicket ? " (required)" : ""}<input className={field} maxLength={120} value={form.ticket} onChange={(e) => setForm({ ...form, ticket: e.target.value })} /></label>
              </div>
              <label className="block text-xs text-zinc-400">Why you need it<textarea className={field} rows={2} maxLength={500} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></label>
              {data.policy.breakGlass && <label className="flex items-start gap-2 text-xs text-zinc-300"><input type="checkbox" checked={form.breakGlass} onChange={(e) => setForm({ ...form, breakGlass: e.target.checked })} />Break-glass: start now without an approver, up to {Math.min(BREAK_GLASS_MAX_MINUTES, data.policy.maxMinutes)} minutes, reviewed afterwards</label>}
              <button type="submit" className="btn-primary" disabled={busy}>{form.breakGlass ? "Start break-glass access" : "Ask for access"}</button>
            </form>
          )}
      </div>

      {data.me.isAdmin && (
        <>
          <div>
            <h3 className="text-sm font-medium text-zinc-100">Requests to decide ({pending.length})</h3>
            <p className="text-xs text-zinc-500">Not your own. Only an owner can approve admin access.</p>
            <ul className="mt-2 space-y-2">{pending.map((g) => (
              <li key={g.id} className="rounded-md border border-white/10 p-3 text-xs">
                <p className="text-zinc-100">{g.userLabel} asks for {ROLE_LABEL[g.role] ?? g.role}, {g.minutes} minutes</p>
                <p className="text-zinc-400">{g.reason}{g.ticket ? ` · ${g.ticket}` : ""} · {when(g.requestedAt)}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <input id={`pam-note-${g.id}`} aria-label={`Note for ${g.userLabel}`} className="min-w-[10rem] flex-1 rounded-md border border-white/10 bg-black/30 px-2 py-1 text-xs text-zinc-100" placeholder="Note (optional)" value={notes[g.id] ?? ""} onChange={(e) => setNotes({ ...notes, [g.id]: e.target.value })} />
                  <button type="button" className="btn-secondary" disabled={busy} onClick={() => void act({ action: "approve", grantId: g.id, note: notes[g.id] }, "Approved.")}>Approve</button>
                  <button type="button" className="btn-secondary" disabled={busy} onClick={() => void act({ action: "deny", grantId: g.id, note: notes[g.id] }, "Denied.")}>Deny</button>
                </div>
              </li>))}</ul>
          </div>
          <div>
            <h3 className="text-sm font-medium text-zinc-100">Break-glass to review ({toReview.length})</h3>
            <ul className="mt-2 space-y-2">{toReview.map((g) => (
              <li key={g.id} className="rounded-md border border-white/10 p-3 text-xs">
                <p className="text-zinc-100">{g.userLabel} used {ROLE_LABEL[g.role] ?? g.role} access · {g.status}</p>
                <p className="text-zinc-400">{g.reason} · {when(g.requestedAt)}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <input id={`pam-review-${g.id}`} aria-label="Review note" className="min-w-[10rem] flex-1 rounded-md border border-white/10 bg-black/30 px-2 py-1 text-xs text-zinc-100" placeholder="What you checked" value={notes[g.id] ?? ""} onChange={(e) => setNotes({ ...notes, [g.id]: e.target.value })} />
                  <button type="button" className="btn-secondary" disabled={busy} onClick={() => void act({ action: "review", grantId: g.id, note: notes[g.id] }, "Review recorded.")}>Mark reviewed</button>
                  {g.status === "active" && <button type="button" className="btn-secondary" disabled={busy} onClick={() => void act({ action: "revoke", grantId: g.id }, "Access revoked.")}>Revoke now</button>}
                </div>
              </li>))}</ul>
          </div>
          {policy && (
            <form className="space-y-2 rounded-md border border-white/10 p-3" onSubmit={(e) => { e.preventDefault(); void act({ action: "policy", ...policy }, "Policy saved."); }}>
              <h3 className="text-sm font-medium text-zinc-100">Policy</h3>
              <label className="flex items-center gap-2 text-xs text-zinc-200"><input type="checkbox" checked={policy.enabled} onChange={(e) => setPolicy({ ...policy, enabled: e.target.checked })} />Let members ask for time-limited higher access</label>
              <label className="block text-xs text-zinc-400">Longest grant in minutes<input className={field} type="number" min={MIN_MINUTES} max={1440} step={15} value={policy.maxMinutes} onChange={(e) => setPolicy({ ...policy, maxMinutes: Number(e.target.value) })} /></label>
              <div className="flex flex-wrap gap-3 text-xs text-zinc-200">{ELEVATABLE_ROLES.map((r) => <label key={r} className="flex items-center gap-1"><input type="checkbox" checked={policy.allowedRoles.includes(r)} onChange={(e) => setPolicy({ ...policy, allowedRoles: e.target.checked ? [...policy.allowedRoles, r] : policy.allowedRoles.filter((x) => x !== r) })} />{ROLE_LABEL[r]}</label>)}</div>
              <label className="flex items-center gap-2 text-xs text-zinc-200"><input type="checkbox" checked={policy.requireTicket} onChange={(e) => setPolicy({ ...policy, requireTicket: e.target.checked })} />Require a ticket</label>
              <label className="flex items-center gap-2 text-xs text-zinc-200"><input type="checkbox" checked={policy.breakGlass} onChange={(e) => setPolicy({ ...policy, breakGlass: e.target.checked })} />Allow break-glass</label>
              <button type="submit" className="btn-primary" disabled={busy}>Save policy</button>
            </form>
          )}
          <AccessReviewsDesktop />
        </>
      )}
      {note && <p role={note.tone === "error" ? "alert" : "status"} className={`text-xs ${note.tone === "error" ? "text-amber-300" : "text-zinc-300"}`}>{note.text}</p>}
    </div>
  );
}

function AccessReviewsDesktop() {
  const [campaigns, setCampaigns] = useState<AccessReviewCampaignView[] | null>(null);
  const [schedule, setSchedule] = useState<ReviewScheduleView | null>(null);
  const [detail, setDetail] = useState<{ campaign: AccessReviewCampaignView; items: AccessReviewItemView[] } | null>(null);
  const [name, setName] = useState("Quarterly access review");
  const [edits, setEdits] = useState<Record<string, { newRole: string; note: string }>>({});
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await desktopClient.listAccessReviews();
    if (r.ok) { setCampaigns(r.data.campaigns); setSchedule(r.data.schedule ?? null); }
    else setNote({ tone: "error", text: accessReviewErrorText(r.error) });
  }, []);
  const open = useCallback(async (id: string) => { const r = await desktopClient.getAccessReview(id); if (r.ok) setDetail(r.data); }, []);
  useEffect(() => { void load(); }, [load]);

  async function act(body: Record<string, unknown>, success: string) {
    setBusy(true); setNote(null);
    try {
      const r = await desktopClient.accessReviewAction(body);
      if (!r.ok) { setNote({ tone: "error", text: accessReviewErrorText(r.error) }); return; }
      setNote({ tone: "ok", text: success }); await load();
      const id = body.action === "create" ? r.data.id : (body.campaignId as string | undefined);
      if (id) await open(id);
    } catch { setNote({ tone: "error", text: accessReviewErrorText(undefined) }); }
    finally { setBusy(false); }
  }

  async function saveReport(id: string) {
    const r = await desktopClient.getAccessReviewCertification(id);
    if (!r.ok) { setNote({ tone: "error", text: accessReviewErrorText(r.error) }); return; }
    const url = URL.createObjectURL(new Blob([JSON.stringify(r.data, null, 2)], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = `v19-access-review-${id}.json`; a.click(); URL.revokeObjectURL(url);
  }

  if (!campaigns) return note ? <p role="alert" className="text-xs text-amber-300">{note.text}</p> : <SkeletonRows rows={3} label="Loading access reviews…" />;
  return (
    <div className="space-y-3">
      <h3 className="text-sm font-medium text-zinc-100">Access reviews</h3>
      <p className="text-xs text-zinc-400">Certify who still needs access. Decide keep, remove or change for each person, then complete to apply and get a report signed with V19&apos;s published key.</p>
      <p className="text-xs text-zinc-400">{reviewScheduleSummary(schedule)}{lastRunText(schedule) ? ` ${lastRunText(schedule)}` : ""} <button type="button" className="underline" onClick={() => void openCockpitPage("/control/access#access-reviews")}>{schedule?.enabled ? "Change the schedule in the cockpit" : "Set up recurring reviews in the cockpit"}</button></p>
      {!campaigns.some((c) => c.status === "open") && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void act({ action: "create", name }, "Review started."); }}>
          <label className="min-w-[12rem] flex-1 text-xs text-zinc-400">Name<input className={field} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></label>
          <button type="submit" className="btn-primary" disabled={busy}>Start review</button>
        </form>
      )}
      <ul className="space-y-2">{campaigns.map((c) => (
        <li key={c.id} className="flex flex-wrap items-center gap-2 rounded-md border border-white/10 p-3 text-xs">
          <span className="min-w-0 flex-1 text-zinc-100">{c.name} <span className="text-zinc-400">· {c.status}{c.scheduled ? " · scheduled" : ""}{c.overdue ? " · overdue" : ""} · {c.progress.decided}/{c.progress.total} decided{c.signed ? " · signed" : ""}</span></span>
          <button type="button" className="btn-secondary" onClick={() => void open(c.id)}>{c.status === "open" ? "Review" : "View"}</button>
          {c.status === "completed" && <button type="button" className="btn-secondary" onClick={() => void saveReport(c.id)}>Save signed report</button>}
        </li>))}</ul>
      {detail && (
        <div className="rounded-md border border-white/10 p-3">
          <p className="text-xs text-zinc-300">{detail.campaign.name}: {detail.campaign.progress.pending} still to decide</p>
          <ul className="mt-2 space-y-2">{detail.items.map((i) => {
            const e = edits[i.id] ?? { newRole: "", note: "" };
            return (
              <li key={i.id} className="text-xs">
                <p className="text-zinc-100">{i.userLabel} <span className="text-zinc-400">· {playbookRoleLabel(i.role)} · suggests {i.recommendation} · {i.decision}{i.newRole ? ` → ${playbookRoleLabel(i.newRole)}` : ""}{i.applyResult ? ` · ${accessApplyResultLabel(i.applyResult)}` : ""}</span></p>
                <p className="text-zinc-500">{i.reason}</p>
                {detail.campaign.status === "open" && (
                  <div className="mt-1 flex flex-wrap gap-2">
                    <input aria-label={`Note for ${i.userLabel}`} className="min-w-[8rem] flex-1 rounded-md border border-white/10 bg-black/30 px-2 py-1 text-xs text-zinc-100" placeholder="Note" value={e.note} onChange={(ev) => setEdits({ ...edits, [i.id]: { ...e, note: ev.target.value } })} />
                    <button type="button" className="btn-secondary" disabled={busy} onClick={() => void act({ action: "decide", campaignId: detail.campaign.id, itemId: i.id, decision: "keep", note: e.note || undefined }, "Kept.")}>Keep</button>
                    <button type="button" className="btn-secondary" disabled={busy} onClick={() => void act({ action: "decide", campaignId: detail.campaign.id, itemId: i.id, decision: "revoke", note: e.note }, "Marked for removal.")}>Remove</button>
                    <select aria-label={`New role for ${i.userLabel}`} className="rounded-md border border-white/10 bg-black/30 px-2 py-1 text-xs text-zinc-100" value={e.newRole} onChange={(ev) => setEdits({ ...edits, [i.id]: { ...e, newRole: ev.target.value } })}><option value="">New role…</option>{BUILT_IN_ROLES.filter((r) => r !== i.role).map((r) => <option key={r} value={r}>{playbookRoleLabel(r)}</option>)}</select>
                    <button type="button" className="btn-secondary" disabled={busy || !e.newRole} onClick={() => void act({ action: "decide", campaignId: detail.campaign.id, itemId: i.id, decision: "change", newRole: e.newRole, note: e.note }, "Marked for change.")}>Change</button>
                  </div>
                )}
              </li>
            );
          })}</ul>
          {detail.campaign.status === "open" && (
            <div className="mt-3 flex gap-2">
              <button type="button" className="btn-primary" disabled={busy || detail.campaign.progress.pending > 0} onClick={() => void act({ action: "complete", campaignId: detail.campaign.id }, "Review completed, applied and signed.")}>Complete and apply</button>
              <button type="button" className="btn-secondary" disabled={busy} onClick={() => void act({ action: "cancel", campaignId: detail.campaign.id }, "Review cancelled.")}>Cancel review</button>
            </div>
          )}
        </div>
      )}
      {note && <p role={note.tone === "error" ? "alert" : "status"} className={`text-xs ${note.tone === "error" ? "text-amber-300" : "text-zinc-300"}`}>{note.text}</p>}
    </div>
  );
}
