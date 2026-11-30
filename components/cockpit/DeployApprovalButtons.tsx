"use client";
import { useState } from "react";

/** Approve or reject one deploy approval request. */
export function DeployApprovalButtons({ id, isRequester }: { id: string; isRequester: boolean }) {
  const [state, setState] = useState<{ kind: "idle" | "busy" } | { kind: "done"; text: string } | { kind: "error"; text: string }>({ kind: "idle" });
  if (isRequester) return <span className="text-xs text-zinc-500">You asked for this; someone else must decide.</span>;
  async function decide(decision: "approve" | "reject") {
    setState({ kind: "busy" });
    const res = await fetch(`/api/control/deploy-approvals/${encodeURIComponent(id)}/decide`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    if (res?.ok && body?.ok) setState({ kind: "done", text: body.data.status === "approved" ? "Approved. The requester can deploy this commit once in the next 24 hours." : body.data.status === "rejected" ? "Rejected." : `Approval recorded (${body.data.approvals} of ${body.data.requiredApprovals}).` });
    else setState({ kind: "error", text: body?.error === "already_approved_by_you" ? "You already approved this." : body?.error === "request_expired" ? "This request expired." : body?.error === "request_not_pending" ? "This request was already decided." : body?.error === "not_in_approver_group" ? "Only members of this environment's approver group can decide." : body?.error === "approver_rule_changed" ? "Who may approve changed after this was requested. Ask for approval again." : "The decision could not be saved. Try again." });
  }
  if (state.kind === "done") return <span role="status" className="text-xs text-zinc-300">{state.text}</span>;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <button type="button" disabled={state.kind === "busy"} onClick={() => void decide("approve")} className="rounded-lg bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-950 disabled:opacity-50">Approve</button>
      <button type="button" disabled={state.kind === "busy"} onClick={() => void decide("reject")} className="rounded-lg border border-white/12 px-3 py-1 text-xs text-zinc-200 disabled:opacity-50">Reject</button>
      {state.kind === "error" && <span role="alert" className="text-xs text-amber-300">{state.text}</span>}
    </span>
  );
}
