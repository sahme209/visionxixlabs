/**
 * "See it running" on a deploy approval. Opens the workspace's preview window on a registered address so
 * the approver looks at the release before deciding, says whether that address is serving the commit under
 * review, and lists the visits already recorded on this approval (by anyone, the Agent included).
 * A visit is evidence only: approving never requires one and looking never approves.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  BUILD_MATCH_LABEL, LOOK_NOTE_ERROR_LABEL, LOOK_NOTE_MAX, lookNoteLine, PREVIEW_SOURCE_LABEL, agoWords, mayNoteLook, buildMatch, buildMatchSentence, lookEndedAt, lookIsEarlier, lookSummary, picturesWords, sameRepository, visitSentence,
  type BuildMatch, type LookSummary, type PreviewTarget, type PreviewVisitView,
} from "../../../../lib/preview/previewKernel";
import { desktopClient } from "../../lib/desktopClient";
import { humanError } from "../../lib/errorMessages";
import { clearPreviewOutcome, currentPreview, endPreview, lastPreviewOutcome, openPreview, subscribePreview } from "../../lib/previewWindow";

export interface PreviewData { enabled: boolean; /** The workspace keeps a picture of each page looked at. */ screenshots?: boolean; canManage: boolean; targets: PreviewTarget[]; visits: PreviewVisitView[] }

const DOT: Record<BuildMatch, string> = { same: "bg-emerald-400", different: "bg-amber-400", unknown: "bg-zinc-500" };
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** Addresses for one approval: the same repository first, the ones serving this commit before the rest. */
export function previewCandidates(targets: readonly PreviewTarget[], repositoryFullName: string, commitSha: string): PreviewTarget[] {
  const rank = (target: PreviewTarget) => {
    const match = buildMatch(target.liveCommitSha, commitSha);
    // A merge approval names its repository as github:owner/name; the addresses say owner/name.
    const same = sameRepository(target.repositoryFullName, repositoryFullName);
    if (target.repositoryFullName && !same) return 4;
    return match === "same" ? 0 : same ? (match === "different" ? 2 : 1) : 3;
  };
  // Another repository's address says nothing about this change, so it is left out.
  return targets.filter((target) => rank(target) < 4).sort((a, b) => rank(a) - rank(b));
}

/** The pictures kept with one visit, fetched only when someone asks to see them. */
export function VisitPictures({ visit }: { visit: Pick<PreviewVisitView, "id" | "host" | "screenshots"> }) {
  const [open, setOpen] = useState(false);
  const [pictures, setPictures] = useState<Record<number, string | null>>({});
  const [large, setLarge] = useState<number | null>(null);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    for (const shot of visit.screenshots) {
      void desktopClient.getPreviewScreenshot(visit.id, shot.position).then(
        (result) => { if (!cancelled) setPictures((current) => ({ ...current, [shot.position]: result.ok ? `data:image/jpeg;base64,${result.data.dataBase64}` : null })); },
        () => { if (!cancelled) setPictures((current) => ({ ...current, [shot.position]: null })); });
    }
    return () => { cancelled = true; };
  }, [open, visit.id, visit.screenshots]);
  if (visit.screenshots.length === 0) return null;
  return (
    <div className="mt-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="text-[12px] text-zinc-300 underline decoration-white/20 underline-offset-2 hover:text-zinc-100">
        {open ? "Hide" : "Show"} {picturesWords(visit.screenshots.length)}
      </button>
      {open && (
        <ul aria-label={`Pictures from the visit to ${visit.host}`} className="mt-2 flex flex-wrap gap-2">
          {visit.screenshots.map((shot) => {
            const src = pictures[shot.position];
            const wide = large === shot.position;
            return (
              <li key={shot.position} className={wide ? "basis-full" : ""}>
                {src ? (
                  <button type="button" aria-label={`${wide ? "Shrink" : "Enlarge"} the picture of ${shot.path}`} onClick={() => setLarge(wide ? null : shot.position)} className="block overflow-hidden rounded-md border border-white/10">
                    <img src={src} alt={`${visit.host}${shot.path} as it looked during the visit`} className={wide ? "block h-auto w-full" : "block h-auto w-40"} />
                  </button>
                ) : (
                  <p className="flex h-24 w-40 items-center justify-center rounded-md border border-white/10 px-2 text-center text-[12px] text-zinc-500">{src === null ? "This picture could not be loaded." : "Loading…"}</p>)}
                <p className="mt-1 max-w-40 truncate font-mono text-[12px] text-zinc-500" title={`sha256 ${shot.sha256}`}>{shot.path}</p>
              </li>);
          })}
        </ul>)}
    </div>);
}

/**
 * What you checked during your own look, in your words. Offered right after the look and, for a day, on your
 * looks in the list. It is kept as evidence (the audit log and the release evidence pack) and approves nothing.
 */
export function LookNoteEditor({ visit, onSaved, startOpen = false }: { visit: Pick<PreviewVisitView, "id" | "host"> & { note?: string | null }; onSaved?: (note: string | null) => void; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const [text, setText] = useState(visit.note ?? "");
  const [saved, setSaved] = useState<string | null>(visit.note ?? null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => { setSaved(visit.note ?? null); }, [visit.note]);
  async function save() {
    setBusy(true); setProblem(null);
    const value = text.trim() ? text : null;
    const result = await desktopClient.savePreviewNote(visit.id, value).catch(() => ({ ok: false as const, error: "preview_history_unavailable" }));
    setBusy(false);
    if (!result.ok) { setProblem(LOOK_NOTE_ERROR_LABEL[result.error as keyof typeof LOOK_NOTE_ERROR_LABEL] ?? humanError(result.error, "The note could not be saved. Try again.")); return; }
    const note = result.data.visit.note ?? null;
    setSaved(note); setText(note ?? ""); setOpen(false); onSaved?.(note);
  }
  if (!open) {
    return (
      <button type="button" data-help-id="deployments.approvals.preview-note" onClick={() => { setText(saved ?? ""); setOpen(true); }} className="mt-0.5 text-[12px] text-zinc-400 underline decoration-white/20 underline-offset-2 hover:text-zinc-100">
        {saved ? "Change your note" : "Say what you checked"}
      </button>);
  }
  const left = LOOK_NOTE_MAX - text.length;
  return (
    <form className="mt-1 flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <label className="sr-only" htmlFor={`look-note-${visit.id}`}>What you checked on {visit.host}</label>
      <input id={`look-note-${visit.id}`} autoFocus value={text} maxLength={LOOK_NOTE_MAX} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") { setOpen(false); setProblem(null); } }}
        placeholder="What you checked, e.g. checkout totals with tax, the mobile menu" className="input min-w-0 flex-1 text-[12px]" />
      <span aria-live="polite" className={`text-[12px] ${left < 20 ? "text-zinc-300" : "text-zinc-500"}`}>{left}</span>
      <button type="submit" disabled={busy} className="btn-secondary btn-sm">{busy ? "Saving…" : "Save"}</button>
      <button type="button" disabled={busy} onClick={() => { setOpen(false); setProblem(null); }} className="btn-secondary btn-quiet btn-sm">Cancel</button>
      {problem && <p role="alert" className="basis-full text-[12px] text-zinc-300">{problem}</p>}
    </form>);
}

const SUMMARY_DOT: Record<LookSummary["state"], string> = { seen: DOT.same, different: DOT.different, unsure: DOT.unknown, earlier: DOT.unknown, none: "bg-zinc-600" };

/**
 * The looks recorded on one subject, said as one line (who has seen it running, how long ago, and whether it
 * was the commit under review), with each look one press away. `expectedSha` is the commit under review now:
 * a look taken before the latest push is shown as a look at an earlier commit, never as a look at this one.
 * `whenNone` says "Nobody has seen this running yet." instead of showing nothing (only where a look is possible).
 */
export function PreviewEvidence({ visits, expectedSha = null, whenNone = false, onNoted, noteAskedFor = null }: { visits: readonly PreviewVisitView[]; expectedSha?: string | null; whenNone?: boolean; onNoted?: () => void; /** A look whose note is already being asked for elsewhere on screen. */ noteAskedFor?: string | null }) {
  const [open, setOpen] = useState(false);
  // Notes written here show at once, before the caller re-reads the looks.
  const [notes, setNotes] = useState<Record<string, string | null>>({});
  const [, setTick] = useState(0);
  // "4 min ago" keeps counting while the row is on screen.
  useEffect(() => {
    if (visits.length === 0) return;
    const timer = window.setInterval(() => setTick((n) => n + 1), 60_000);
    return () => window.clearInterval(timer);
  }, [visits.length]);
  if (visits.length === 0 && !whenNone) return null;
  const summary = lookSummary(visits, expectedSha);
  return (
    <div className="mt-2">
      <p data-look-state={summary.state} className="flex items-start gap-2 text-[12px] leading-5 text-zinc-300">
        <span aria-hidden="true" className={`mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full ${SUMMARY_DOT[summary.state]}`} />
        <span className="min-w-0 flex-1">
          {summary.line}
          {visits.length > 0 && <>{" "}<button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="text-zinc-400 underline decoration-white/20 underline-offset-2 hover:text-zinc-100">{open ? "Hide" : visits.length === 1 ? "Show the look" : `Show all ${visits.length} looks`}</button></>}
        </span>
      </p>
      {open && (
        <ul aria-label="Looks recorded here" className="mt-1 space-y-1 pl-3.5">
          {visits.slice(0, 8).map((visit) => {
            const earlier = lookIsEarlier(visit, expectedSha);
            return (
              <li key={visit.id} className="flex items-start gap-2 text-[12px] leading-5 text-zinc-400">
                <span aria-hidden="true" className={`mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full ${earlier ? "bg-zinc-600" : visit.buildChanged ? DOT.different : DOT[visit.match]}`} />
                <div className="min-w-0 flex-1">
                  <span>{visitSentence(visit, { earlierCommit: earlier ? visit.commitSha : null })} <span className="text-zinc-500">{agoWords(lookEndedAt(visit))}</span>{visit.refusedCount > 0 ? ` The window refused ${visit.refusedCount} attempt${visit.refusedCount === 1 ? "" : "s"} to leave the registered addresses.` : ""}</span>
                  {(() => {
                    const note = visit.id in notes ? notes[visit.id] : visit.note ?? null;
                    return <>
                      {note && <p data-look-note className="text-zinc-300">{lookNoteLine(visit, note)}</p>}
                      {mayNoteLook(visit) && visit.id !== noteAskedFor && <LookNoteEditor visit={{ ...visit, note }} onSaved={(saved) => { setNotes((current) => ({ ...current, [visit.id]: saved })); onNoted?.(); }} />}
                    </>;
                  })()}
                  <VisitPictures visit={visit} />
                </div>
              </li>);
          })}
          {visits.length > 8 && <li className="pl-3.5 text-[12px] text-zinc-500">and {visits.length - 8} more</li>}
        </ul>)}
    </div>);
}

/** What a look is for. Exactly one of a deploy approval, a pull request or an Agent gateway request. */
export type PreviewSubject =
  | { kind: "approval"; id: string; repositoryFullName: string; commitSha: string }
  | { kind: "pull_request"; repository: string; number: number; headSha: string }
  | { kind: "agent_request"; id: string; environmentId: string };

/** The registered addresses that say something about one subject, most useful first. */
export function subjectCandidates(targets: readonly PreviewTarget[], subject: PreviewSubject): PreviewTarget[] {
  // An agent's request names an environment, not a commit: only that environment's own addresses apply.
  if (subject.kind === "agent_request") return targets.filter((target) => target.environmentId === subject.environmentId);
  if (subject.kind === "approval") return previewCandidates(targets, subject.repositoryFullName, subject.commitSha);
  // For a pull request: its own preview first, then the repository's other addresses. Never another repository's.
  const own = (target: PreviewTarget) => (target.pullRequestNumber === subject.number ? 0 : 1);
  return previewCandidates(targets, subject.repository, subject.headSha).filter((target) => sameRepository(target.repositoryFullName, subject.repository)).sort((a, b) => own(a) - own(b));
}

const subjectKey = (subject: PreviewSubject) => subject.kind === "pull_request" ? `pr:${subject.repository.toLowerCase()}#${subject.number}` : `${subject.kind}:${subject.id}`;
const sessionKey = (session: { approvalId: string | null; pullRequest: { repository: string; number: number } | null; gatewayRequestId: string | null }) =>
  session.approvalId ? `approval:${session.approvalId}` : session.pullRequest ? `pr:${session.pullRequest.repository.toLowerCase()}#${session.pullRequest.number}` : session.gatewayRequestId ? `agent_request:${session.gatewayRequestId}` : "";

export function PreviewBeforeApproval({ approval, data, onRecorded }: {
  approval: { id: string; repositoryFullName: string; commitSha: string };
  data: PreviewData;
  onRecorded: () => void;
}) {
  const subject = useMemo<PreviewSubject>(() => ({ kind: "approval", id: approval.id, repositoryFullName: approval.repositoryFullName, commitSha: approval.commitSha }), [approval.id, approval.repositoryFullName, approval.commitSha]);
  const visits = useMemo(() => data.visits.filter((visit) => visit.approvalId === approval.id), [data.visits, approval.id]);
  return <PreviewLook subject={subject} data={data} visits={visits} onRecorded={onRecorded} />;
}

/**
 * "See it running" for one subject, with the looks already recorded on it. `visits` is the caller's list
 * for this subject, because each kind of subject is listed by its own route.
 */
export function PreviewLook({ subject, data, visits, onRecorded, emptyNote }: {
  subject: PreviewSubject;
  data: PreviewData;
  visits: readonly PreviewVisitView[];
  onRecorded: () => void;
  /** Said once, in place of the button, when no registered address belongs to this subject. */
  emptyNote?: string;
}) {
  const session = useSyncExternalStore(subscribePreview, currentPreview, currentPreview);
  const outcome = useSyncExternalStore(subscribePreview, lastPreviewOutcome, lastPreviewOutcome);
  const [choosing, setChoosing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [phone, setPhone] = useState(false);
  const [, setTick] = useState(0);
  const key = subjectKey(subject);
  const mine = session && sessionKey(session) === key ? session : null;
  const candidates = useMemo(() => subjectCandidates(data.targets, subject), [data.targets, subject]);
  const expectedSha = subject.kind === "approval" ? subject.commitSha : subject.kind === "pull_request" ? subject.headSha : null;

  useEffect(() => {
    if (!mine) return;
    const timer = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [mine]);

  // The window was closed (by its own close button or by Done looking): show the recorded visit.
  const [ownOutcome, setOwnOutcome] = useState(false);
  useEffect(() => { if (mine) setOwnOutcome(true); else if (session) setOwnOutcome(false); }, [mine, session]);
  useEffect(() => { if (ownOutcome && !mine && outcome?.kind === "recorded") onRecorded(); }, [ownOutcome, mine, outcome, onRecorded]);

  if (!data.enabled) return visits.length ? <PreviewEvidence visits={visits} expectedSha={expectedSha} /> : null;

  async function open(target: PreviewTarget) {
    setBusy(true); setProblem(null); clearPreviewOutcome();
    const result = await openPreview({
      target, allowedHosts: data.targets.map((t) => t.host), keepPictures: data.screenshots === true, size: phone ? "phone" : "desktop",
      ...(subject.kind === "approval" ? { approvalId: subject.id } : subject.kind === "pull_request" ? { pullRequest: { repository: subject.repository, number: subject.number } } : { gatewayRequestId: subject.id }),
    });
    if (!result.ok) setProblem(result.reason); else setChoosing(false);
    setBusy(false);
  }

  const elapsed = mine ? Math.max(0, Math.round((Date.now() - Date.parse(mine.startedAt)) / 1000)) : 0;
  const pageCount = mine ? new Set(mine.pages.map((page) => page.path)).size : 0;
  return (
    <div className="mt-2">
      {/* Where a look is possible and none is recorded, say so once, quietly, beside the button. */}
      <PreviewEvidence visits={visits} expectedSha={expectedSha} whenNone={!mine && candidates.length > 0} onNoted={onRecorded} noteAskedFor={ownOutcome && !mine && outcome?.kind === "recorded" && !outcome.visit.note ? outcome.visit.id : null} />
      {mine ? (
        <div role="status" className="mt-2 flex flex-wrap items-center gap-3 rounded-md bg-white/4 px-3 py-2">
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          <p className="min-w-0 flex-1 text-[12px] leading-5 text-zinc-300">
            Preview window open on <span className="font-mono">{mine.host}</span>{mine.size === "phone" ? " at phone size" : ""} · {clock(elapsed)} · {mine.loaded ? `${pageCount} page${pageCount === 1 ? "" : "s"}` : "loading"}
            {mine.refused.length > 0 ? ` · ${mine.refused.length} refused` : ""}
            {mine.keepPictures ? ` · ${mine.pictures === 0 ? "a picture of each page is kept" : `${picturesWords(mine.pictures)} kept`}` : ""}
          </p>
          <button type="button" data-help-id="deployments.approvals.preview-done" disabled={busy} onClick={() => { setBusy(true); void endPreview().finally(() => setBusy(false)); }} className="btn-secondary btn-sm">Done looking</button>
        </div>
      ) : candidates.length > 0 ? (
        <div className="mt-2">
          <button type="button" data-help-id="deployments.approvals.preview-open" aria-expanded={choosing} disabled={busy || Boolean(session)} title={session ? "Finish the preview that is open first" : undefined} onClick={() => { setProblem(null); if (candidates.length === 1) void open(candidates[0]!); else setChoosing((value) => !value); }} className="btn-secondary btn-sm">See it running</button>
          {/* The same governed window at a phone's width: a narrow window, not a real phone. */}
          <label className="ml-3 inline-flex items-center gap-1.5 text-[12px] text-zinc-400">
            <input type="checkbox" data-help-id="deployments.approvals.preview-phone" checked={phone} disabled={busy || Boolean(session)} onChange={(event) => setPhone(event.target.checked)} />
            Phone size
          </label>
          {choosing && (
            <ul aria-label="Registered addresses for this change" className="mt-2 divide-y divide-white/6 rounded-md bg-white/4">
              {candidates.slice(0, 8).map((target) => {
                const match = buildMatch(target.liveCommitSha, expectedSha);
                return (
                  <li key={target.host} className="flex flex-wrap items-center gap-3 px-3 py-2">
                    <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT[match]}`} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] text-zinc-200">{target.label} <span className="text-zinc-500">· {PREVIEW_SOURCE_LABEL[target.source]}</span></p>
                      <p className="truncate font-mono text-[12px] text-zinc-500">{target.host}</p>
                      <p className="text-[12px] leading-5 text-zinc-400">{expectedSha && <span className="text-zinc-300">{BUILD_MATCH_LABEL[match]}. </span>}{buildMatchSentence(target, expectedSha)}</p>
                    </div>
                    <button type="button" disabled={busy} onClick={() => void open(target)} className="btn-secondary btn-sm">Open</button>
                  </li>);
              })}
            </ul>)}
          {data.screenshots && <p className="mt-1 text-[12px] leading-5 text-zinc-500">Your workspace keeps a picture of each page you open here, with your visit.</p>}
        </div>
      ) : emptyNote ? <p className="mt-2 text-[12px] leading-5 text-zinc-500">{emptyNote}</p> : null}
      {problem && <p role="alert" className="mt-1 text-[12px] text-zinc-300">{problem}</p>}
      {ownOutcome && !mine && outcome?.kind === "recorded" && outcome.picturesLost > 0 && <p role="status" className="mt-1 text-[12px] text-zinc-400">Your visit was recorded, but {picturesWords(outcome.picturesLost)} could not be saved.</p>}
      {/* Right after the look, while it is fresh: one optional line on what was checked. */}
      {ownOutcome && !mine && outcome?.kind === "recorded" && outcome.visit.actor === "person" && !outcome.visit.note && (
        <div className="mt-1 rounded-md bg-white/4 px-3 py-2">
          <p className="text-[12px] leading-5 text-zinc-300">Your look was recorded. What did you check? <span className="text-zinc-500">Optional, kept with the look as evidence.</span></p>
          <LookNoteEditor visit={outcome.visit} startOpen onSaved={() => { clearPreviewOutcome(); onRecorded(); }} />
        </div>)}
      {ownOutcome && !mine && outcome?.kind === "nothing_seen" && <p role="status" className="mt-1 text-[12px] text-zinc-400">No page finished loading, so no visit was recorded.</p>}
      {ownOutcome && !mine && outcome?.kind === "not_recorded" && <p role="alert" className="mt-1 text-[12px] text-zinc-300">{humanError(outcome.error, "The visit could not be recorded. Your look still happened; the record did not save.")}</p>}
    </div>);
}
