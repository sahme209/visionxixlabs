/**
 * "See it running" on a deploy approval. Opens the workspace's preview window on a registered address so
 * the approver looks at the release before deciding, says whether that address is serving the commit under
 * review, and lists the visits already recorded on this approval (by anyone, the Agent included).
 * A visit is evidence only: approving never requires one and looking never approves.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  BUILD_MATCH_LABEL, PREVIEW_SOURCE_LABEL, buildMatch, buildMatchSentence, visitSentence,
  type BuildMatch, type PreviewTarget, type PreviewVisitView,
} from "../../../../lib/preview/previewKernel";
import { humanError } from "../../lib/errorMessages";
import { clearPreviewOutcome, currentPreview, endPreview, lastPreviewOutcome, openPreview, subscribePreview } from "../../lib/previewWindow";

export interface PreviewData { enabled: boolean; canManage: boolean; targets: PreviewTarget[]; visits: PreviewVisitView[] }

const DOT: Record<BuildMatch, string> = { same: "bg-emerald-400", different: "bg-amber-400", unknown: "bg-zinc-500" };
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** Addresses for one approval: the same repository first, the ones serving this commit before the rest. */
export function previewCandidates(targets: readonly PreviewTarget[], repositoryFullName: string, commitSha: string): PreviewTarget[] {
  const rank = (target: PreviewTarget) => {
    const match = buildMatch(target.liveCommitSha, commitSha);
    const sameRepository = target.repositoryFullName?.toLowerCase() === repositoryFullName.toLowerCase();
    if (target.repositoryFullName && !sameRepository) return 4;
    return match === "same" ? 0 : sameRepository ? (match === "different" ? 2 : 1) : 3;
  };
  // Another repository's address says nothing about this change, so it is left out.
  return targets.filter((target) => rank(target) < 4).sort((a, b) => rank(a) - rank(b));
}

export function PreviewEvidence({ visits }: { visits: readonly PreviewVisitView[] }) {
  if (visits.length === 0) return null;
  return (
    <ul aria-label="Looked at before the decision" className="mt-2 space-y-1">
      {visits.slice(0, 4).map((visit) => (
        <li key={visit.id} className="flex items-start gap-2 text-[12px] leading-5 text-zinc-400">
          <span aria-hidden="true" className={`mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full ${visit.buildChanged ? DOT.different : DOT[visit.match]}`} />
          <span>{visitSentence(visit)}{visit.refusedCount > 0 ? ` The window refused ${visit.refusedCount} attempt${visit.refusedCount === 1 ? "" : "s"} to leave the registered addresses.` : ""}</span>
        </li>))}
      {visits.length > 4 && <li className="pl-3.5 text-[12px] text-zinc-500">and {visits.length - 4} more</li>}
    </ul>);
}

export function PreviewBeforeApproval({ approval, data, onRecorded }: {
  approval: { id: string; repositoryFullName: string; commitSha: string };
  data: PreviewData;
  onRecorded: () => void;
}) {
  const session = useSyncExternalStore(subscribePreview, currentPreview, currentPreview);
  const outcome = useSyncExternalStore(subscribePreview, lastPreviewOutcome, lastPreviewOutcome);
  const [choosing, setChoosing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [, setTick] = useState(0);
  const mine = session?.approvalId === approval.id ? session : null;
  const candidates = useMemo(() => previewCandidates(data.targets, approval.repositoryFullName, approval.commitSha), [data.targets, approval.repositoryFullName, approval.commitSha]);
  const visits = useMemo(() => data.visits.filter((visit) => visit.approvalId === approval.id), [data.visits, approval.id]);

  useEffect(() => {
    if (!mine) return;
    const timer = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [mine]);

  // The window was closed (by its own close button or by Done looking): show the recorded visit.
  const [ownOutcome, setOwnOutcome] = useState(false);
  useEffect(() => { if (mine) setOwnOutcome(true); else if (session) setOwnOutcome(false); }, [mine, session]);
  useEffect(() => { if (ownOutcome && !mine && outcome?.kind === "recorded") onRecorded(); }, [ownOutcome, mine, outcome, onRecorded]);

  if (!data.enabled) return visits.length ? <PreviewEvidence visits={visits} /> : null;

  async function open(target: PreviewTarget) {
    setBusy(true); setProblem(null); clearPreviewOutcome();
    const result = await openPreview({ target, allowedHosts: data.targets.map((t) => t.host), approvalId: approval.id });
    if (!result.ok) setProblem(result.reason); else setChoosing(false);
    setBusy(false);
  }

  const elapsed = mine ? Math.max(0, Math.round((Date.now() - Date.parse(mine.startedAt)) / 1000)) : 0;
  const pageCount = mine ? new Set(mine.pages.map((page) => page.path)).size : 0;
  return (
    <div className="mt-2">
      <PreviewEvidence visits={visits} />
      {mine ? (
        <div role="status" className="mt-2 flex flex-wrap items-center gap-3 rounded-md bg-white/4 px-3 py-2">
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          <p className="min-w-0 flex-1 text-[12px] leading-5 text-zinc-300">
            Preview window open on <span className="font-mono">{mine.host}</span> · {clock(elapsed)} · {mine.loaded ? `${pageCount} page${pageCount === 1 ? "" : "s"}` : "loading"}
            {mine.refused.length > 0 ? ` · ${mine.refused.length} refused` : ""}
          </p>
          <button type="button" data-help-id="deployments.approvals.preview-done" disabled={busy} onClick={() => { setBusy(true); void endPreview().finally(() => setBusy(false)); }} className="btn-secondary btn-sm">Done looking</button>
        </div>
      ) : candidates.length > 0 ? (
        <div className="mt-2">
          <button type="button" data-help-id="deployments.approvals.preview-open" aria-expanded={choosing} disabled={busy || Boolean(session)} title={session ? "Finish the preview that is open first" : undefined} onClick={() => { setProblem(null); if (candidates.length === 1) void open(candidates[0]!); else setChoosing((value) => !value); }} className="btn-secondary btn-sm">See it running</button>
          {choosing && (
            <ul aria-label="Registered addresses for this change" className="mt-2 divide-y divide-white/6 rounded-md bg-white/4">
              {candidates.slice(0, 8).map((target) => {
                const match = buildMatch(target.liveCommitSha, approval.commitSha);
                return (
                  <li key={target.host} className="flex flex-wrap items-center gap-3 px-3 py-2">
                    <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT[match]}`} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] text-zinc-200">{target.label} <span className="text-zinc-500">· {PREVIEW_SOURCE_LABEL[target.source]}</span></p>
                      <p className="truncate font-mono text-[12px] text-zinc-500">{target.host}</p>
                      <p className="text-[12px] leading-5 text-zinc-400"><span className="text-zinc-300">{BUILD_MATCH_LABEL[match]}.</span> {buildMatchSentence(target, approval.commitSha)}</p>
                    </div>
                    <button type="button" disabled={busy} onClick={() => void open(target)} className="btn-secondary btn-sm">Open</button>
                  </li>);
              })}
            </ul>)}
        </div>
      ) : null}
      {problem && <p role="alert" className="mt-1 text-[12px] text-zinc-300">{problem}</p>}
      {ownOutcome && !mine && outcome?.kind === "nothing_seen" && <p role="status" className="mt-1 text-[12px] text-zinc-400">No page finished loading, so no visit was recorded.</p>}
      {ownOutcome && !mine && outcome?.kind === "not_recorded" && <p role="alert" className="mt-1 text-[12px] text-zinc-300">{humanError(outcome.error, "The visit could not be recorded. Your look still happened; the record did not save.")}</p>}
    </div>);
}
