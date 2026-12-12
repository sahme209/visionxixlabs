import { useCallback, useEffect, useMemo, useState } from "react";
import { AgentMessageContent } from "../AgentMessageContent";
import { ArrowLeft, CircleCheck, CircleDashed, CircleX, GitPullRequest, RefreshCw } from "lucide-react";
import { desktopClient, type GithubPullDetail, type GithubPullRepository } from "../../lib/desktopClient";
import { RUNNER_TESTS_ANCHOR, RunnerTestResult } from "./RunnerTestResult";
import { PreviewLook, subjectCandidates, type PreviewData, type PreviewSubject } from "../deploy/PreviewBeforeApproval";
import { runnerTestsBadge } from "../../../../lib/ci/ciKernel";
import { lookTone } from "../../../../lib/preview/previewKernel";
import { freshnessLabel, laneCounts, PULL_LANE_ORDER, PULL_LANES, triagePulls, type PullLane, type PullLaneInfo } from "../../../../lib/connectors/github/pullTriage";
import { Notice } from "../Notice";

const MESSAGES: Record<string, string> = {
  merge_check_not_passing: "V19's merge check isn't passing yet. The checklist says what's missing.",
  head_changed: "Someone pushed to this branch since you opened it. Reload to review the new commit.",
  pull_request_is_draft: "This pull request is a draft. Mark it ready for review first.",
  pull_request_closed: "This pull request is closed.",
  merge_refused: "GitHub refused the merge (its own branch protection or a conflict).",
  action_outcome_unknown: "GitHub didn't confirm whether the merge happened. Reload before trying again.",
  no_rule_applies: "No deploy rule covers this branch, so there is nobody to ask.",
  github_not_connected: "The V19 GitHub App isn't connected to this repository.",
  governance_enrolled: "Governance is enrolled, so V19 can't change repositories right now.",
  desktop_session_required: "Your role can't do that here. Ask an owner, admin or operator.",
};
const message = (error: string) => MESSAGES[error] ?? "That didn't go through. Try again.";

/** Bring V19 Runner's results into view (the v19/tests check row points here). */
function showRunnerTests() {
  const section = document.getElementById(RUNNER_TESTS_ANCHOR);
  section?.scrollIntoView({ behavior: "smooth", block: "start" });
  section?.focus({ preventScroll: true });
}

function StateIcon({ state }: { state: "ok" | "waiting" | "failed" }) {
  if (state === "ok") return <CircleCheck size={15} className="text-emerald-300" aria-label="Done" />;
  if (state === "failed") return <CircleX size={15} className="text-rose-300" aria-label="Blocking" />;
  return <CircleDashed size={15} className="text-zinc-300" aria-label="Waiting" />;
}
const checkState = (state: string): "ok" | "waiting" | "failed" => state === "success" ? "ok" : state === "failure" || state === "error" ? "failed" : "waiting";

/** V19 Runner's tests on the head commit; nothing when the runner didn't test it. */
function TestsBadge({ status }: { status?: string | null }) {
  const badge = runnerTestsBadge(status);
  if (!badge) return null;
  const colour = badge.tone === "green" ? "text-emerald-300" : badge.tone === "red" ? "text-rose-300" : badge.tone === "blue" ? "text-sky-300" : "text-zinc-400";
  return <span className={`text-xs ${colour}`}>{badge.label}</span>;
}

const LOOK_COLOUR = { green: { dot: "bg-emerald-400", text: "text-emerald-200/80" }, amber: { dot: "bg-amber-400", text: "text-amber-200/80" }, grey: { dot: "bg-zinc-500", text: "text-zinc-400" } } as const;

/** Who has seen the change running in the preview window, as one line; nothing when nobody looked. */
function SeenRunning({ look }: { look?: GithubPullRepository["pulls"][number]["look"] }) {
  if (!look) return null;
  const colour = LOOK_COLOUR[lookTone(look.state)];
  return <span data-look-state={look.state} className={`mt-0.5 flex items-start gap-1.5 text-xs ${colour.text}`}><span aria-hidden="true" className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${colour.dot}`} />{look.line}</span>;
}

/** One file's diff, coloured by line. */
function Patch({ patch }: { patch: string | null }) {
  if (!patch) return <p className="px-3 py-2 text-xs text-zinc-500">Diff too large or binary; GitHub doesn't send it.</p>;
  return (
    <pre className="overflow-x-auto px-0 py-1 text-[12px] leading-5">{patch.split("\n").slice(0, 600).map((line, index) => (
      <div key={index} className={line.startsWith("+") ? "bg-emerald-500/10 px-3 text-emerald-100" : line.startsWith("-") ? "bg-rose-500/10 px-3 text-rose-100" : line.startsWith("@@") ? "px-3 text-zinc-500" : "px-3 text-zinc-300"}>{line || " "}</div>
    ))}</pre>
  );
}

/** One pull request: files, checks, V19 merge check, merge. Also opened from Deployments → Approvals ("Review"). */
export function PullDetail({ repository, number, onBack, backLabel = "Pull requests", showTests = false }: { repository: string; number: number; onBack: () => void; backLabel?: string; showTests?: boolean }) {
  const [pull, setPull] = useState<GithubPullDetail | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<"ask" | "merge" | null>(null);
  const [notice, setNotice] = useState<string>();
  const [style, setStyle] = useState<"squash" | "merge" | "rebase">("squash");
  const [reload, setReload] = useState(0);
  const [preview, setPreview] = useState<PreviewData | null>(null);
  useEffect(() => {
    let cancelled = false;
    // Older V19 servers have no preview window: the section simply stays away.
    void Promise.resolve().then(() => desktopClient.getPreview()).then((r) => { if (!cancelled && r.ok) setPreview(r.data); }, () => undefined);
    return () => { cancelled = true; };
  }, [reload]);
  const headSha = pull?.headSha ?? "";
  const lookSubject = useMemo<PreviewSubject>(() => ({ kind: "pull_request", repository, number, headSha }), [repository, number, headSha]);
  const lookRecorded = useCallback(() => setReload((n) => n + 1), []);
  useEffect(() => {
    let cancelled = false;
    void desktopClient.readGithubPull(repository, number).then((r) => { if (cancelled) return; if (r.ok) { setPull(r.data); setError(undefined); } else setError(r.error); });
    return () => { cancelled = true; };
  }, [repository, number, reload]);

  async function ask() {
    setBusy("ask");
    const r = await desktopClient.requestGithubMergeApproval(repository, number);
    setBusy(null);
    setNotice(r.ok ? `Approval requested for ${r.data.requests.map((q) => q.environment).join(", ")}. Approvers decide it under Deployments → Approvals.` : message(r.error));
    if (r.ok) setReload((n) => n + 1);
  }
  async function merge() {
    if (!pull) return;
    setBusy("merge");
    const r = await desktopClient.mergeGithubPull(repository, number, { style, headSha: pull.headSha });
    setBusy(null);
    setNotice(r.ok ? "Merged." : message(r.error));
    if (r.ok) setReload((n) => n + 1);
  }

  const back = <button type="button" className="btn-secondary btn-quiet" onClick={onBack}><ArrowLeft size={15} aria-hidden="true" />{backLabel}</button>;
  if (error) return <div className="space-y-3">{back}<p className="text-sm text-zinc-300">{message(error)}</p></div>;
  if (!pull) return <div className="space-y-3">{back}<p role="status" className="text-sm text-zinc-400">Loading pull request…</p></div>;
  const covered = pull.verdict.environments.length > 0;
  const needsApproval = covered && !pull.verdict.approvedIn && (pull.verdict.reasons.includes("approval_missing") || pull.verdict.reasons.includes("approval_from_contributor"));
  const checks = pull.checks.filter((check) => check.name !== "v19/merge-check");
  const looks = pull.previewVisits ?? [];
  // Shown only when there is something to open or something already seen: no empty box on every pull request.
  const showLook = Boolean(preview) && (looks.length > 0 || (preview!.enabled && pull.open && subjectCandidates(preview!.targets, lookSubject).length > 0));

  return (
    <article aria-label={`Pull request ${pull.number}`} className="space-y-4">
      {back}
      <header>
        <p className="font-mono text-xs text-zinc-500">{pull.repository}</p>
        <h2 className="text-lg font-medium">{pull.title} <span className="text-zinc-500">#{pull.number}</span></h2>
        <p className="text-xs text-zinc-400">{pull.merged ? "Merged" : pull.open ? (pull.draft ? "Draft" : "Open") : "Closed"} · {pull.author || "unknown"} → <span className="font-mono">{pull.targetBranch}</span> from <span className="font-mono">{pull.headRef}</span></p>
      </header>
      <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
        <div className="min-w-0 space-y-3">
          {pull.body.trim() && <div className="rounded-lg border border-white/10 p-3 text-sm text-zinc-300"><AgentMessageContent text={pull.body.slice(0, 10_000)} /></div>}
          <RunnerTestResult repository={pull.repository} commitSha={pull.headSha} focusOnLoad={showTests} />
          <h3 className="text-sm font-medium">Files changed ({pull.files.length})</h3>
          {pull.files.map((file) => (
            <section key={file.path} className="overflow-hidden rounded-lg border border-white/10" aria-label={file.path}>
              <h4 className="flex justify-between gap-2 border-b border-white/8 bg-white/[0.03] px-3 py-1.5 font-mono text-xs"><span className="truncate">{file.path}</span><span className="text-zinc-500">+{file.additions} −{file.deletions}</span></h4>
              <Patch patch={file.patch} />
            </section>
          ))}
          {!pull.filesComplete && <p className="text-xs text-zinc-500">More files changed than V19 shows here.</p>}
        </div>
        <aside className="space-y-4">
          <section aria-label="V19 merge check" className="rounded-lg border border-white/10 p-3">
            <h3 className="text-sm font-medium">V19 merge check</h3>
            {!covered ? <p className="mt-2 text-xs text-zinc-400">No V19 deploy rule covers {pull.targetBranch}; only GitHub&apos;s own protection applies.</p> : (
              <ul className="mt-2 space-y-2">{pull.requirements.map((item) => <li key={item.label} className="flex gap-2 text-xs"><StateIcon state={item.state} /><span><span className="text-zinc-100">{item.label}</span><span className="block text-zinc-400">{item.detail}</span></span></li>)}</ul>
            )}
            {pull.statusPosted === "not_posted" && <p className="mt-2 text-xs text-zinc-400">V19 can&apos;t post this on GitHub yet: approve the V19 App&apos;s “Commit statuses” permission on GitHub.</p>}
            {pull.open && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {needsApproval && <button type="button" className="btn-secondary" disabled={busy !== null} onClick={() => void ask()}>{busy === "ask" ? "Asking…" : "Ask for approval"}</button>}
                <select aria-label="Merge style" value={style} onChange={(e) => setStyle(e.target.value as typeof style)} className="rounded-md border border-white/10 bg-black px-2 py-1 text-xs">
                  <option value="squash">Squash and merge</option><option value="merge">Merge commit</option><option value="rebase">Rebase and merge</option>
                </select>
                <button type="button" className="btn-primary" disabled={busy !== null || pull.verdict.state !== "success" || pull.draft} onClick={() => void merge()}>{busy === "merge" ? "Merging…" : "Merge"}</button>
              </div>
            )}
            {notice && <p role="status" className="mt-2 text-xs text-zinc-200">{notice}</p>}
          </section>
          {showLook && preview && (
            <section aria-label="See it running" className="rounded-lg border border-white/10 p-3">
              <h3 className="text-sm font-medium">See it running</h3>
              <p className="mt-1 text-xs text-zinc-400">{pull.open ? "Open this change on one of your workspace's registered addresses before you merge. Your look is recorded on the pull request." : "Looks recorded on this pull request."}</p>
              <PreviewLook subject={lookSubject} data={pull.open ? preview : { ...preview, enabled: false }} visits={looks} onRecorded={lookRecorded} />
            </section>
          )}
          <section aria-label="Checks" className="rounded-lg border border-white/10 p-3">
            <h3 className="text-sm font-medium">Checks</h3>
            {checks.length === 0 ? <p className="craft-empty-line mt-2">No checks on the latest commit yet.</p> : <ul className="mt-2 space-y-1">{checks.map((check) => <li key={check.name} className="flex gap-2 text-xs"><StateIcon state={checkState(check.state)} />{check.name === "v19/tests" ? <button type="button" className="text-left underline decoration-white/30 underline-offset-2 hover:decoration-white" onClick={() => showRunnerTests()}>{check.name}<span className="sr-only"> (show test results)</span></button> : check.name}</li>)}</ul>}
          </section>
          <section aria-label="Commits" className="rounded-lg border border-white/10 p-3">
            <h3 className="text-sm font-medium">Commits ({pull.commits.length})</h3>
            <ul className="mt-2 space-y-1">{pull.commits.map((commit) => <li key={commit.sha} className="text-xs text-zinc-300"><span className="font-mono text-zinc-500">{commit.sha.slice(0, 7)}</span> {commit.message}</li>)}</ul>
          </section>
        </aside>
      </div>
    </article>
  );
}

const LANE_COLOUR: Record<PullLaneInfo["tone"], string> = { red: "text-rose-300", green: "text-emerald-300", blue: "text-sky-300", neutral: "text-zinc-400" };
/** Re-read the list this often while it is on screen, and whenever the window comes back into focus. */
const REFRESH_MS = 60_000;

/**
 * Review, approve and merge GitHub pull requests in the desktop app: one list across repositories,
 * what needs someone first, each row saying the next step.
 */
export function PullRequestsPanel({ active }: { active: boolean }) {
  const [repositories, setRepositories] = useState<GithubPullRepository[] | null>(null);
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState<{ repository: string; number: number; showTests: boolean } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(false);
  const [readAt, setReadAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [lane, setLane] = useState<PullLane | null>(null);
  useEffect(() => {
    if (!active || open) return;
    let cancelled = false;
    setLoading(true);
    void desktopClient.listGithubPulls().then((r) => {
      if (cancelled) return;
      setLoading(false);
      if (r.ok) { setRepositories(r.data.repositories); setError(undefined); setReadAt(Date.now()); } else setError(r.error);
    });
    return () => { cancelled = true; };
  }, [active, open, refresh]);
  // Never leave a stale list on screen: re-read on a timer and when the person comes back to the window.
  useEffect(() => {
    if (!active || open) return;
    const again = () => setRefresh((n) => n + 1);
    const timer = window.setInterval(again, REFRESH_MS);
    const tick = window.setInterval(() => setNow(Date.now()), 15_000);
    const onFocus = () => { if (readAt && Date.now() - readAt > 15_000) again(); };
    window.addEventListener("focus", onFocus);
    return () => { window.clearInterval(timer); window.clearInterval(tick); window.removeEventListener("focus", onFocus); };
  }, [active, open, readAt]);

  const rows = useMemo(() => triagePulls((repositories ?? []).filter((repo) => repo.ok)), [repositories]);
  const counts = useMemo(() => laneCounts(rows), [rows]);
  const shown = lane ? rows.filter((row) => row.lane === lane) : rows;
  const unreadable = (repositories ?? []).filter((repo) => !repo.ok);

  if (open) return <PullDetail repository={open.repository} number={open.number} showTests={open.showTests} onBack={() => { setOpen(null); setRefresh((n) => n + 1); }} />;
  return (
    <section aria-label="Pull requests" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-2xl text-xs text-zinc-400">Every open pull request on your GitHub repositories, what needs someone first. V19 checks each against the deploy rules of the environments its branch feeds and posts the result on GitHub as v19/merge-check.</p>
        <span className="flex items-center gap-2">
          {readAt && <span className="text-xs text-zinc-500" aria-live="polite">{loading ? "Updating…" : freshnessLabel(readAt, now)}</span>}
          <button type="button" className="btn-secondary btn-quiet" disabled={loading} onClick={() => setRefresh((n) => n + 1)}><RefreshCw size={15} aria-hidden="true" className={loading ? "animate-spin" : undefined} />Refresh</button>
        </span>
      </div>
      {error && <Notice onRetry={() => setRefresh((n) => n + 1)}>Pull requests couldn&apos;t be read.</Notice>}
      {!error && !repositories && <p role="status" className="text-sm text-zinc-400">Loading pull requests…</p>}
      {repositories?.length === 0 && <p className="craft-empty-line">No GitHub repository is registered yet.</p>}
      {rows.length > 0 && (
        <div role="group" aria-label="Show pull requests" className="flex flex-wrap gap-1.5">
          <button type="button" className="studio-home-context-chip text-xs" aria-pressed={lane === null} onClick={() => setLane(null)}>All <span className="text-zinc-500">{rows.length}</span></button>
          {PULL_LANE_ORDER.filter((key) => counts[key] > 0).map((key) => (
            <button key={key} type="button" className="studio-home-context-chip text-xs" aria-pressed={lane === key} onClick={() => setLane(lane === key ? null : key)}>
              <span className={LANE_COLOUR[PULL_LANES[key].tone]}>{PULL_LANES[key].label}</span> <span className="text-zinc-500">{counts[key]}</span>
            </button>
          ))}
        </div>
      )}
      {repositories && repositories.length > 0 && rows.length === 0 && unreadable.length < repositories.length && <p className="craft-empty-line">No open pull requests. Nothing is waiting on you.</p>}
      {shown.length > 0 && (
        <ul aria-label={lane ? PULL_LANES[lane].label : "Open pull requests"} className="rounded-lg border border-white/10">
          {shown.map(({ repository, pull, lane: rowLane }) => {
            const info = PULL_LANES[rowLane];
            return (
              <li key={`${repository}#${pull.number}`} className="border-t border-white/5 first:border-t-0">
                <button type="button" onClick={() => setOpen({ repository, number: pull.number, showTests: rowLane === "tests_failed" })} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-white/[0.03]" aria-label={`${pull.title}, ${repository} #${pull.number}. ${info.nextStep}${pull.look ? `. ${pull.look.line}` : ""}`}>
                  <span className="flex min-w-0 items-start gap-2"><GitPullRequest size={15} className={`mt-0.5 shrink-0 ${LANE_COLOUR[info.tone]}`} aria-hidden="true" /><span className="min-w-0"><span className="block truncate text-sm">{pull.title}</span><span className="text-xs text-zinc-500"><span className="font-mono">{repository}</span> #{pull.number} by {pull.author || "unknown"} into {pull.targetBranch}</span><SeenRunning look={pull.look} /></span></span>
                  <span className="flex shrink-0 flex-col items-end gap-0.5">
                    <span className={`text-xs ${LANE_COLOUR[info.tone]}`}>{info.nextStep}</span>
                    {/* The next step already says the merge check's state; only the test result adds something (and not when it is the reason). */}
                    {rowLane !== "tests_failed" && <TestsBadge status={pull.tests} />}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {unreadable.map((repo) => (
        <Notice key={repo.repository} onRetry={() => setRefresh((n) => n + 1)}><span className="font-mono">{repo.repository}</span>: {repo.error === "github_not_connected" ? "the V19 GitHub App isn't installed on this repository." : "GitHub couldn't be read for this repository."}</Notice>
      ))}
    </section>
  );
}
