"use client";
import { useState } from "react";
import { reachSeenFor } from "@/lib/reach/reachSeen";

/** Approve, reject or dismiss one deploy approval request (dismiss closes it without a decision). */
export function DeployApprovalButtons({ id, isRequester, kind = "deploy" }: { id: string; isRequester: boolean; kind?: string }) {
  const [state, setState] = useState<{ kind: "idle" | "busy" } | { kind: "done"; text: string } | { kind: "error"; text: string }>({ kind: "idle" });
  const [note, setNote] = useState("");
  const bypass = kind === "bypass";
  if (isRequester) return <span className="text-xs text-zinc-500">You asked for this; someone else must decide.</span>;
  async function decide(decision: "approve" | "reject" | "dismiss") {
    setState({ kind: "busy" });
    const res = await fetch(`/api/control/deploy-approvals/${encodeURIComponent(id)}/decide`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision, ...(note.trim() ? { note: note.trim() } : {}), ...(reachSeenFor(id) ? { reachDigest: reachSeenFor(id) } : {}) }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    if (res?.ok && body?.ok) setState({ kind: "done", text: body.data.status === "approved" ? (bypass ? "Agreed. The requester can make this one emergency deployment within the hour." : "Approved. The requester can deploy this commit once in the next 24 hours.") : body.data.status === "rejected" ? "Rejected." : body.data.status === "dismissed" ? "Dismissed." : `Approval recorded (${body.data.approvals} of ${body.data.requiredApprovals}).` });
    else setState({ kind: "error", text: body?.error === "approval_reason_required" ? "Say why you approve (it is recorded with your name)." : body?.error === "rejection_reason_required" ? "Say why you reject it; the requester sees your reason." : body?.error === "dismiss_reason_required" ? "Say why you dismiss it." : body?.error === "already_approved_by_you" ? "You already approved this." : body?.error === "request_expired" ? "This request expired." : body?.error === "request_not_pending" ? "This request was already decided." : body?.error === "not_in_approver_group" ? "Only members of this environment's approver group can decide." : body?.error === "approver_rule_changed" ? "Who may approve changed after this was requested. Ask for approval again." : (body?.error === "approver_wrote_change" || body?.error === "change_writers_unverifiable") && typeof body?.message === "string" ? body.message : "The decision could not be saved. Try again." });
  }
  if (state.kind === "done") return <span role="status" className="text-xs text-zinc-300">{state.text}</span>;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <input aria-label="Reason for your decision" value={note} onChange={(e) => setNote(e.target.value)} placeholder={bypass ? "Why this emergency is justified" : "Why you approve or reject"} className="w-56 rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-xs text-zinc-100" />
      <button type="button" disabled={state.kind === "busy" || note.trim().length < 3} onClick={() => void decide("approve")} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm disabled:opacity-50">{bypass ? "Agree to bypass" : "Approve"}</button>
      <button type="button" disabled={state.kind === "busy" || note.trim().length < 3} title={note.trim().length < 3 ? "Say why you reject it; the requester sees your reason." : undefined} onClick={() => void decide("reject")} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">Reject</button>
      <button type="button" disabled={state.kind === "busy" || note.trim().length < 3} title="Close it without approving or rejecting" onClick={() => void decide("dismiss")} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">Dismiss</button>
      {note.trim().length < 3 && <span className="text-xs text-zinc-500">Add a reason to decide.</span>}
      {state.kind === "error" && <span role="alert" className="text-xs text-amber-300">{state.text}</span>}
    </span>
  );
}
