"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { reachSeenFor } from "@/lib/reach/reachSeen";

/** Plain words for every refusal the decision route can give. */
export function gatewayDecisionError(error: unknown, decision: "approve" | "reject"): string {
  switch (error) {
    case "self_approval_forbidden": return "You created this agent's key, so another owner or admin must decide.";
    case "self_approval_team_recently_changed": return "You created this agent's key and the team changed in the last 24 hours, so you can decide it only after a quiet day. A second owner or admin can decide now.";
    case "not_in_approver_group": return "Only this environment's approver group can decide this.";
    case "second_approver_must_differ": return "You gave the first approval. A different admin gives the second.";
    case "approval_reason_required": return "Add a short reason. It's recorded with your name.";
    case "forbidden": return "Only owners and admins of this workspace can decide.";
    case "expired": return "This request expired. The agent has to ask again.";
    case "not_pending": return "This request was already decided or replaced. Refresh to see it.";
    case "agent_key_revoked": return "This agent's key was revoked, so its requests can't be approved.";
    default: return `The ${decision === "approve" ? "approval" : "rejection"} couldn't be saved. Refresh and try again.`;
  }
}

const QUICK = { approve: ["Checked the summary and files", "Expected release"], reject: ["Not expected", "Wrong version"] } as const;

/**
 * Approve or reject one pending agent request. Who can decide is said before any click (`who`);
 * a person who can't decide sees why and who can instead of buttons. The server re-checks everything.
 */
export function AgentGatewayDecision({ organizationId, requestId, who, title }: { organizationId: string; requestId: string; who?: { canDecide: boolean; sentence: string; nobody: boolean } | null; title?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<null | "approve" | "reject">(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const blocked = who ? !who.canDecide : false;
  async function decide(decision: "approve" | "reject") {
    if (note.trim().length < 3) { setError("Add a short reason. It's recorded with your name."); return; }
    setBusy(true); setError(null);
    try {
      const seen = reachSeenFor(requestId);
      const res = await fetch(`/api/agent-gateway/requests/${encodeURIComponent(requestId)}/decision`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ organizationId, decision, note: note.trim(), ...(seen ? { reachDigest: seen } : {}) }) });
      const body = await res.json().catch(() => ({})) as { ok?: boolean; error?: string };
      if (!res.ok || !body.ok) setError(gatewayDecisionError(body.error, decision));
      else { setOpen(null); router.refresh(); }
    } catch { setError(gatewayDecisionError(null, decision)); } finally { setBusy(false); }
  }
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {who ? <p className="flex min-w-0 items-center gap-2 text-[13px] text-zinc-300"><span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${who.canDecide ? "bg-emerald-400" : who.nobody ? "bg-rose-400" : "bg-sky-400"}`} /><span>{who.sentence}</span></p> : <span />}
        {!blocked && open === null && <div className="flex shrink-0 gap-2">
          <button type="button" className="cockpit-btn cockpit-btn-primary" aria-label={title ? `Approve ${title}` : "Approve"} onClick={() => { setOpen("approve"); setError(null); }}>Approve…</button>
          <button type="button" className="cockpit-btn" aria-label={title ? `Reject ${title}` : "Reject"} onClick={() => { setOpen("reject"); setError(null); }}>Reject…</button>
        </div>}
      </div>
      {open && <div className="mt-3 rounded-xl border border-white/10 bg-black/30 p-3">
        <p className="text-[13px] text-zinc-300">{open === "approve" ? "Lets the agent go ahead once. Your name and reason are recorded." : "Stops the agent. Your name and reason are recorded."}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor={`note-${requestId}`}>Reason</label>
          <input id={`note-${requestId}`} autoFocus value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void decide(open); if (e.key === "Escape") setOpen(null); }} placeholder="Reason" maxLength={900} className="min-w-[200px] flex-1 rounded-md border border-white/10 bg-black/30 px-3 py-1.5 text-sm" />
          <button type="button" disabled={busy} className={`cockpit-btn ${open === "approve" ? "cockpit-btn-primary" : "cockpit-btn-danger"}`} onClick={() => void decide(open)}>{open === "approve" ? "Confirm approval" : "Confirm rejection"}</button>
          <button type="button" disabled={busy} className="cockpit-btn cockpit-btn-quiet" onClick={() => { setOpen(null); setError(null); }}>Cancel</button>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">{QUICK[open].map((q) => <button key={q} type="button" className="rounded-full border border-white/10 px-2.5 py-0.5 text-[12px] text-zinc-400 hover:text-zinc-100" onClick={() => setNote(q)}>{q}</button>)}</div>
      </div>}
      {error && <p role="alert" className="mt-2 text-[13px] text-rose-300">{error}</p>}
    </div>
  );
}
