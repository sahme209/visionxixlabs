"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { reachSeenFor } from "@/lib/reach/reachSeen";

const ERRORS: Record<string, string> = {
  approval_reason_required: "Say why in a few words first. It is kept with your approval.",
  rejection_reason_required: "Say what needs to change. The requester sees it.",
  self_approval_forbidden: "You asked for this approval, so someone else has to decide it.",
  approver_wrote_change: "You wrote part of this change, so you can't approve it.",
  not_in_approver_group: "Only members of this environment's approver group can decide.",
  workspace_admin_required: "Only owners and admins can decide.",
  approver_rule_changed: "The approver rule changed since this was asked. Ask for approval again.",
  request_not_found: "This request is gone. Reload the page.",
};

/** Approve or ask for changes on a merge approval, right where the pull request is reviewed. */
export function PullApprovalDecision({ approvalId }: { approvalId: string }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [message, setMessage] = useState<string>();

  async function decide(decision: "approve" | "reject") {
    setBusy(decision);
    const res = await fetch(`/api/control/deploy-approvals/${encodeURIComponent(approvalId)}/decide`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision, note, ...(reachSeenFor(approvalId) ? { reachDigest: reachSeenFor(approvalId) } : {}) }) }).catch(() => null);
    const data = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string; message?: string } | null : null;
    setBusy(null);
    if (res?.ok && data?.ok) { router.refresh(); return; }
    setMessage(data?.message ?? ERRORS[data?.error ?? ""] ?? "That didn't go through. Try again.");
  }

  return (
    <div className="mt-2 space-y-2">
      <label className="block text-xs text-zinc-400" htmlFor={`note-${approvalId}`}>Reason (kept with your decision)</label>
      <textarea id={`note-${approvalId}`} value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100" />
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy !== null} onClick={() => void decide("approve")} className="cockpit-btn cockpit-btn-primary disabled:opacity-50">{busy === "approve" ? "Approving…" : "Approve"}</button>
        <button type="button" disabled={busy !== null} onClick={() => void decide("reject")} className="cockpit-btn disabled:opacity-50">{busy === "reject" ? "Sending…" : "Request changes"}</button>
      </div>
      {message && <p role="alert" className="text-xs text-zinc-200">{message}</p>}
    </div>
  );
}
