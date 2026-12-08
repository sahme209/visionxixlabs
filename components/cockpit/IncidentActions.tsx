"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { INCIDENT_TRANSITIONS, planTransition, type IncidentStatus, type IncidentTransition } from "@/lib/releaseops/deploymentIncidentLifecycle";

type Evidence = { commit: string; digest: string; generatedAt: string; branchCheckCount: number; changeTicketCount: number };
type Owner = { state: "assigned"; userId: string; displayName: string } | { state: "unassigned" } | { state: "unavailable" };
export type IncidentDetail = {
  workspaceId: string; actorId: string; incidentId: string; releaseId: string; title: string; status: IncidentStatus;
  incidentRevision: string; assignmentRevision: string | null; owner: Owner; canChangeStatus: boolean; canAddUpdate: boolean;
  candidates: Array<{ userId: string; displayName: string }>; candidatesLimited: boolean; attachableEvidence: Evidence | null;
  notes: Array<{ id: string; body: string; recordedAt: string; authoredByYou: boolean; evidence?: Evidence }>; notesLimited: boolean;
};

/** Same wording as the desktop app's Tickets view. */
export const STATUS_ACTION_LABELS: Record<IncidentTransition, string> = {
  mitigate: "Mark mitigated", resolve: "Resolve incident", reopen: "Reopen incident", wont_fix: "Close without a fix",
};
export function allowedStatusActions(status: IncidentStatus): IncidentTransition[] {
  return INCIDENT_TRANSITIONS.filter((action) => planTransition(status, action, { actorUserId: "", now: new Date(0) }).ok);
}

const errorText: Record<string, string> = {
  incident_transition_changed: "Someone else changed this incident. The latest details are shown; try again.",
  incident_assignment_changed: "Someone else changed the owner. The latest details are shown; try again.",
  incident_assignment_owner_unavailable: "That person can no longer own incidents. Choose someone else.",
  incident_transition_permission_required: "Your role can't change incident status.",
  incident_assignment_permission_required: "Your role can't assign incident owners.",
  incident_update_permission_required: "Your role can't add investigation updates.",
  incident_update_evidence_changed: "The release evidence changed. Review the new snapshot and add the update again.",
  workspace_changed: "Your workspace changed. Reload the page and start again in the selected workspace.",
  auth_required: "Sign in again to continue. Your note is kept.",
};
/** Sent by the Recovery picture: open this incident's actions where they already are on the page. */
export const OPEN_INCIDENT = "v19:open-incident";

const notConfirmed = "The change was not confirmed. Your input is kept; trying again uses the same request.";
const button = "rounded-md border border-white/15 px-2.5 py-1 text-xs text-zinc-200 hover:bg-white/5 disabled:opacity-60";

/**
 * Investigate, assign and change the status of a deployment incident from the web cockpit, the same actions as
 * the desktop app's Tickets view. Each action keeps one request identity while its input is unchanged, so a lost
 * reply never applies twice.
 */
export function IncidentActions({ incidentId, reference }: { incidentId: string; reference: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<IncidentDetail>();
  const [loadError, setLoadError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [confirming, setConfirming] = useState<IncidentTransition>();
  const [owner, setOwner] = useState("");
  const [note, setNote] = useState("");
  const [attach, setAttach] = useState(false);
  const attempts = useRef(new Map<string, string>());

  const load = useCallback(async () => {
    setLoadError(undefined);
    try {
      const response = await fetch(`/api/control/tickets/incident?incidentId=${encodeURIComponent(incidentId)}`, { cache: "no-store" });
      const body = await response.json().catch(() => undefined) as { ok?: boolean; error?: string; data?: IncidentDetail } | undefined;
      if (!response.ok || !body?.ok || !body.data) { setLoadError(errorText[body?.error ?? ""] ?? "Couldn't load this incident. Try again."); return; }
      setDetail(body.data);
    } catch { setLoadError("Couldn't load this incident. Try again."); }
  }, [incidentId]);

  // Recovery's close-up opens an incident's actions here and brings them into view.
  const anchor = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const onOpen = (event: Event) => {
      if ((event as CustomEvent<{ incidentId?: string }>).detail?.incidentId !== incidentId) return;
      setOpen(true); void load();
      requestAnimationFrame(() => anchor.current?.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
    };
    window.addEventListener(OPEN_INCIDENT, onOpen);
    return () => window.removeEventListener(OPEN_INCIDENT, onOpen);
  }, [incidentId, load]);

  function attemptFor(kind: string, input: unknown) {
    const key = kind + JSON.stringify(input);
    for (const existing of attempts.current.keys()) if (existing.startsWith(kind) && existing !== key) attempts.current.delete(existing);
    if (!attempts.current.has(key)) attempts.current.set(key, crypto.randomUUID());
    return { key, attemptId: attempts.current.get(key)! };
  }

  async function act(kind: "status" | "assign" | "update", input: Record<string, unknown>): Promise<boolean> {
    if (!detail || busy) return false;
    const { key, attemptId } = attemptFor(kind, input);
    const scope = { workspaceId: detail.workspaceId, actorId: detail.actorId, incidentId: detail.incidentId, releaseId: detail.releaseId };
    setBusy(true); setError(undefined);
    try {
      const response = await fetch("/api/control/tickets/incident", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: kind, command: { ...scope, attemptId, ...input } }),
      });
      const body = await response.json().catch(() => undefined) as { ok?: boolean; error?: string } | undefined;
      if (!response.ok || !body?.ok) {
        const code = body?.error ?? "";
        setError(errorText[code] ?? notConfirmed);
        if (response.status === 409 || response.status === 404) { attempts.current.delete(key); await load(); }
        return false;
      }
      attempts.current.delete(key);
      await load();
      router.refresh();
      return true;
    } catch {
      setError(notConfirmed);
      return false;
    } finally { setBusy(false); }
  }

  if (!open) return <><span ref={anchor} data-incident-actions={incidentId} /><button type="button" className={button} onClick={() => { setOpen(true); if (!detail) void load(); }} aria-label={`Investigate incident ${reference}`}>Investigate</button></>;

  const actions = detail ? allowedStatusActions(detail.status) : [];
  const ownerLabel = !detail ? "" : detail.owner.state === "assigned" ? detail.owner.displayName : detail.owner.state === "unassigned" ? "Unassigned" : "No longer in this workspace";

  return <section aria-label={`Incident ${reference}`} className="mt-3 w-full space-y-4 rounded-lg border border-white/10 bg-white/[0.02] p-4 text-left">
    {!detail && !loadError && <p role="status" className="cockpit-loading">Loading incident…</p>}
    {loadError && <p role="alert" className="text-xs text-amber-300">{loadError} <button type="button" className="underline" onClick={() => void load()}>Retry</button></p>}
    {detail && <>
      <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
        <span>Status <span className="text-zinc-200">{detail.status.replaceAll("_", " ")}</span></span>
        <span>·</span>
        <span>Owner <span className="text-zinc-200">{ownerLabel}</span></span>
      </div>

      {detail.canChangeStatus && <div className="space-y-2" aria-label="Change incident status" role="group">
        {confirming
          ? <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300">
            <span>{STATUS_ACTION_LABELS[confirming]} for {detail.title || reference}?</span>
            <button type="button" className={button} disabled={busy} onClick={async () => {
              if (await act("status", { action: confirming, previousStatus: detail.status, expectedRevision: detail.incidentRevision })) setConfirming(undefined);
            }}>{busy ? "Saving…" : "Confirm status change"}</button>
            <button type="button" className="text-xs text-zinc-400 hover:text-zinc-200" disabled={busy} onClick={() => setConfirming(undefined)}>Cancel</button>
          </div>
          : actions.length > 0
            ? <div className="flex flex-wrap gap-2">{actions.map((action) => <button key={action} type="button" className={button} onClick={() => setConfirming(action)}>{STATUS_ACTION_LABELS[action]}</button>)}</div>
            : <p className="text-xs text-zinc-500">This incident is closed. No status changes are available.</p>}
      </div>}

      {detail.canChangeStatus && <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
        event.preventDefault();
        if (!owner) return;
        void act("assign", { incidentRevision: detail.incidentRevision, expectedAssignmentRevision: detail.assignmentRevision, ownerUserId: owner === "clear" ? null : owner })
          .then((ok) => { if (ok) setOwner(""); });
      }}>
        <label className="space-y-1 text-xs text-zinc-400"><span>{detail.owner.state === "unassigned" ? "Assign owner" : "Change owner"}</span>
          <select className="block rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-sm text-zinc-200" value={owner} disabled={busy} onChange={(e) => setOwner(e.target.value)}>
            <option value="">Choose a workspace member</option>
            <option value="clear">Unassigned</option>
            {detail.candidates.map((c) => <option key={c.userId} value={c.userId}>{c.displayName}</option>)}
          </select>
        </label>
        <button type="submit" className={button} disabled={busy || !owner}>{busy ? "Saving…" : "Save owner"}</button>
        {detail.candidatesLimited && <p className="w-full text-[12px] text-zinc-500">Showing the first 100 people who can own incidents.</p>}
      </form>}
      {!detail.canChangeStatus && <p className="text-xs text-zinc-500">Owners, admins and operators can change status and assign owners.</p>}

      <div className="space-y-2" aria-label="Investigation updates" role="region">
        <h3 className="text-xs font-semibold text-zinc-200">Investigation updates</h3>
        {detail.notes.length === 0 && <p className="cockpit-empty-line">No investigation updates yet.</p>}
        <ul className="space-y-2">{detail.notes.map((n) => <li key={n.id} className="rounded-md border border-white/[0.06] p-2 text-xs">
          <p className="whitespace-pre-wrap text-zinc-200">{n.body}</p>
          <p className="mt-1 text-zinc-500">{n.authoredByYou ? "You" : "Workspace member"} · <time dateTime={n.recordedAt}>{new Date(n.recordedAt).toLocaleString()}</time>
            {n.evidence && <> · Release evidence <code>{n.evidence.commit.slice(0, 12)}</code></>}</p>
        </li>)}</ul>
        {detail.notesLimited && <p className="text-[12px] text-zinc-500">Showing the latest 20 updates.</p>}
        {detail.canAddUpdate && <form className="space-y-2" onSubmit={(event) => {
          event.preventDefault();
          const body = note.trim();
          if (!body) return;
          const evidence = attach && detail.attachableEvidence ? { commit: detail.attachableEvidence.commit, digest: detail.attachableEvidence.digest } : undefined;
          void act("update", { body, ...(evidence && { evidence }) }).then((ok) => { if (ok) { setNote(""); setAttach(false); } });
        }}>
          <textarea className="w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200" aria-label="Investigation note"
            placeholder="Add an investigation note…" rows={2} maxLength={1200} value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} />
          {detail.attachableEvidence && <label className="flex items-center gap-2 text-xs text-zinc-400">
            <input type="checkbox" checked={attach} disabled={busy} onChange={(e) => setAttach(e.target.checked)} />
            Attach the release evidence snapshot (commit <code>{detail.attachableEvidence.commit.slice(0, 12)}</code>, {detail.attachableEvidence.branchCheckCount} branch checks, {detail.attachableEvidence.changeTicketCount} change tickets)
          </label>}
          <button type="submit" className={button} disabled={busy || !note.trim()}>{busy ? "Adding update…" : "Add update"}</button>
        </form>}
      </div>
    </>}
    {error && <p role="alert" className="text-xs text-amber-300">{error}</p>}
    <button type="button" className="text-xs text-zinc-400 hover:text-zinc-200" disabled={busy} onClick={() => { setOpen(false); setConfirming(undefined); setError(undefined); }}>Close</button>
  </section>;
}
