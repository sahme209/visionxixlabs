/**
 * Deployments → Approvals. Approvers decide the deploy approvals, merge approvals and emergency-bypass
 * agreements waiting for them in one grouped queue (ApprovalQueue.tsx: what each is, who asked, what
 * approving does, Review / Approve / Reject / Dismiss, bulk select); requesters follow their own requests ("1 of 2 approvals"). Someone who already
 * approved sees that instead of a second Approve button (the server refuses a second vote too).
 * Agent gateway requests (V19's own release gates, AI coding agents) are listed here too, so a
 * release waiting for approval shows up in the app, not only on the web Agent gateway page.
 */
import { useCallback, useEffect, useState } from "react";
import { desktopClient, type ReachRecordView, type DeployApprovalRequestView, type GatewayApprovalRequestView, type GatewayLookView, type GatewayRequestToCheckView, type HandoffView } from "../../lib/desktopClient";
import { humanError } from "../../lib/errorMessages";
import { DeployGroup, type EnvironmentListItem } from "./deployShared";
import { deployApprovalStage, orderActionFirst } from "../../../../lib/ui/actionFirst";
import { PreviewEvidence, PreviewLook, subjectCandidates, type PreviewData } from "./PreviewBeforeApproval";
import { GATEWAY_LOOK_PHASE_LABEL, lookReason, orderChangesToCheck } from "../../../../lib/preview/previewKernel";
import { ReachBeforeApproval } from "./ReachBeforeApproval";
import { reachRecordSentence } from "../../../../lib/reach/reach";
import "../../../../lib/reach/reach.css";
import { ApprovalQueue, type QueueReview } from "./ApprovalQueue";
import { ApprovalHandoffs } from "./ApprovalHandoffs";
import { ReleasePauses } from "./ReleasePauses";
import { PullDetail } from "../pulls/PullRequestsPanel";

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const progress = (q: Pick<DeployApprovalRequestView, "approvals" | "requiredApprovals">) => `${q.approvals} of ${q.requiredApprovals} approval${q.requiredApprovals === 1 ? "" : "s"}`;
const STATUS: Record<string, string> = { pending: "Waiting", approved: "Approved: you can deploy this commit", rejected: "Rejected", used: "Used by a deployment", voided: "Closed: approvers changed", expired: "Expired" };

const ago = (iso: string) => { const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000)); return minutes < 1 ? "just now" : minutes < 60 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`; };
/** When each look at an agent's request happened: before the decision, or after the agent said it was done. */
function lookTiming(visits: readonly GatewayLookView[]): string | null {
  if (visits.length === 0) return null;
  const counts = new Map<string, number>();
  for (const visit of visits) counts.set(GATEWAY_LOOK_PHASE_LABEL[visit.phase], (counts.get(GATEWAY_LOOK_PHASE_LABEL[visit.phase]) ?? 0) + 1);
  return `Looked at ${[...counts].map(([phase, count]) => `${count === 1 ? "once" : `${count} times`} ${phase}`).join(", ")}.`;
}

/**
 * One request drawn as its path: what is asked, the gate it waits at (one pip per approval needed, filled as they
 * arrive), and the environment behind the gate.
 */
function ApprovalPath({ kind, danger, source, commit, gate, state, to }: { kind: string | null; danger?: boolean; source: string; commit?: string; gate?: { have: number; need: number }; state?: "open" | "closed"; to: string }) {
  const need = gate ? Math.max(1, Math.min(gate.need, 6)) : 0;
  const have = gate ? Math.min(gate.have, need) : 0;
  const resolved = state ?? (gate && have >= need ? "open" : "waiting");
  return (
    <p className="approval-path" data-state={resolved}>
      {kind && <span className="approval-path-kind" data-danger={danger ? "true" : undefined}>{kind}</span>}
      <span className="approval-path-source">{source}{commit && <> @ <span className="font-mono">{commit.slice(0, 12)}</span></>}</span>
      <span className="approval-path-gate" role="img" aria-label={gate ? `${gate.have} of ${gate.need} approval${gate.need === 1 ? "" : "s"}, then ${to}` : `then ${to}`}>
        {Array.from({ length: need }, (_, i) => <i key={i} data-on={i < have ? "true" : undefined} />)}
      </span>
      <span className="approval-path-env">{to}</span>
    </p>);
}

export function DeployApprovalsPanel({ environments, refreshKey = 0 }: { environments: EnvironmentListItem[]; refreshKey?: number }) {
  const [toDecide, setToDecide] = useState<DeployApprovalRequestView[]>([]);
  // "loading" until the first answer, so an empty list is never shown as "nothing waiting" before it is known.
  const [toDecideState, setToDecideState] = useState<"loading" | "ready" | "failed">("loading");
  const [mine, setMine] = useState<DeployApprovalRequestView[]>([]);
  const [gateway, setGateway] = useState<GatewayApprovalRequestView[]>([]);
  const [toCheck, setToCheck] = useState<GatewayRequestToCheckView[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [messages, setMessages] = useState<Record<string, { text: string; error: boolean }>>({});
  // The Reach picture each approver opened, by request: the decision records it (lib/reach).
  const [reachSeen, setReachSeen] = useState<Record<string, string>>({});
  // What each of your decided requests touched when it was decided, and whether the approver had looked.
  const [reachRecords, setReachRecords] = useState<ReachRecordView[]>([]);
  // A pull request opened from its approval row ("Review"): files, checks and the merge check, in V19.
  const [review, setReview] = useState<QueueReview | null>(null);
  /** Review keeps the person where they were: the pull request opens at the top of Approvals (not the top of the page), and Back returns to the row they reviewed. */
  const openReview = useCallback((next: QueueReview) => {
    setReview(next);
    requestAnimationFrame(() => document.getElementById("deploy-approvals")?.scrollIntoView?.({ block: "start" }));
  }, []);
  const returnToReviewed = useCallback((back: QueueReview) => {
    requestAnimationFrame(() => {
      const row = document.querySelector<HTMLElement>(`[data-approval-review="${`${back.repository}#${back.number}`.replace(/["\\]/g, "\\$&")}"]`);
      const target = row ?? document.getElementById("deploy-approvals");
      target?.scrollIntoView?.({ block: row ? "center" : "start" });
      row?.focus({ preventScroll: true });
    });
  }, []);
  // The preview window's registered addresses and the visits recorded on these approvals.
  const [preview, setPreview] = useState<PreviewData | null>(null);
  // Approvals you handed to the Agent (lib/approvalHandoff), and whether hand-offs are switched on here.
  const [handoffs, setHandoffs] = useState<{ on: boolean; isAdmin: boolean; mine: HandoffView[]; byRequest: Record<string, HandoffView> } | null>(null);
  const loadPreview = useCallback(() => {
    void Promise.resolve().then(() => desktopClient.getPreview()).then((r) => { if (r.ok) setPreview(r.data); }, () => undefined);
  }, []);
  const load = useCallback(() => {
    loadPreview();
    void Promise.resolve().then(() => desktopClient.listApprovalHandoffs()).then((r) => { if (r.ok) setHandoffs(r.data); }, () => undefined);
    void Promise.resolve().then(() => desktopClient.listDeployApprovalsToDecide()).then((r) => { if (r.ok) { setToDecide(r.data.requests); setToDecideState("ready"); } else setToDecideState((s) => (s === "ready" ? s : "failed")); }, () => setToDecideState((s) => (s === "ready" ? s : "failed")));
    void Promise.resolve().then(() => desktopClient.listMyDeployApprovals()).then((r) => {
      if (!r.ok) return;
      setMine(r.data.requests);
      const decided = r.data.requests.filter((q) => q.status !== "pending").slice(0, 20).map((q) => q.id);
      if (decided.length) void Promise.resolve().then(() => desktopClient.reachRecords(decided)).then((x) => { if (x.ok) setReachRecords(x.data.records); }, () => undefined);
    }, () => undefined);
    void Promise.resolve().then(() => desktopClient.listGatewayRequestsToDecide()).then((r) => { if (r.ok) { setGateway(r.data.requests); setToCheck(r.data.toCheck ?? []); } }, () => undefined);
  }, [loadPreview]);
  useEffect(() => { load(); }, [load, refreshKey]);
  useEffect(() => { const onFocus = () => load(); window.addEventListener("focus", onFocus); return () => window.removeEventListener("focus", onFocus); }, [load]);
  const envName = (id: string) => environments.find((e) => e.id === id)?.name ?? "environment";

  async function decideGateway(q: GatewayApprovalRequestView, decision: "approve" | "reject") {
    const key = `gw:${q.id}`;
    setBusy(key);
    try {
      const seen = reachSeen[key];
      const r = await (seen ? desktopClient.decideGatewayRequest(q.id, decision, (notes[key] ?? "").trim(), seen) : desktopClient.decideGatewayRequest(q.id, decision, (notes[key] ?? "").trim())).catch(() => ({ ok: false as const, error: "gateway_requests_unavailable" }));
      const text = r.ok
        ? r.data.awaitingSecondApprover ? "You approved. A second owner or admin must approve too." : decision === "approve" ? "Approved. The waiting job continues." : "Rejected. The waiting job stops."
        : humanError(r.error, "The decision couldn't be saved. Try again.");
      setMessages((m) => ({ ...m, [key]: { text, error: !r.ok } }));
      load();
    } finally { setBusy(null); }
  }

  // An approved agent request is worth a row only when its environment has an address to look at, or a look is already on it.
  // What needs eyes first: a result the agent reported as not succeeded, then changes nobody has seen running.
  const checkable = preview ? orderChangesToCheck(toCheck).filter((q) => q.visits.length > 0 || (preview.enabled && subjectCandidates(preview.targets, { kind: "agent_request", id: q.id, environmentId: q.environmentId }).length > 0)) : [];
  // Approved requests you can deploy now come first, then ones still waiting, then decided or lapsed ones.
  const recentMine = orderActionFirst(mine.filter((q) => q.status === "pending" || Date.now() - Date.parse(q.createdAt) < 7 * 86_400_000), deployApprovalStage).slice(0, 10);
  if (review) return <div id="deploy-approvals" aria-label="Approvals"><PullDetail repository={review.repository} number={review.number} backLabel="Approvals" onBack={() => { const back = review; setReview(null); load(); returnToReviewed(back); }} /></div>;
  return (
    <div id="deploy-approvals" aria-label="Approvals">
      <ReleasePauses refreshKey={refreshKey} />
      <DeployGroup label="Waiting for your decision">
        <ApprovalQueue requests={toDecide} listState={toDecideState} envName={envName} preview={preview} onPreviewRecorded={loadPreview} onChanged={load} onReview={openReview} handoffs={handoffs} />
      </DeployGroup>
      {handoffs && (handoffs.on || handoffs.mine.length > 0 || handoffs.isAdmin) && <DeployGroup label="Handed to the Agent">
        <ApprovalHandoffs data={handoffs} environments={environments.map((e) => ({ id: e.id, name: e.name }))} onChanged={load} />
      </DeployGroup>}
      {gateway.length > 0 && <DeployGroup label="Releases and agent requests waiting for you">
        {gateway.map((q) => {
          const key = `gw:${q.id}`;
          const message = messages[key];
          // Your own look at this environment, one press from being the recorded reason for your decision.
          const ownLook = q.who?.canDecide === false ? null : lookReason(q.visits ?? [], null);
          return (
            <div key={q.id} className="flex flex-wrap items-center gap-3 border-b border-white/4.5 px-4 py-3 last:border-b-0">
              <div className="min-w-0 flex-1">
                <p className="text-[14px] font-medium text-zinc-100">{q.headline ?? q.summary}</p>
                <ApprovalPath kind={q.agentName === "v19-desktop-release" ? "Desktop release" : q.agentName} source={q.target} gate={q.awaitingSecondApprover ? { have: 1, need: 2 } : undefined} to={q.environment} />
                {q.who && <p className="mt-1.5 flex items-center gap-2 text-[12px] text-zinc-300"><span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${q.who.canDecide ? "bg-emerald-400" : q.who.nobody ? "bg-rose-400" : "bg-sky-400"}`} />{q.who.sentence}</p>}
                <p className="mt-1 text-xs text-zinc-500">{q.awaitingSecondApprover ? "Approved once, needs a second owner or admin · " : ""}expires {when(q.expiresAt)}</p>
                <details className="mt-1"><summary className="cursor-pointer text-[12px] text-zinc-400 hover:text-zinc-200">Details</summary><p className="mt-1 text-xs leading-5 text-zinc-500">{q.summary}</p></details>
                {message && <p aria-live="polite" className={`mt-1 text-[12px] ${message.error ? "text-amber-300" : "text-zinc-300"}`}>{message.text}</p>}
                {q.who?.canDecide !== false && <ReachBeforeApproval subject={{ gateway: q.id }} onSeen={(digest) => setReachSeen((m) => ({ ...m, [key]: digest }))} />}
                {preview && q.environmentId && <PreviewLook subject={{ kind: "agent_request", id: q.id, environmentId: q.environmentId }} data={preview} visits={q.visits ?? []} onRecorded={load} />}
                {ownLook && (notes[key] ?? "").trim() !== ownLook && <button type="button" data-help-id="deployments.approvals.preview-reason" onClick={() => setNotes((n) => ({ ...n, [key]: ownLook }))} className="mt-1 text-[12px] text-zinc-300 underline decoration-white/20 underline-offset-2 hover:text-zinc-100">Use your look as the reason</button>}
              </div>
              {q.who?.canDecide === false ? null : <span className="flex flex-wrap gap-2">
                <input aria-label="Reason for your decision" value={notes[key] ?? ""} onChange={(e) => setNotes({ ...notes, [key]: e.target.value })} placeholder="Why" className="w-36 rounded-md border border-white/10 bg-black/30 px-2 py-1 text-[12px] text-zinc-100" />
                <button data-help-id="deployments.approvals.approve" type="button" disabled={busy !== null || (notes[key] ?? "").trim().length < 3} title={(notes[key] ?? "").trim().length < 3 ? "Add a short reason first" : undefined} onClick={() => void decideGateway(q, "approve")} className="btn-primary btn-sm">Approve</button>
                <button data-help-id="deployments.approvals.reject" type="button" disabled={busy !== null || (notes[key] ?? "").trim().length < 3} title="Say why first; the reason is recorded" onClick={() => void decideGateway(q, "reject")} className="btn-secondary btn-sm">Reject</button>
              </span>}
            </div>);
        })}
      </DeployGroup>}
      {checkable.length > 0 && <DeployGroup label="Agent changes to check">
        {checkable.map((q) => (
          <div key={q.id} className="border-b border-white/4.5 px-4 py-3 last:border-b-0">
            <ApprovalPath kind={q.agentName} source={q.target} state="open" to={q.environment} />
            <p className="mt-1 text-xs leading-5 text-zinc-500">
              {q.outcome === "succeeded" ? `The agent reported it succeeded ${ago(q.outcomeAt ?? q.decidedAt)}. That is its own report.` : q.outcome ? `The agent reported it ${q.outcome} ${ago(q.outcomeAt ?? q.decidedAt)}.` : `Approved ${ago(q.decidedAt)}. The agent has not reported a result yet.`}
              {lookTiming(q.visits) ? ` ${lookTiming(q.visits)}` : ""}
            </p>
            {preview && <PreviewLook subject={{ kind: "agent_request", id: q.id, environmentId: q.environmentId }} data={preview} visits={q.visits} onRecorded={load} />}
          </div>))}
      </DeployGroup>}
      {recentMine.length > 0 && <DeployGroup label="Your approval requests">
        {recentMine.map((q) => (
          <div key={q.id} className="border-b border-white/4.5 px-4 py-3 last:border-b-0">
            <ApprovalPath kind={q.kind === "bypass" ? "Emergency bypass" : q.kind === "merge" ? "Merge on V19 Code" : q.kind === "exception" ? "Exception to V19 Code merge rules" : null} danger={q.kind === "bypass"} source={q.repositoryFullName} commit={q.commitSha} gate={{ have: q.approvals, need: q.requiredApprovals }} state={q.status === "approved" || q.status === "used" ? "open" : q.status === "pending" ? undefined : "closed"} to={envName(q.environmentId)} />
            <p className="mt-1 text-xs text-zinc-500"><span className={q.status === "approved" ? "text-emerald-300" : q.status === "rejected" ? "text-amber-300" : "text-zinc-300"}>{q.status === "pending" ? `${progress(q)}` : STATUS[q.status] ?? q.status}</span>{q.status === "pending" ? ` · expires ${when(q.expiresAt)}` : ""}{q.decidedNote ? ` · "${q.decidedNote}"` : ""}</p>
            {reachRecords.filter((r) => r.subjectId === q.id).slice(0, 3).map((r) => <p key={`${r.userId}:${r.recordedAt}`} className="rh-record">{reachRecordSentence(r)}</p>)}
            {preview && <PreviewEvidence visits={preview.visits.filter((visit) => visit.approvalId === q.id)} expectedSha={q.commitSha} />}
          </div>))}
      </DeployGroup>}
    </div>);
}
