import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { prisma } from "@/lib/db";
import { stepFlakes, stepHistoryLine } from "@/lib/ci/flakyReport";
import { readFlakyReport } from "@/lib/ci/flakyReportServer";
import { failedTestLabel, failedTestsForJob } from "@/lib/ci/failedTests";
import { unusualSteps } from "@/lib/ci/stepTrend";
import { readTrendJobs } from "@/lib/ci/stepTrendServer";
import { CI_MAX_ATTEMPTS, ciReasonLabel, failedStepName, flakyVerdict, formatDuration, parseAttempts, speedComparison, waitAndRun, waitAndRunLabel } from "@/lib/ci/ciKernel";

export const dynamic = "force-dynamic";

type Step = { name: string; status: string; durationMs: number | null };

/** One V19 Runner test job: its steps, the end of its log and the GitHub comparison. */
export default async function RunnerJobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const context = await currentContext();
  if (!context.isAuthenticated || !context.organizationId) redirect(`/auth/signin?callbackUrl=/control/runners/${encodeURIComponent(id)}`);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) notFound();
  const job = await prisma.ciJob.findFirst({ where: { id, organizationId: String(context.organizationId) } }).catch(() => null);
  if (!job) notFound();
  const steps = Array.isArray(job.steps) ? job.steps as Step[] : [];
  const pipelineSteps = Array.isArray((job.pipeline as { steps?: unknown })?.steps) ? (job.pipeline as { steps: Array<{ name: string }> }).steps : [];
  const speed = speedComparison(job.durationMs, job.githubDurationMs);
  const split = waitAndRunLabel(waitAndRun(job.createdAt, job.claimedAt, job.finishedAt), job.status);
  const reason = ciReasonLabel(job.reason);
  const flaky = flakyVerdict(job);
  const earlier = parseAttempts(job.attempts).reverse();
  const failed = job.status === "failed" || job.status === "timed_out";
  const failedTests = failedTestsForJob({ status: job.status, logTail: job.logTail, attempts: [...earlier].reverse() });
  const historyStep = failed ? failedStepName(job.steps) : flaky?.failedStep ?? null;
  // Best-effort: an unreadable history leaves the line out rather than claiming the step never flaked.
  const history = historyStep && (failed || flaky)
    ? await readFlakyReport(String(context.organizationId), { owner: job.owner, name: job.name })
      .then((report) => stepHistoryLine({ status: job.status, flaky: Boolean(flaky), step: historyStep, flakes: stepFlakes(report, `${job.owner}/${job.name}`, historyStep) }))
      .catch(() => null)
    : null;
  // Best-effort: unreadable step times leave the lines out rather than saying nothing was slower.
  const slow = job.status === "queued" || job.status === "running" ? [] : await readTrendJobs(String(context.organizationId), { owner: job.owner, name: job.name })
    .then(({ jobs }) => unusualSteps(job, jobs))
    .catch(() => []);
  return (
    <div>
      <p className="text-sm"><Link href="/control/runners" className="text-zinc-400 underline">Runners</Link></p>
      <h1 className="mt-2 text-2xl font-semibold tracking-[-0.04em]"><span className="font-mono">{job.owner}/{job.name}</span> {job.prNumber ? `#${job.prNumber}` : job.ref}</h1>
      <p className="mt-2 text-sm text-zinc-400">Commit <span className="font-mono text-zinc-300">{job.commitSha}</span> · {job.status.replace("_", " ")}{job.durationMs ? ` in ${formatDuration(job.durationMs)}` : ""}{reason ? ` · ${reason}` : ""}{job.attempt > 1 ? ` · attempt ${job.attempt} of ${CI_MAX_ATTEMPTS}` : ""}</p>
      {flaky && <p className="mt-1 text-sm text-zinc-200"><span className="cockpit-state-dot" data-tone="red" aria-hidden="true" />{flaky.label}{flaky.failedStep ? `, first in “${flaky.failedStep}”` : ""}. The merge check counts this pass, but the test itself may fail again.</p>}
      {history && <p className="mt-1 text-sm text-zinc-300">{history}</p>}
      {failedTests && (
        <section aria-label="Failing tests" className="mt-3 rounded-md border border-white/8 px-3 py-2">
          <p className="text-sm text-zinc-200">{failedTests.attempt ? `Attempt ${failedTests.attempt} failed in these tests. ` : ""}{failedTests.summary}</p>
          <ul className="mt-1 space-y-0.5">
            {failedTests.tests.map((test) => <li key={`${test.file ?? ""}:${test.name ?? ""}`} className="break-words font-mono text-xs text-zinc-300"><span className="cockpit-state-dot" data-tone="red" aria-hidden="true" />{failedTestLabel(test)}</li>)}
          </ul>
          {failedTests.more > 0 && <p className="mt-1 text-xs text-zinc-400">And {failedTests.more} more in the log below.</p>}
        </section>
      )}
      {slow.map((step) => <p key={step.step} className="mt-1 text-sm text-zinc-300">{step.line}</p>)}
      {split && <p className="mt-1 text-sm text-zinc-400">{split}</p>}
      {speed && <p className={`mt-1 text-sm ${speed.faster ? "text-emerald-300" : "text-zinc-300"}`}>{speed.label}{job.githubWorkflow ? ` (GitHub workflow ${job.githubWorkflow})` : ""}</p>}
      {job.statusPosted === "not_posted" && <p className="mt-1 text-sm text-zinc-300">GitHub didn&apos;t accept the v19/tests status. Approve the V19 GitHub App&apos;s Commit statuses permission so the result shows on the pull request.</p>}
      <ol className="mt-6 space-y-1" aria-label="Steps">
        {pipelineSteps.map((step, i) => {
          const s = steps[i];
          return <li key={i} className="flex justify-between gap-3 rounded-md border border-white/8 px-3 py-2 text-sm"><span className="text-zinc-200">{step.name}</span><span className="text-zinc-400">{s ? `${s.status.replace("_", " ")}${s.durationMs !== null ? ` · ${formatDuration(s.durationMs)}` : ""}` : "not started"}</span></li>;
        })}
      </ol>
      <h2 className="mt-6 text-sm text-zinc-300">Log (last 200 KB)</h2>
      <pre className="mt-2 max-h-[60vh] overflow-auto rounded-lg border border-white/8 bg-black p-3 text-xs leading-5 text-zinc-200">{job.logTail || "No output yet."}</pre>
      {earlier.length > 0 && (
        <section aria-label="Earlier attempts" className="mt-6">
          <h2 className="text-sm text-zinc-300">Earlier attempts on this commit</h2>
          <ol className="mt-2 space-y-2">
            {earlier.map((a) => (
              <li key={a.attempt} className="rounded-md border border-white/8 px-3 py-2 text-sm">
                <p className="text-zinc-200"><span className="cockpit-state-dot" data-tone={a.status === "succeeded" ? "green" : a.status === "failed" || a.status === "timed_out" ? "red" : undefined} aria-hidden="true" />Attempt {a.attempt}: {a.status.replace("_", " ")}{a.failedStep ? ` at “${a.failedStep}”` : ""}{a.durationMs ? ` · ${formatDuration(a.durationMs)}` : ""}{a.exitCode !== null && a.exitCode !== 0 ? ` · exit code ${a.exitCode}` : ""}{a.finishedAt ? ` · finished ${new Date(a.finishedAt).toUTCString().slice(5, 22)} UTC` : ""}</p>
                {a.logTail && <details className="mt-1"><summary className="cursor-pointer text-xs text-zinc-400">Log end (last 16 KB)</summary><pre className="mt-1 max-h-[40vh] overflow-auto rounded border border-white/8 bg-black p-2 text-xs leading-5 text-zinc-200">{a.logTail}</pre></details>}
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
