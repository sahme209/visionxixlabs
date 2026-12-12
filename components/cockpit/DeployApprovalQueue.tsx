"use client";
/**
 * Cockpit Governance → Approvals: deploy, merge and emergency-bypass requests in one grouped queue, the same
 * as desktop Deployments → Approvals (desktop/src/components/deploy/ApprovalQueue.tsx). Each row says what it
 * is (pull request title and number, or the deploy's reason), where it goes, who asked, how long it has waited
 * and what approving does. Approve, Reject and Dismiss open a confirm strip with the reason; several rows can
 * be approved or dismissed at once. A row for a pull request the reader wrote says their approval can't count
 * (two-person rule) instead of offering Approve. Merged, closed or pushed-past pull requests' requests are
 * closed by the server before the page is read (lib/releaseops/approvalQueue.ts).
 */
import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { Archive, Check, ExternalLink, FileDiff, X } from "lucide-react";
import { reachSeenFor } from "@/lib/reach/reachSeen";
import { groupApprovals, wroteChangeSentence, type ApprovalKind } from "@/lib/releaseops/approvalQueueKernel";

export interface QueueItem {
  id: string;
  kind: ApprovalKind;
  title: string;
  number: number | null;
  repository: string;
  targetBranch: string | null;
  environment: string;
  commitSha: string;
  requester: string;
  automatic: boolean;
  waited: string;
  approvals: number;
  required: number;
  expires: string;
  /** "Expires in 40 min" when it runs out within two hours, else null. */
  soon?: string | null;
  approving: string;
  wroteIt: boolean;
  isRequester: boolean;
  /** Null when the reader may decide; otherwise who decides. */
  decidedBy: string | null;
  reviewHref: string | null;
  githubUrl: string | null;
}

type Action = "approve" | "reject" | "dismiss";
const REASONS: Record<Action, string[]> = {
  approve: ["Reviewed the changes", "Checks are green", "Small, low-risk change"],
  reject: ["Needs changes first", "Wrong target", "Not now"],
  dismiss: ["No longer needed", "Duplicate request", "Handled elsewhere"],
};
const ERRORS: Record<string, string> = {
  approval_reason_required: "Say why you approve. It's recorded with your name.",
  rejection_reason_required: "Say why you reject it; the requester sees your reason.",
  dismiss_reason_required: "Say why you dismiss it. It's recorded with your name.",
  already_approved_by_you: "You already approved this.",
  request_expired: "This request expired.",
  request_not_pending: "This request was already decided or closed.",
  not_in_approver_group: "Only members of this environment's approver group can decide.",
  workspace_admin_required: "Only owners and admins can decide this.",
  approver_rule_changed: "Who may approve changed after this was requested. Ask for approval again.",
  self_approval_forbidden: "You asked for this; someone else must decide.",
};

async function post(id: string, decision: Action, note: string) {
  const res = await fetch(`/api/control/deploy-approvals/${encodeURIComponent(id)}/decide`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision, note, ...(decision !== "dismiss" && reachSeenFor(id) ? { reachDigest: reachSeenFor(id) } : {}) }) }).catch(() => null);
  const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string; message?: string; data?: { status: string; approvals?: number; requiredApprovals?: number } } | null : null;
  return { ok: Boolean(res?.ok && body?.ok), body };
}

export function DeployApprovalQueue({ items, extras }: { items: QueueItem[]; /** Per row: preview looks and the Reach picture, rendered by the page. */ extras?: Record<string, ReactNode> }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<{ id: string; action: Action } | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<{ text: string; error: boolean } | null>(null);
  const [bulkNote, setBulkNote] = useState("");
  const [gone, setGone] = useState<Set<string>>(new Set());
  const field = useRef<HTMLInputElement | null>(null);

  const visible = items.filter((item) => !gone.has(item.id));
  const groups = groupApprovals(visible);
  const chosen = visible.filter((item) => selected.has(item.id) && item.decidedBy === null);
  const approvable = chosen.filter((item) => item.kind !== "bypass" && !item.wroteIt && !item.isRequester);

  function errorText(item: QueueItem, body: { error?: string; message?: string } | null) {
    if (body?.error === "approver_wrote_change") return item.kind === "merge" ? wroteChangeSentence(item.number) : body.message ?? "You worked on this change, so someone else must approve it.";
    if (body?.error === "change_writers_unverifiable" && body.message) return body.message;
    return ERRORS[body?.error ?? ""] ?? "The decision couldn't be saved. Try again.";
  }
  function doneText(item: QueueItem, action: Action, data?: { status: string; approvals?: number; requiredApprovals?: number }) {
    if (action === "dismiss") return "Dismissed.";
    if (action === "reject") return "Rejected. The requester sees your reason.";
    if (data?.status !== "approved") return `You approved (${data?.approvals ?? 1} of ${data?.requiredApprovals ?? item.required}). Waiting for the other approvers.`;
    return item.kind === "merge" ? "Approved, it can merge now. The merge check on the pull request updates within seconds." : item.kind === "exception" ? "Approved. The exception counts for this commit for 24 hours; the merge check updates within five minutes." : item.kind === "bypass" ? "Agreed. The requester can make this one emergency deployment within the hour." : item.kind === "change" ? "Approved. V19 makes the change once every approval is in and the environment's rules allow it." : "Approved. The requester can deploy this commit once in the next 24 hours.";
  }

  function start(id: string, action: Action) {
    setOpen({ id, action });
    setErrors((e) => { const n = { ...e }; delete n[id]; return n; });
    queueMicrotask(() => field.current?.focus());
  }
  async function confirm(item: QueueItem, action: Action) {
    const note = (notes[item.id] ?? "").trim();
    if (note.length < 3) { setErrors((e) => ({ ...e, [item.id]: "Add a short reason first. It's recorded with your name." })); field.current?.focus(); return; }
    setBusy(true);
    const r = await post(item.id, action, note);
    setBusy(false);
    if (!r.ok) { setErrors((e) => ({ ...e, [item.id]: errorText(item, r.body) })); return; }
    setOpen(null);
    setFlash({ text: doneText(item, action, r.body?.data), error: false });
    setGone((g) => new Set(g).add(item.id));
    router.refresh();
  }
  async function bulk(action: "approve" | "dismiss") {
    const note = bulkNote.trim();
    if (note.length < 3) { setFlash({ text: "Add a short reason for the selected requests first. It's recorded with your name on each one.", error: true }); return; }
    const targets = action === "approve" ? approvable : chosen;
    setBusy(true);
    let done = 0;
    const failed: string[] = [];
    for (const item of targets) {
      const r = await post(item.id, action, note);
      if (r.ok) { done += 1; setGone((g) => new Set(g).add(item.id)); } else { failed.push(item.number ? `#${item.number}` : item.title); setErrors((e) => ({ ...e, [item.id]: errorText(item, r.body) })); }
    }
    setBusy(false);
    const skipped = chosen.length - targets.length;
    setFlash({ text: `${action === "approve" ? "Approved" : "Dismissed"} ${done} of ${targets.length}.${skipped ? ` ${skipped} skipped (emergency bypasses, your own requests and changes you wrote need their own decision).` : ""}${failed.length ? ` Not saved: ${failed.join(", ")}; see the row for why.` : ""}`, error: failed.length > 0 });
    setSelected(new Set()); setBulkNote("");
    router.refresh();
  }
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleGroup = (ids: string[]) => setSelected((s) => { const all = ids.every((id) => s.has(id)); const n = new Set(s); for (const id of ids) { if (all) n.delete(id); else n.add(id); } return n; });

  return (
    <div className="caq">
      {flash && <p aria-live="polite" className="caq-flash" data-error={flash.error ? "true" : undefined}>{flash.text}<button type="button" aria-label="Dismiss message" onClick={() => setFlash(null)}><X size={13} aria-hidden="true" /></button></p>}
      {chosen.length > 0 && (
        <div className="caq-bulk" role="region" aria-label="Selected requests">
          <strong>{chosen.length} selected</strong>
          <input aria-label="Reason for the selected requests" value={bulkNote} onChange={(e) => setBulkNote(e.target.value)} placeholder="Reason, recorded on each one" className="caq-input" />
          <button type="button" className="cockpit-btn cockpit-btn-primary cockpit-btn-sm" disabled={busy || approvable.length === 0} onClick={() => void bulk("approve")}><Check size={14} aria-hidden="true" />Approve {approvable.length}</button>
          <button type="button" className="cockpit-btn cockpit-btn-sm" disabled={busy} onClick={() => void bulk("dismiss")}><Archive size={14} aria-hidden="true" />Dismiss {chosen.length}</button>
          <button type="button" className="cockpit-btn cockpit-btn-sm" data-variant="quiet" disabled={busy} onClick={() => setSelected(new Set())}>Clear</button>
        </div>
      )}
      {visible.length === 0 && <p className="cockpit-empty" data-tone="green">Nothing left waiting. Decided and dismissed requests stay in Audit.</p>}
      {groups.map((group) => {
        const ids = group.items.filter((item) => item.decidedBy === null).map((item) => item.id);
        return (
          <section key={group.kind} aria-label={group.label} className="caq-group">
            <header className="caq-group-head">
              {ids.length > 0 && <input type="checkbox" checked={ids.every((id) => selected.has(id))} onChange={() => toggleGroup(ids)} aria-label={`Select all ${group.label.toLowerCase()}`} />}
              <h3>{group.label}</h3><span className="caq-count">{group.items.length}</span>
              {group.kind === "merge" && <span className="caq-group-note">Approving lets a pull request merge. Nothing deploys until it&apos;s released.</span>}
            </header>
            <ul>
              {group.items.map((item) => {
                const action = open?.id === item.id ? open.action : null;
                const canDecide = item.decidedBy === null;
                return (
                  <li key={item.id} className="caq-row" data-open={action ? "true" : undefined} data-selected={selected.has(item.id) ? "true" : undefined}>
                    <span className="caq-check">{canDecide && <input type="checkbox" checked={selected.has(item.id)} onChange={() => toggle(item.id)} aria-label={`Select ${item.title}`} />}</span>
                    <div className="caq-body">
                      <p className="caq-title">{item.kind === "bypass" && <span className="caq-chip" data-danger="true">Emergency bypass</span>}{item.kind === "exception" && <span className="caq-chip">Exception to merge rules</span>}{item.soon && <span className="caq-chip" data-soon="true">{item.soon}</span>}<span>{item.title}</span>{item.number && <span className="caq-number">#{item.number}</span>}</p>
                      <p className="caq-meta"><span className="font-mono">{item.repository}</span>{item.targetBranch ? <> → <span className="font-mono">{item.targetBranch}</span> · feeds {item.environment}</> : <> → {item.environment}</>} · <span className="font-mono" title={item.commitSha}>{item.commitSha.slice(0, 7)}</span></p>
                      <p className="caq-meta">Asked by {item.requester}{item.automatic ? " (V19 asked automatically when the merge check found it waiting for approval)" : ""} · {item.waited} · {item.approvals} of {item.required} approval{item.required === 1 ? "" : "s"} · expires {item.expires}</p>
                      {item.wroteIt && <p className="caq-note" data-tone="info">{wroteChangeSentence(item.number)}</p>}
                      {item.isRequester && <p className="caq-note">You asked for this; someone else must approve it. You can withdraw it with Dismiss.</p>}
                      {!canDecide && <p className="caq-note">{item.decidedBy}</p>}
                      {action && (
                        <div className="caq-confirm" role="group" aria-label={`${action} ${item.title}`}>
                          <p className="caq-confirm-what">{action === "approve" ? item.approving : action === "reject" ? "Refuses it. The requester sees your reason." : "Closes it without approving or rejecting. Nothing is merged or deployed. A new push asks again."}</p>
                          <div className="caq-confirm-row">
                            <input ref={field} aria-label="Reason" value={notes[item.id] ?? ""} onChange={(e) => setNotes((n) => ({ ...n, [item.id]: e.target.value }))} onKeyDown={(e) => { if (e.key === "Enter") void confirm(item, action); if (e.key === "Escape") setOpen(null); }} placeholder="Reason, recorded with your name" className="caq-input" />
                            <button type="button" className={action === "approve" ? "cockpit-btn cockpit-btn-primary cockpit-btn-sm" : "cockpit-btn cockpit-btn-sm"} disabled={busy} onClick={() => void confirm(item, action)}>{action === "approve" ? (item.kind === "bypass" ? "Agree to bypass" : "Confirm approval") : action === "reject" ? "Confirm rejection" : "Dismiss"}</button>
                            <button type="button" className="cockpit-btn cockpit-btn-sm" data-variant="quiet" onClick={() => setOpen(null)}>Cancel</button>
                          </div>
                          <div className="caq-reasons">{REASONS[action].map((reason) => <button key={reason} type="button" onClick={() => setNotes((n) => ({ ...n, [item.id]: reason }))}>{reason}</button>)}</div>
                        </div>
                      )}
                      {errors[item.id] && <p role="alert" className="caq-error">{errors[item.id]}</p>}
                      {extras?.[item.id]}
                    </div>
                    <div className="caq-actions">
                      {item.reviewHref && <a className="cockpit-btn cockpit-btn-sm" href={item.reviewHref}><FileDiff size={14} aria-hidden="true" />Review</a>}
                      {item.githubUrl && <a className="caq-icon" href={item.githubUrl} target="_blank" rel="noreferrer" aria-label={`Open #${item.number} on GitHub`} title="Open on GitHub"><ExternalLink size={14} aria-hidden="true" /></a>}
                      {canDecide && (item.wroteIt || item.isRequester
                        ? <span className="caq-needs">Needs someone else</span>
                        : <button type="button" className="cockpit-btn cockpit-btn-primary cockpit-btn-sm" disabled={busy} onClick={() => start(item.id, "approve")}>{item.kind === "bypass" ? "Agree…" : "Approve…"}</button>)}
                      {canDecide && !item.isRequester && <button type="button" className="cockpit-btn cockpit-btn-sm" disabled={busy} onClick={() => start(item.id, "reject")}>Reject…</button>}
                      {(canDecide || item.isRequester) && <button type="button" className="caq-icon" aria-label={`Dismiss ${item.title}`} title="Dismiss: close it without a decision" disabled={busy} onClick={() => start(item.id, "dismiss")}><Archive size={14} aria-hidden="true" /></button>}
                    </div>
                  </li>);
              })}
            </ul>
          </section>);
      })}
    </div>);
}
