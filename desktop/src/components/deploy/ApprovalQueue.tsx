/**
 * Deployments → Approvals: the requests waiting for your decision, grouped by kind (emergency bypasses,
 * deployments, pull requests to merge). Each row says what it is (pull request title and number, or the
 * deploy's reason), where it goes, who asked, how long it has waited and what approving does. Approve,
 * Reject and Dismiss open a short confirm strip with the reason (it is recorded with your name), so a
 * button is never silently disabled. Several rows can be approved or dismissed at once.
 *
 * Merge requests whose pull request was merged, closed or pushed past are closed by the server before
 * the list is read (lib/releaseops/approvalQueue.ts). When you wrote part of a pull request your approval
 * can't count (two-person rule), so the row says so instead of offering Approve.
 *
 * Inside each group the riskiest request comes first (lib/releaseops/approvalQueueKernel.ts sortByUrgency):
 * Reach's glance for every row is read in one call, then where something already went wrong, then what
 * expires within two hours, then where Reach says look closer, then the longest wait.
 *
 * Approve when ready hands your approval of a deploy to the V19 Agent (lib/approvalHandoff): it approves for
 * you, as your one approval, once its checks pass, the production guard is clear, Watch shows nothing failing
 * and the change window is open, and hands it back if anything riskier appears. The row then says where it stands.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Bot, Check, ExternalLink, FileDiff, Archive, Undo2, X } from "lucide-react";
import { desktopClient, type DeployApprovalRequestView, type HandoffView } from "../../lib/desktopClient";
import { HandoffConditions, handoffError } from "./ApprovalHandoffs";
import { humanError } from "../../lib/errorMessages";
import { openExternal } from "../../lib/notifications";
import { approvalUrgency, groupApprovals, sortByUrgency, summarizeApproval, waitedFor, wroteChangeSentence } from "../../../../lib/releaseops/approvalQueueKernel";
import { ReachBeforeApproval } from "./ReachBeforeApproval";
import { PreviewBeforeApproval, type PreviewData } from "./PreviewBeforeApproval";
import { lookReason } from "../../../../lib/preview/previewKernel";

type Action = "approve" | "reject" | "dismiss" | "handoff";
const ACTION_VERB: Record<Action, string> = { approve: "Approve", reject: "Reject", dismiss: "Dismiss", handoff: "Approve when ready" };
const REASONS: Record<Action, string[]> = {
  handoff: ["Reviewed, approve once it's green", "Small change, approve when safe", "Looked at it, fine once checks pass"],
  approve: ["Reviewed the changes", "Checks are green", "Small, low-risk change"],
  reject: ["Needs changes first", "Wrong target", "Not now"],
  dismiss: ["No longer needed", "Duplicate request", "Handled elsewhere"],
};
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export interface QueueReview { repository: string; number: number }

export function ApprovalQueue({ requests, listState = "ready", envName, preview, onPreviewRecorded, onChanged, onReview, handoffs = null }: {
  requests: DeployApprovalRequestView[];
  /** Until the first answer arrives an empty list means "not known yet", not "nothing waiting". */
  listState?: "loading" | "ready" | "failed";
  envName: (id: string) => string;
  preview: PreviewData | null;
  onPreviewRecorded: () => void;
  onChanged: () => void;
  onReview: (target: QueueReview) => void;
  /** Approval hand-offs: whether they're on, and the ones you made, by request. */
  handoffs?: { on: boolean; byRequest: Record<string, HandoffView> } | null;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<{ id: string; action: Action } | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<{ text: string; error: boolean } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [bulkNote, setBulkNote] = useState("");
  const [reachSeen, setReachSeen] = useState<Record<string, string>>({});
  const noteField = useRef<HTMLInputElement | null>(null);

  const rows = useMemo(() => requests.filter((q) => !q.youApproved).map((q) => {
    const env = envName(q.environmentId);
    const requester = q.requester ?? (q.yours ? "You" : "A member");
    const summary = summarizeApproval({ kind: q.kind ?? "deploy", repositoryFullName: q.repositoryFullName, commitSha: q.commitSha, reason: q.reason ?? "" }, env, q.yours ? "you" : requester);
    return { q, env, requester, summary: q.pull ? { ...summary, title: q.pull.title, number: q.pull.number, targetBranch: q.pull.targetBranch } : summary };
  }), [requests, envName]);
  // One read for every row's Reach glance, so the queue can order by it (rows past 20 read their own).
  const glanceIds = rows.map((row) => row.q.id).slice(0, 20).join(",");
  const [glances, setGlances] = useState<{ ids: string; map: Record<string, { glance: import("../../../../lib/reach/reach").ReachGlance; records: import("../../lib/desktopClient").ReachRecordView[] }> | "failed" } | null>(null);
  useEffect(() => {
    if (!glanceIds) return;
    let live = true;
    void Promise.resolve().then(() => desktopClient.reachGlances(glanceIds.split(","))).then((r) => { if (live) setGlances({ ids: glanceIds, map: r.ok ? r.data.glances : "failed" }); }, () => { if (live) setGlances({ ids: glanceIds, map: "failed" }); });
    return () => { live = false; };
  }, [glanceIds]);
  const glanceMap = glances && glances.ids === glanceIds ? glances.map : null;
  const glanceFor = (id: string) => (!glanceIds.split(",").includes(id) ? undefined : glanceMap === null ? null : glanceMap === "failed" ? "failed" as const : glanceMap[id] ?? "failed" as const);
  const toneFor = (id: string) => { const g = glanceFor(id); return g && g !== "failed" ? g.glance.tone : null; };
  const groups = groupApprovals(rows.map((row) => ({ ...row, kind: row.q.kind, repositoryFullName: row.q.repositoryFullName }))).map((group) => ({ ...group, items: sortByUrgency(group.items, (row) => ({ tone: toneFor(row.q.id), expiresAt: row.q.expiresAt, createdAt: row.q.createdAt })) }));
  const voted = requests.filter((q) => q.youApproved);

  // Rows a bulk approval can include: never an emergency bypass, never one you can't count for.
  const approvable = (id: string) => { const row = rows.find((r) => r.q.id === id); return Boolean(row && row.q.kind !== "bypass" && !row.q.wroteIt); };
  const chosen = rows.filter((row) => selected.has(row.q.id));
  const chosenApprovable = chosen.filter((row) => approvable(row.q.id));

  async function send(q: DeployApprovalRequestView, action: Action, note: string): Promise<{ ok: boolean; text: string }> {
    if (action === "handoff") {
      const h = await desktopClient.handOffApproval(q.id, note).catch(() => ({ ok: false as const, error: "approval_handoffs_unavailable" }));
      if (!h.ok) return { ok: false, text: handoffError(h.error) };
      return { ok: true, text: h.data.handoff.status === "used" ? "Everything already holds, so the Agent approved it for you just now." : "Handed to the Agent. It approves for you once everything holds, and tells you either way." };
    }
    const seen = reachSeen[q.id];
    const r = await (seen && action !== "dismiss" ? desktopClient.decideDeployApproval(q.id, action, note, seen) : desktopClient.decideDeployApproval(q.id, action, note)).catch(() => ({ ok: false as const, error: "deploy_approvals_unavailable" }));
    if (!r.ok) return { ok: false, text: r.error === "approver_wrote_change" && q.kind === "merge" ? wroteChangeSentence(q.pull?.number ?? null) : humanError(r.error, "The decision couldn't be saved. Try again.") };
    if (action === "dismiss") return { ok: true, text: "Dismissed." };
    if (action === "reject") return { ok: true, text: q.yours ? "Withdrawn." : "Rejected. The requester sees your reason." };
    const data = r.data as { status: string; approvals: number; requiredApprovals: number };
    if (data.status !== "approved") return { ok: true, text: `You approved (${data.approvals} of ${data.requiredApprovals}). Waiting for the other approvers.` };
    return { ok: true, text: q.kind === "merge" ? "Approved. The merge check updates on the pull request within seconds." : q.kind === "exception" ? "Approved. The exception counts for this commit for 24 hours; the merge check updates within five minutes." : q.kind === "bypass" ? "Agreed. The requester can make this one emergency deployment within the hour." : q.repositoryFullName.startsWith("change:") ? "Approved. V19 makes the change once every approval is in and the environment's rules allow it." : q.yours ? "Self-approved and recorded as such. You can go ahead now." : "Approved. The requester can deploy now." };
  }

  function start(id: string, action: Action) {
    setOpen({ id, action });
    setErrors((e) => { const next = { ...e }; delete next[id]; return next; });
    queueMicrotask(() => noteField.current?.focus());
  }

  async function confirm(q: DeployApprovalRequestView, action: Action) {
    const note = (notes[q.id] ?? "").trim();
    if (note.length < 3) { setErrors((e) => ({ ...e, [q.id]: "Add a short reason first. It's recorded with your name." })); noteField.current?.focus(); return; }
    setBusy(true);
    try {
      const r = await send(q, action, note);
      if (r.ok) { setOpen(null); setFlash({ text: r.text, error: false }); setSelected((s) => { const n = new Set(s); n.delete(q.id); return n; }); onChanged(); }
      else setErrors((e) => ({ ...e, [q.id]: r.text }));
    } finally { setBusy(false); }
  }

  async function takeBack(handoff: HandoffView) {
    setBusy(true);
    const r = await desktopClient.takeBackHandoff(handoff.id).catch(() => ({ ok: false as const, error: "approval_handoffs_unavailable" }));
    setBusy(false);
    setFlash(r.ok ? { text: "Taken back. It's yours to decide again.", error: false } : { text: humanError(r.error, "Couldn't take it back. Try again."), error: true });
    onChanged();
  }

  async function bulk(action: "approve" | "dismiss") {
    const note = bulkNote.trim();
    if (note.length < 3) { setFlash({ text: "Add a short reason for the selected requests first. It's recorded with your name on each one.", error: true }); return; }
    const targets = action === "approve" ? chosenApprovable : chosen;
    setBusy(true);
    let done = 0;
    const failed: string[] = [];
    try {
      for (const row of targets) {
        const r = await send(row.q, action, note);
        if (r.ok) done += 1; else { failed.push(row.summary.number ? `#${row.summary.number}` : row.summary.title); setErrors((e) => ({ ...e, [row.q.id]: r.text })); }
      }
    } finally { setBusy(false); }
    const skipped = chosen.length - targets.length;
    setFlash({ text: `${action === "approve" ? "Approved" : "Dismissed"} ${done} of ${targets.length}.${skipped ? ` ${skipped} skipped (emergency bypasses and changes you wrote need their own decision).` : ""}${failed.length ? ` Not saved: ${failed.join(", ")}; see the row for why.` : ""}`, error: failed.length > 0 });
    setSelected(new Set()); setBulkNote("");
    onChanged();
  }

  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleGroup = (ids: string[]) => setSelected((s) => { const all = ids.every((id) => s.has(id)); const n = new Set(s); for (const id of ids) { if (all) n.delete(id); else n.add(id); } return n; });

  if (rows.length === 0 && voted.length === 0 && listState === "loading") return <div className="aq"><p className="craft-empty-line px-4 py-3" role="status">Checking what is waiting for your decision…</p></div>;
  if (rows.length === 0 && voted.length === 0 && listState === "failed") return <div className="aq"><p className="craft-empty-line px-4 py-3" role="alert">Couldn't load the approvals waiting for you. Use Refresh to try again.</p></div>;
  if (rows.length === 0 && voted.length === 0) return <div className="aq"><p className="craft-empty-line px-4 py-3">Nothing is waiting for your decision.</p>{flash && <p aria-live="polite" className="aq-flash" data-error={flash.error ? "true" : undefined}>{flash.text}</p>}</div>;
  return (
    <div className="aq">
      {flash && <p aria-live="polite" className="aq-flash" data-error={flash.error ? "true" : undefined}>{flash.text}<button type="button" aria-label="Dismiss message" onClick={() => setFlash(null)}><X size={13} aria-hidden="true" /></button></p>}
      {chosen.length > 0 && (
        <div className="aq-bulk" role="region" aria-label="Selected requests">
          <span className="aq-bulk-count">{chosen.length} selected</span>
          <input aria-label="Reason for the selected requests" value={bulkNote} onChange={(e) => setBulkNote(e.target.value)} placeholder="Reason, recorded on each one" className="aq-input" />
          <button type="button" className="btn-primary btn-sm" disabled={busy || chosenApprovable.length === 0} onClick={() => void bulk("approve")}><Check size={14} aria-hidden="true" />Approve {chosenApprovable.length}</button>
          <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => void bulk("dismiss")}><Archive size={14} aria-hidden="true" />Dismiss {chosen.length}</button>
          <button type="button" className="btn-secondary btn-quiet btn-sm" disabled={busy} onClick={() => setSelected(new Set())}>Clear</button>
        </div>
      )}
      {groups.map((group) => {
        const ids = group.items.map((row) => row.q.id);
        const all = ids.every((id) => selected.has(id));
        return (
          <section key={group.kind} aria-label={group.label} className="aq-group">
            <header className="aq-group-head">
              <label className="aq-check"><input type="checkbox" checked={all} onChange={() => toggleGroup(ids)} aria-label={`Select all ${group.label.toLowerCase()}`} /></label>
              <h3>{group.label}</h3><span className="aq-count">{group.items.length}</span>
              {group.kind === "merge" && <span className="aq-group-note">Approving lets a pull request merge. Nothing deploys until it's released.</span>}
            </header>
            <ul>
              {group.items.map(({ q, env, requester, summary }) => {
                const action = open?.id === q.id ? open.action : null;
                const github = q.repositoryFullName.startsWith("github:");
                // The approver's own look at this commit, offered as a ready reason (recorded like any typed one).
                const ownLook = action === "approve" && preview ? lookReason(preview.visits.filter((visit) => visit.approvalId === q.id), q.commitSha) : null;
                const soon = approvalUrgency({ expiresAt: q.expiresAt }).expiresSoon;
                const handed = handoffs?.byRequest[q.id] ?? null;
                // Approve when ready: deploys someone else asked for, that you could approve yourself.
                const canHandOff = !!handoffs?.on && !handed && (q.kind ?? "deploy") === "deploy" && !q.yours && !q.wroteIt && !q.repositoryFullName.startsWith("change:");
                return (
                  <li key={q.id} className="aq-row" data-kind={summary.kind} data-open={action ? "true" : undefined} data-selected={selected.has(q.id) ? "true" : undefined}>
                    <label className="aq-check"><input type="checkbox" checked={selected.has(q.id)} onChange={() => toggle(q.id)} aria-label={`Select ${summary.title}`} /></label>
                    <div className="aq-body">
                      <p className="aq-title">
                        {summary.kind === "bypass" && <span className="aq-chip" data-danger="true">Emergency bypass</span>}{summary.kind === "exception" && <span className="aq-chip">Exception to merge rules</span>}
                        {soon && <span className="aq-chip" data-soon="true">{soon}</span>}
                        <span className="aq-title-text">{summary.title}</span>
                        {summary.number && <span className="aq-number">#{summary.number}</span>}
                      </p>
                      <p className="aq-meta">
                        <span className="font-mono">{summary.repository}</span>
                        {summary.targetBranch ? <> → <span className="font-mono">{summary.targetBranch}</span> · feeds {env}</> : <> → {env}</>}
                        <span aria-hidden="true"> · </span>
                        <span className="font-mono" title={q.commitSha}>{q.commitSha.slice(0, 7)}</span>
                      </p>
                      <p className="aq-meta">
                        Asked by {requester}{q.automatic ? " (V19 asked automatically when the merge check found it waiting for approval)" : ""} · {waitedFor(q.createdAt)} · {q.approvals} of {q.requiredApprovals} approval{q.requiredApprovals === 1 ? "" : "s"} · expires {when(q.expiresAt)}
                      </p>
                      <ReachBeforeApproval subject={{ approval: q.id }} glanced={glanceFor(q.id)} onSeen={(digest) => setReachSeen((m) => ({ ...m, [q.id]: digest }))} />
                      {q.wroteIt && <p className="aq-note" data-tone="info">{wroteChangeSentence(summary.number)}</p>}
                      {handed && (
                        <div className="aq-handed">
                          <p className="aq-note" data-tone="info"><Bot size={13} aria-hidden="true" /> Handed to the Agent. {handed.headline ?? "It checks within a few minutes."}</p>
                          {handed.conditions.length > 0 && <details><summary className="aho-more">What the Agent checks</summary><HandoffConditions conditions={handed.conditions} /></details>}
                        </div>
                      )}
                      {q.yours && <p className="aq-note">Your own request. You're the only member of this workspace, so you approve it yourself. It's recorded as self-approved and needs a sign-in from the last 12 hours.</p>}
                      {action && (
                        <div className="aq-confirm" role="group" aria-label={`${ACTION_VERB[action]} ${summary.title}`}>
                          <p className="aq-confirm-what">{action === "handoff" ? "The Agent approves this for you, as your one approval, once its checks pass, the production guard is clear, Watch shows nothing failing and the change window is open. If anything riskier appears than what it reaches now, it hands it back to you. You can take it back any time." : action === "approve" ? summary.approving : action === "reject" ? (q.yours ? "Withdraws your request." : "Refuses it. The requester sees your reason.") : "Closes it without approving or rejecting. Nothing is merged or deployed. A new push asks again."}</p>
                          <div className="aq-confirm-row">
                            <input ref={noteField} aria-label="Reason" value={notes[q.id] ?? ""} onChange={(e) => setNotes((n) => ({ ...n, [q.id]: e.target.value }))} onKeyDown={(e) => { if (e.key === "Enter") void confirm(q, action); if (e.key === "Escape") setOpen(null); }} placeholder="Reason, recorded with your name" className="aq-input" />
                            <button type="button" className={action === "approve" || action === "handoff" ? "btn-primary btn-sm" : "btn-secondary btn-sm"} disabled={busy} onClick={() => void confirm(q, action)}>{action === "handoff" ? "Hand it to the Agent" : action === "approve" ? (summary.kind === "bypass" ? "Agree to bypass" : q.yours ? "Approve my request" : "Confirm approval") : action === "reject" ? (q.yours ? "Withdraw" : "Confirm rejection") : "Dismiss"}</button>
                            <button type="button" className="btn-secondary btn-quiet btn-sm" onClick={() => setOpen(null)}>Cancel</button>
                          </div>
                          <div className="aq-reasons">{(action === "approve" && ownLook ? [ownLook, ...REASONS.approve] : REASONS[action]).map((reason) => <button key={reason} type="button" onClick={() => setNotes((n) => ({ ...n, [q.id]: reason }))}>{reason}</button>)}</div>
                        </div>
                      )}
                      {errors[q.id] && <p role="alert" className="aq-error">{errors[q.id]}</p>}

                      {action === "approve" && preview && <PreviewBeforeApproval approval={q} data={preview} onRecorded={onPreviewRecorded} />}
                    </div>
                    <div className="aq-actions">
                      {github && q.pull && <button type="button" data-approval-review={`${summary.repository}#${q.pull.number}`} className="btn-secondary btn-quiet btn-sm" onClick={() => onReview({ repository: `${summary.repository}`, number: q.pull!.number })} title="Files, checks and the merge check, in V19"><FileDiff size={14} aria-hidden="true" />Review</button>}
                      {q.pull && <button type="button" className="aq-icon" aria-label={`Open #${q.pull.number} on GitHub`} title="Open on GitHub" onClick={() => void openExternal(q.pull!.url)}><ExternalLink size={14} aria-hidden="true" /></button>}
                      {q.wroteIt
                        ? <span className="aq-needs">Needs someone else</span>
                        : <button type="button" className="btn-primary btn-sm" disabled={busy} aria-pressed={action === "approve"} onClick={() => start(q.id, "approve")}>{summary.kind === "bypass" ? "Agree…" : "Approve…"}</button>}
                      {canHandOff && <button type="button" className="btn-secondary btn-sm" disabled={busy} aria-pressed={action === "handoff"} title="The Agent approves it for you once every check holds" onClick={() => start(q.id, "handoff")}><Bot size={14} aria-hidden="true" />Approve when ready…</button>}
                      {handed && <button type="button" className="btn-secondary btn-sm" disabled={busy} title="Take your approval back from the Agent" onClick={() => void takeBack(handed)}><Undo2 size={14} aria-hidden="true" />Take back</button>}
                      <button type="button" className="btn-secondary btn-sm" disabled={busy} aria-pressed={action === "reject"} onClick={() => start(q.id, "reject")}>{q.yours ? "Withdraw…" : "Reject…"}</button>
                      <button type="button" className="aq-icon" aria-label={`Dismiss ${summary.title}`} title="Dismiss: close it without a decision" disabled={busy} onClick={() => start(q.id, "dismiss")}><Archive size={14} aria-hidden="true" /></button>
                    </div>
                  </li>);
              })}
            </ul>
          </section>);
      })}
      {voted.length > 0 && <p className="aq-voted">You approved {voted.length === 1 ? "one more request" : `${voted.length} more requests`} still waiting for other approvers: {voted.map((q) => `${q.pull ? `#${q.pull.number} ${q.pull.title}` : q.repositoryFullName.replace(/^(github|forgejo):/, "")} → ${envName(q.environmentId)} (${q.approvals} of ${q.requiredApprovals})`).join("; ")}.</p>}
    </div>);
}
