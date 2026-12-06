/**
 * Deployments → Approvals. Approvers decide the deploy approvals and emergency-bypass agreements
 * waiting for them; requesters follow their own requests ("1 of 2 approvals"). Someone who already
 * approved sees that instead of a second Approve button (the server refuses a second vote too).
 * Agent gateway requests (V19's own release gates, AI coding agents) are listed here too, so a
 * release waiting for approval shows up in the app, not only on the web Agent gateway page.
 */
import { useCallback, useEffect, useState } from "react";
import { desktopClient, type DeployApprovalRequestView, type GatewayApprovalRequestView, type GatewayLookView, type GatewayRequestToCheckView } from "../../lib/desktopClient";
import { humanError } from "../../lib/errorMessages";
import { DeployGroup, type EnvironmentListItem } from "./deployShared";
import { deployApprovalStage, orderActionFirst } from "../../../../lib/ui/actionFirst";
import { PreviewBeforeApproval, PreviewEvidence, PreviewLook, subjectCandidates, type PreviewData } from "./PreviewBeforeApproval";
import { GATEWAY_LOOK_PHASE_LABEL } from "../../../../lib/preview/previewKernel";
import { ReachBeforeApproval } from "./ReachBeforeApproval";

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
  const [mine, setMine] = useState<DeployApprovalRequestView[]>([]);
  const [gateway, setGateway] = useState<GatewayApprovalRequestView[]>([]);
  const [toCheck, setToCheck] = useState<GatewayRequestToCheckView[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [messages, setMessages] = useState<Record<string, { text: string; error: boolean }>>({});
  // The Reach picture each approver opened, by request: the decision records it (lib/reach).
  const [reachSeen, setReachSeen] = useState<Record<string, string>>({});
  // The preview window's registered addresses and the visits recorded on these approvals.
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const loadPreview = useCallback(() => {
    void Promise.resolve().then(() => desktopClient.getPreview()).then((r) => { if (r.ok) setPreview(r.data); }, () => undefined);
  }, []);
  const load = useCallback(() => {
    loadPreview();
    void Promise.resolve().then(() => desktopClient.listDeployApprovalsToDecide()).then((r) => { if (r.ok) setToDecide(r.data.requests); }, () => undefined);
    void Promise.resolve().then(() => desktopClient.listMyDeployApprovals()).then((r) => { if (r.ok) setMine(r.data.requests); }, () => undefined);
    void Promise.resolve().then(() => desktopClient.listGatewayRequestsToDecide()).then((r) => { if (r.ok) { setGateway(r.data.requests); setToCheck(r.data.toCheck ?? []); } }, () => undefined);
  }, [loadPreview]);
  useEffect(() => { load(); }, [load, refreshKey]);
  useEffect(() => { const onFocus = () => load(); window.addEventListener("focus", onFocus); return () => window.removeEventListener("focus", onFocus); }, [load]);
  const envName = (id: string) => environments.find((e) => e.id === id)?.name ?? "environment";

  async function decide(q: DeployApprovalRequestView, decision: "approve" | "reject") {
    setBusy(q.id);
    try {
      const seen = reachSeen[q.id];
      const r = await (seen ? desktopClient.decideDeployApproval(q.id, decision, notes[q.id]?.trim() || undefined, seen) : desktopClient.decideDeployApproval(q.id, decision, notes[q.id]?.trim() || undefined)).catch(() => ({ ok: false as const, error: "deploy_approvals_unavailable" }));
      const bypass = q.kind === "bypass";
      const text = r.ok
        ? decision === "approve"
          ? r.data.status === "approved" ? (bypass ? "Agreed. The requester can make this one emergency deployment within the hour." : q.yours ? "Self-approved and recorded as such. You can go ahead now." : "Approved. The requester can deploy now.") : `You approved (${progress(r.data)}). Waiting for the other approvers.`
          : q.yours ? "Withdrawn." : "Rejected. The requester sees your reason."
        : humanError(r.error, "The decision couldn't be saved. Try again.");
      setMessages((m) => ({ ...m, [q.id]: { text, error: !r.ok } }));
      // Mark it as voted right away; the reload confirms it from the server.
      if (r.ok && decision === "approve") setToDecide((list) => list.map((x) => (x.id === q.id ? { ...x, youApproved: true, approvals: r.data.approvals } : x)));
      if (!r.ok && r.error === "already_approved_by_you") setToDecide((list) => list.map((x) => (x.id === q.id ? { ...x, youApproved: true } : x)));
      load();
    } finally { setBusy(null); }
  }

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
  const checkable = preview ? toCheck.filter((q) => q.visits.length > 0 || (preview.enabled && subjectCandidates(preview.targets, { kind: "agent_request", id: q.id, environmentId: q.environmentId }).length > 0)) : [];
  const waiting = toDecide.filter((q) => !q.youApproved || messages[q.id]);
  const voted = toDecide.filter((q) => q.youApproved && !messages[q.id]);
  // Approved requests you can deploy now come first, then ones still waiting, then decided or lapsed ones.
  const recentMine = orderActionFirst(mine.filter((q) => q.status === "pending" || Date.now() - Date.parse(q.createdAt) < 7 * 86_400_000), deployApprovalStage).slice(0, 10);
  return (
    <div id="deploy-approvals" aria-label="Approvals">
      <DeployGroup label="Deploy approvals waiting for you">
        {waiting.length === 0 && voted.length === 0 && <p className="craft-empty-line px-4 py-3">Nothing is waiting for your decision.</p>}
        {waiting.map((q) => {
          const done = q.youApproved === true;
          const message = messages[q.id];
          return (
            <div key={q.id} className="flex flex-wrap items-center gap-3 border-b border-white/4.5 px-4 py-3 last:border-b-0">
              <div className="min-w-0 flex-1">
                <ApprovalPath kind={q.kind === "bypass" ? "Emergency bypass" : q.kind === "merge" ? (q.repositoryFullName.startsWith("forgejo:") ? "Merge on V19 Code" : "Merge") : null} danger={q.kind === "bypass"} source={q.repositoryFullName} commit={q.commitSha} gate={{ have: q.approvals, need: q.requiredApprovals }} to={envName(q.environmentId)} />
                <p className="mt-1 text-xs leading-5 text-zinc-500">{q.kind === "bypass" ? "Skips policy, checks, rings, windows and change tickets. " : q.kind === "merge" ? "Approves merging this exact commit, not deploying it. " : ""}{q.reason ? `"${q.reason}" · ` : ""}{progress(q)} · expires {when(q.expiresAt)}</p>
                {q.yours && <p className="mt-1 text-xs leading-5 text-zinc-400">Your own request. You're the only member of this workspace, so you approve it yourself. It's recorded as self-approved, and it needs a sign-in from the last 12 hours.</p>}
                {message && <p aria-live="polite" className={`mt-1 text-[12px] ${message.error ? "text-amber-300" : "text-zinc-300"}`}>{message.text}</p>}
                {!done && <ReachBeforeApproval subject={{ approval: q.id }} onSeen={(digest) => setReachSeen((m) => ({ ...m, [q.id]: digest }))} />}
                {preview && (done ? <PreviewEvidence visits={preview.visits.filter((visit) => visit.approvalId === q.id)} /> : <PreviewBeforeApproval approval={q} data={preview} onRecorded={loadPreview} />)}
              </div>
              {done
                ? <span className="text-[12px] text-zinc-400">You approved this</span>
                : <span className="flex flex-wrap gap-2">
                  <input aria-label="Reason for your decision" value={notes[q.id] ?? ""} onChange={(e) => setNotes({ ...notes, [q.id]: e.target.value })} placeholder="Why" className="w-36 rounded-md border border-white/10 bg-black/30 px-2 py-1 text-[12px] text-zinc-100" />
                  <button data-help-id="deployments.approvals.approve" type="button" disabled={busy !== null || (notes[q.id] ?? "").trim().length < 3} onClick={() => void decide(q, "approve")} className="btn-primary btn-sm">{q.kind === "bypass" ? "Agree to bypass" : q.yours ? "Approve my request" : "Approve"}</button>
                  <button data-help-id="deployments.approvals.reject" type="button" disabled={busy !== null || (notes[q.id] ?? "").trim().length < 3} title="Say why first; the requester sees your reason" onClick={() => void decide(q, "reject")} className="btn-secondary btn-sm">{q.yours ? "Withdraw" : "Reject"}</button>
                </span>}
            </div>);
        })}
        {voted.length > 0 && <p className="px-4 py-2 text-[12px] text-zinc-500">You approved {voted.length === 1 ? "one more request" : `${voted.length} more requests`} still waiting for other approvers: {voted.map((q) => `${q.repositoryFullName} → ${envName(q.environmentId)} (${progress(q)})`).join("; ")}.</p>}
      </DeployGroup>
      {gateway.length > 0 && <DeployGroup label="Releases and agent requests waiting for you">
        {gateway.map((q) => {
          const key = `gw:${q.id}`;
          const message = messages[key];
          return (
            <div key={q.id} className="flex flex-wrap items-center gap-3 border-b border-white/4.5 px-4 py-3 last:border-b-0">
              <div className="min-w-0 flex-1">
                <ApprovalPath kind={q.agentName === "v19-desktop-release" ? "Desktop release" : q.agentName} source={q.target} gate={q.awaitingSecondApprover ? { have: 1, need: 2 } : undefined} to={q.environment} />
                <p className="mt-1 text-xs leading-5 text-zinc-500">{q.summary}</p>
                <p className="mt-1 text-xs text-zinc-500">{q.awaitingSecondApprover ? "Approved once, needs a second owner or admin · " : ""}expires {when(q.expiresAt)}</p>
                {message && <p aria-live="polite" className={`mt-1 text-[12px] ${message.error ? "text-amber-300" : "text-zinc-300"}`}>{message.text}</p>}
                <ReachBeforeApproval subject={{ gateway: q.id }} onSeen={(digest) => setReachSeen((m) => ({ ...m, [key]: digest }))} />
                {preview && q.environmentId && <PreviewLook subject={{ kind: "agent_request", id: q.id, environmentId: q.environmentId }} data={preview} visits={q.visits ?? []} onRecorded={load} />}
              </div>
              <span className="flex flex-wrap gap-2">
                <input aria-label="Reason for your decision" value={notes[key] ?? ""} onChange={(e) => setNotes({ ...notes, [key]: e.target.value })} placeholder="Why" className="w-36 rounded-md border border-white/10 bg-black/30 px-2 py-1 text-[12px] text-zinc-100" />
                <button data-help-id="deployments.approvals.approve" type="button" disabled={busy !== null || (notes[key] ?? "").trim().length < 3} onClick={() => void decideGateway(q, "approve")} className="btn-primary btn-sm">Approve</button>
                <button data-help-id="deployments.approvals.reject" type="button" disabled={busy !== null || (notes[key] ?? "").trim().length < 3} title="Say why first; the reason is recorded" onClick={() => void decideGateway(q, "reject")} className="btn-secondary btn-sm">Reject</button>
              </span>
            </div>);
        })}
      </DeployGroup>}
      {checkable.length > 0 && <DeployGroup label="Agent changes to check">
        {checkable.map((q) => (
          <div key={q.id} className="border-b border-white/4.5 px-4 py-3 last:border-b-0">
            <ApprovalPath kind={q.agentName} source={q.target} state="open" to={q.environment} />
            <p className="mt-1 text-xs leading-5 text-zinc-500">
              {q.outcome === "succeeded" ? `The agent reported it succeeded ${ago(q.outcomeAt ?? q.decidedAt)}. That is its own report.` : q.outcome ? `The agent reported it ${q.outcome} ${ago(q.outcomeAt ?? q.decidedAt)}.` : `Approved ${ago(q.decidedAt)}. The agent has not reported a result yet.`}
              {lookTiming(q.visits) ? ` ${lookTiming(q.visits)}` : " Nobody has looked yet."}
            </p>
            {preview && <PreviewLook subject={{ kind: "agent_request", id: q.id, environmentId: q.environmentId }} data={preview} visits={q.visits} onRecorded={load} />}
          </div>))}
      </DeployGroup>}
      {recentMine.length > 0 && <DeployGroup label="Your approval requests">
        {recentMine.map((q) => (
          <div key={q.id} className="border-b border-white/4.5 px-4 py-3 last:border-b-0">
            <ApprovalPath kind={q.kind === "bypass" ? "Emergency bypass" : q.kind === "merge" ? "Merge on V19 Code" : null} danger={q.kind === "bypass"} source={q.repositoryFullName} commit={q.commitSha} gate={{ have: q.approvals, need: q.requiredApprovals }} state={q.status === "approved" || q.status === "used" ? "open" : q.status === "pending" ? undefined : "closed"} to={envName(q.environmentId)} />
            <p className="mt-1 text-xs text-zinc-500"><span className={q.status === "approved" ? "text-emerald-300" : q.status === "rejected" ? "text-amber-300" : "text-zinc-300"}>{q.status === "pending" ? `${progress(q)}` : STATUS[q.status] ?? q.status}</span>{q.status === "pending" ? ` · expires ${when(q.expiresAt)}` : ""}{q.decidedNote ? ` · "${q.decidedNote}"` : ""}</p>
            {preview && <PreviewEvidence visits={preview.visits.filter((visit) => visit.approvalId === q.id)} />}
          </div>))}
      </DeployGroup>}
    </div>);
}
