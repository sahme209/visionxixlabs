import { useCallback, useEffect, useRef, useState } from "react";
import { CircleCheck, CircleDashed, CircleMinus, CircleX, LoaderCircle } from "lucide-react";
import { CI_MAX_ATTEMPTS, CI_SUPERSEDED_REASON, ciReasonLabel, formatDuration, speedComparison, waitAndRun, waitAndRunLabel } from "../../../../lib/ci/ciKernel";
import { failedTestLabel } from "../../../../lib/ci/failedTests";
import { desktopClient, type RunnerTestJob } from "../../lib/desktopClient";
import { Notice } from "../Notice";

/** Where the Checks list's v19/tests row points. */
export const RUNNER_TESTS_ANCHOR = "v19-runner-tests";

const STATUS: Record<RunnerTestJob["status"], { label: string; tone?: "blue" | "green" | "red" }> = {
  queued: { label: "Waiting for a runner" },
  running: { label: "Running", tone: "blue" },
  succeeded: { label: "Passed", tone: "green" },
  failed: { label: "Failed", tone: "red" },
  timed_out: { label: "Timed out", tone: "red" },
  cancelled: { label: "Cancelled" },
};

const STEP_WORDS: Record<string, string> = { succeeded: "passed", failed: "failed", skipped: "skipped", running: "running", timed_out: "timed out" };

const RERUN_ERRORS: Record<string, string> = {
  forbidden_role: "Your role can't run tests again. Ask an owner, admin or operator.",
  desktop_session_required: "Your role can't run tests again. Ask an owner, admin or operator.",
  job_not_finished: "These tests are already queued or running.",
  job_passed: "These tests already passed on this commit.",
  job_superseded: "A newer commit replaced this one. Its tests are the ones that count.",
  pipeline_invalid: "The commit's .v19/ci.json is invalid. Fix it in a new commit; running again won't help.",
  attempt_limit: `This commit has been tested ${CI_MAX_ATTEMPTS} times. Fix the test or push a new commit; another try won't tell you more.`,
  no_runner: "No server takes this job: none has test jobs switched on, or they only test the newest commit on main. An admin changes this under Runners in the web cockpit.",
};

const CANCEL_ERRORS: Record<string, string> = {
  forbidden_role: "Your role can't stop tests. Ask an owner, admin or operator.",
  desktop_session_required: "Your role can't stop tests. Ask an owner, admin or operator.",
  job_finished: "These tests already finished.",
  job_not_found: "This test job no longer exists. Reload the pull request.",
};

function StepIcon({ status }: { status: string | undefined }) {
  if (status === "succeeded") return <CircleCheck size={15} className="shrink-0 text-emerald-300" aria-hidden="true" />;
  if (status === "failed" || status === "timed_out") return <CircleX size={15} className="shrink-0 text-rose-300" aria-hidden="true" />;
  if (status === "running") return <LoaderCircle size={15} className="shrink-0 animate-spin text-sky-300 motion-reduce:animate-none" aria-hidden="true" />;
  if (status === "skipped") return <CircleMinus size={15} className="shrink-0 text-zinc-500" aria-hidden="true" />;
  return <CircleDashed size={15} className="shrink-0 text-zinc-500" aria-hidden="true" />;
}

/**
 * V19 Runner's tests for the pull request's head commit: result, steps, the end of the log and GitHub's time for
 * the same commit, so a reviewer never needs the web cockpit or github.com to see why v19/tests failed.
 * Renders nothing when V19 Runner hasn't tested this commit (a repository without .v19/ci.json).
 */
export function RunnerTestResult({ repository, commitSha, focusOnLoad = false }: { repository: string; commitSha: string; focusOnLoad?: boolean }) {
  const [job, setJob] = useState<RunnerTestJob | null | undefined>(undefined);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState<"stop" | "rerun" | null>(null);
  const [notice, setNotice] = useState<string>();
  const [reload, setReload] = useState(0);
  const [showLog, setShowLog] = useState<boolean | null>(null);

  const read = useCallback(async () => {
    const r = await desktopClient.readRunnerTestJob(repository, commitSha);
    if (r.ok) { setJob(r.data); setError(false); } else setError(true);
  }, [repository, commitSha]);

  useEffect(() => { void read(); }, [read, reload]);

  // Opened from a "Tests failed" row: land on why, once, as soon as the result is there.
  const focused = useRef(false);
  useEffect(() => {
    if (!focusOnLoad || !job || focused.current) return;
    focused.current = true;
    const section = document.getElementById(RUNNER_TESTS_ANCHOR);
    section?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    section?.focus({ preventScroll: true });
  }, [focusOnLoad, job]);

  // Follow a job that is still waiting or running.
  const live = job?.status === "queued" || job?.status === "running";
  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => { void read(); }, 5000);
    return () => window.clearInterval(timer);
  }, [live, read]);

  async function stop() {
    if (!job) return;
    setBusy("stop");
    const r = await desktopClient.cancelRunnerTestJob(job.id);
    setBusy(null);
    setNotice(r.ok ? undefined : CANCEL_ERRORS[r.error] ?? "The tests couldn't be stopped. Try again.");
    if (r.ok) setReload((n) => n + 1);
  }

  async function rerun() {
    if (!job) return;
    setBusy("rerun");
    const r = await desktopClient.rerunRunnerTestJob(job.id);
    setBusy(null);
    setNotice(r.ok ? undefined : RERUN_ERRORS[r.error] ?? "The tests couldn't be queued again. Try again.");
    if (r.ok) { setShowLog(null); setReload((n) => n + 1); }
  }

  if (error && job === undefined) {
    return (
      <section id={RUNNER_TESTS_ANCHOR} tabIndex={-1} aria-label="Tests on V19 Runner" className="rounded-lg border border-white/10 p-3">
        <h3 className="text-sm font-medium">Tests on V19 Runner</h3>
        <Notice className="mt-2" onRetry={() => setReload((n) => n + 1)}>V19 Runner&apos;s test results couldn&apos;t be read.</Notice>
      </section>
    );
  }
  if (!job) return null;

  const status = STATUS[job.status] ?? { label: job.status };
  const reported = job.steps ?? [];
  const names = job.pipelineSteps.length ? job.pipelineSteps : reported.map((step) => step.name);
  const reason = job.status === "cancelled" || job.status === "failed" || job.status === "timed_out" ? ciReasonLabel(job.reason) : null;
  const split = waitAndRunLabel(waitAndRun(job.createdAt, job.claimedAt, job.finishedAt), job.status);
  const speed = job.status === "succeeded" ? speedComparison(job.durationMs, job.githubDurationMs) : null;
  const failedOut = job.status === "failed" || job.status === "timed_out";
  const logOpen = showLog ?? failedOut;
  const attempt = job.attempt ?? 1;
  const earlier = job.attempts ?? [];
  const atLimit = attempt >= CI_MAX_ATTEMPTS;
  const canRerun = !atLimit && (failedOut || (job.status === "cancelled" && job.reason !== CI_SUPERSEDED_REASON));

  return (
    <section id={RUNNER_TESTS_ANCHOR} tabIndex={-1} aria-label="Tests on V19 Runner" className="rounded-lg border border-white/10 p-3 outline-none">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Tests on V19 Runner</h3>
        <div className="flex items-center gap-2">
          <span className="status-badge" data-tone={status.tone}>{status.label}</span>
          {live && !job.cancelRequested && <button type="button" className="btn-secondary btn-quiet" disabled={busy !== null} onClick={() => void stop()}>{busy === "stop" ? "Stopping…" : "Stop tests"}</button>}
          {canRerun && <button type="button" className="btn-secondary btn-quiet" disabled={busy !== null} onClick={() => void rerun()}>{busy === "rerun" ? "Queuing…" : "Run tests again"}</button>}
          {live && job.cancelRequested && <span className="text-xs text-zinc-400">Stopping…</span>}
        </div>
      </div>
      <p className="mt-1 text-xs text-zinc-400">
        Commit <span className="font-mono text-zinc-300">{job.commitSha.slice(0, 7)}</span>
        {attempt > 1 ? ` · attempt ${attempt} of ${CI_MAX_ATTEMPTS}` : ""}
        {job.durationMs ? ` · took ${formatDuration(job.durationMs)}` : ""}
        {reason ? ` · ${reason}` : ""}
      </p>
      {job.flaky && (
        <p className="mt-1 flex items-start gap-2 text-xs text-zinc-200">
          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-rose-300" aria-hidden="true" />
          <span>{job.flaky.label}{job.flaky.failedStep ? `, first in “${job.flaky.failedStep}”` : ""}. The merge check counts this pass, but the test itself may fail again.</span>
        </p>
      )}
      {job.failedTests && job.failedTests.tests.length > 0 && (
        <div className="mt-2 rounded-md border border-white/8 px-3 py-2">
          <p className="text-xs text-zinc-200">{job.failedTests.attempt ? `Attempt ${job.failedTests.attempt} failed in these tests. ` : ""}{job.failedTests.summary}</p>
          <ul aria-label="Failing tests" className="mt-1 space-y-0.5">
            {job.failedTests.tests.map((test) => (
              <li key={`${test.file ?? ""}:${test.name ?? ""}`} className="flex items-start gap-2 text-xs text-zinc-300">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-rose-300" aria-hidden="true" />
                <span className="min-w-0 break-words font-mono">{failedTestLabel(test)}</span>
              </li>
            ))}
          </ul>
          {job.failedTests.more > 0 && <p className="mt-1 text-xs text-zinc-400">And {job.failedTests.more} more in the log.</p>}
        </div>
      )}
      {job.stepHistory?.line && <p className="mt-1 text-xs text-zinc-300">{job.stepHistory.line}</p>}
      {job.slowSteps && job.slowSteps.length > 0 && (
        <ul aria-label="Steps slower than usual" className="mt-1 space-y-0.5">
          {job.slowSteps.slice(0, 3).map((step) => <li key={step.step} className="text-xs text-zinc-300">{step.line}</li>)}
        </ul>
      )}
      {atLimit && failedOut && <p className="mt-1 text-xs text-zinc-300">Tested {CI_MAX_ATTEMPTS} times on this commit. Fix the test or push a new commit.</p>}
      {split && <p className="text-xs text-zinc-400">{split}</p>}
      {speed && <p className={`text-xs ${speed.faster ? "text-emerald-300" : "text-zinc-300"}`}>{speed.label}</p>}
      {job.statusPosted === "not_posted" && <p className="mt-1 text-xs text-zinc-400">GitHub didn&apos;t accept the v19/tests result. Approve the V19 App&apos;s “Commit statuses” permission on GitHub so it shows there too.</p>}
      {notice && <p role="status" className="mt-2 text-xs text-zinc-200">{notice}</p>}

      {names.length > 0 && (
        <ol aria-label="Test steps" className="mt-3 divide-y divide-white/5 rounded-md border border-white/8">
          {names.map((name, index) => {
            const step = reported[index];
            return (
              <li key={`${index}-${name}`} className="flex items-center justify-between gap-3 px-3 py-1.5 text-xs">
                <span className="flex min-w-0 items-center gap-2"><StepIcon status={step?.status} /><span className="truncate text-zinc-100">{name}</span></span>
                <span className="shrink-0 text-zinc-400">{step ? `${STEP_WORDS[step.status] ?? step.status}${step.durationMs !== null ? ` · ${formatDuration(step.durationMs)}` : ""}` : "not started"}</span>
              </li>
            );
          })}
        </ol>
      )}

      {job.status !== "queued" && (
        <div className="mt-3">
          <button type="button" className="btn-secondary btn-quiet" aria-expanded={logOpen} onClick={() => setShowLog(!logOpen)}>{logOpen ? "Hide log" : "Show log"}</button>
          {logOpen && <pre ref={(el) => { if (el) el.scrollTop = el.scrollHeight; }} aria-label="Test log (last 200 KB)" className="mt-2 max-h-[50vh] overflow-auto rounded-md border border-white/8 bg-black p-3 text-[12px] leading-5 text-zinc-200">{job.logTail || "No output yet."}</pre>}
        </div>
      )}
      {earlier.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs text-zinc-300">Earlier attempts on this commit ({earlier.length})</summary>
          <ol aria-label="Earlier attempts" className="mt-2 space-y-2">
            {[...earlier].reverse().map((a) => {
              const word = STATUS[a.status]?.label ?? a.status;
              return (
                <li key={a.attempt} className="rounded-md border border-white/8 px-3 py-2 text-xs">
                  <p className="flex items-center gap-2 text-zinc-200"><StepIcon status={a.status} />Attempt {a.attempt}: {word}{a.failedStep ? ` at “${a.failedStep}”` : ""}{a.durationMs ? ` · ${formatDuration(a.durationMs)}` : ""}{a.exitCode !== null && a.exitCode !== 0 ? ` · exit code ${a.exitCode}` : ""}</p>
                  {a.logTail && (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-zinc-400">Log end</summary>
                      <pre aria-label={`Attempt ${a.attempt} log end`} className="mt-1 max-h-64 overflow-auto rounded border border-white/8 bg-black p-2 text-[12px] leading-5 text-zinc-200">{a.logTail}</pre>
                    </details>
                  )}
                </li>
              );
            })}
          </ol>
        </details>
      )}
    </section>
  );
}
