import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Download, ExternalLink, GitBranch, Package } from "lucide-react";
import { CodeRepoHeader, CodeUnavailable, FORGEJO_ERROR_TEXT } from "@/components/cockpit/code/CodeChrome";
import { JobLogViewer } from "@/components/cockpit/code/CodeActions";
import { RunStateIcon, runStateText } from "@/components/cockpit/code/CodeActionsView";
import { formatBytes, relativeTime, shortSha } from "@/components/cockpit/code/codeFormat";
import { codeActionsPath, codeJobLogPath, codeRunPath, codeTreePath } from "@/lib/integrations/forgejo/codePaths";
import { loadRun } from "@/lib/integrations/forgejo/forgejoActions";
import { MAX_JOB_LOG_BYTES } from "@/lib/integrations/forgejo/forgejoActionsClient";
import { formatDuration, secondsBetween } from "@/lib/integrations/forgejo/actionLog";
import { codePageContext, SEGMENT } from "../../../../../codeAccess";

export const dynamic = "force-dynamic";

/** One workflow run: its jobs, and the selected job's log by step. */
export default async function CodeRunPage({ params, searchParams }: { params: Promise<{ owner: string; repo: string; run: string }>; searchParams: Promise<{ job?: string; by?: string }> }) {
  const { owner, repo, run: runParam } = await params;
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo) || !/^\d{1,12}$/.test(runParam)) notFound();
  const query = await searchParams;
  const value = Number(runParam);
  const jobId = /^\d{1,12}$/.test(query.job ?? "") ? Number(query.job) : null;
  const { organizationId } = await codePageContext(codeRunPath(owner, repo, value));
  const loaded = await loadRun(organizationId, owner, repo, query.by === "number" ? { number: value } : { id: value }, jobId).catch(() => null);
  if (!loaded || !loaded.ok) return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[loaded?.error ?? "forgejo_api_failed"]} action={{ href: codeActionsPath(owner, repo), label: "Back to Actions" }} />;
  const { repo: meta, run, jobs, job, log, artifacts } = loaded.data;
  // Links from the server name runs by number; settle on the id so the URL is stable.
  if (query.by === "number") redirect(codeRunPath(owner, repo, run.id, job?.id));
  const runSeconds = secondsBetween(run.startedAt, run.completedAt);
  return (
    <div className="space-y-5">
      <CodeRepoHeader owner={owner} name={repo} repo={meta} active="actions" trail={[{ label: "Actions", href: codeActionsPath(owner, repo) }, { label: `#${run.number}` }]} />
      <div className="flex flex-wrap items-start gap-3">
        <RunStateIcon status={run.status} conclusion={run.conclusion} className="mt-1 h-5 w-5" />
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-medium tracking-tight text-zinc-100">{run.title || run.workflow} <span className="font-normal text-zinc-500">#{run.number}</span></h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-zinc-400">
            <span>{runStateText(run.status, run.conclusion)}{runSeconds !== null ? ` in ${formatDuration(runSeconds)}` : ""}</span>
            <span>{run.workflow}</span>
            <span>{run.event}{run.actor ? ` by ${run.actor}` : ""}</span>
            {run.branch && <Link href={codeTreePath(owner, repo, run.branch)} className="inline-flex items-center gap-1 rounded-md bg-sky-400/10 px-1.5 py-0.5 font-mono text-[12px] text-sky-200"><GitBranch aria-hidden className="h-3 w-3" />{run.branch}</Link>}
            {run.headSha && <span className="font-mono text-[12px]">{shortSha(run.headSha)}</span>}
            {run.startedAt && <span>Started {relativeTime(run.startedAt)}</span>}
          </p>
        </div>
        {run.htmlUrl && <a href={run.htmlUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 rounded-lg border border-white/12 px-2.5 py-1 text-xs text-zinc-200 hover:bg-white/5">On server<ExternalLink aria-hidden className="h-3 w-3" /></a>}
      </div>
      <div className="grid gap-5 lg:grid-cols-[15rem_1fr]">
        <nav aria-label="Jobs" className="space-y-1">
          <p className="px-2 text-[11px] uppercase tracking-wide text-zinc-500">Jobs</p>
          {jobs.map((row) => {
            const seconds = secondsBetween(row.startedAt, row.completedAt);
            return (
              <Link key={row.id} href={codeRunPath(owner, repo, run.id, row.id)} aria-current={job?.id === row.id ? "page" : undefined} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] ${job?.id === row.id ? "bg-white/[0.06] text-zinc-100" : "text-zinc-400 hover:bg-white/[0.03] hover:text-white"}`}>
                <RunStateIcon status={row.status} conclusion={row.conclusion} className="h-3.5 w-3.5" />
                <span className="flex-1 truncate">{row.name}</span>
                {seconds !== null && <span className="text-[12px] tabular-nums text-zinc-500">{formatDuration(seconds)}</span>}
              </Link>
            );
          })}
          {jobs.length === 0 && <p className="px-2 text-[12px] text-zinc-500">The server didn&apos;t list this run&apos;s jobs.</p>}
          {artifacts.length > 0 && (
            <div className="pt-4">
              <p className="px-2 text-[11px] uppercase tracking-wide text-zinc-500">Artifacts</p>
              <ul className="mt-1 space-y-0.5">
                {artifacts.map((row) => (
                  <li key={row.id} className="flex items-center gap-2 px-2 py-1 text-[12px]">
                    <Package aria-hidden className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                    <span className={`flex-1 truncate ${row.expired ? "text-zinc-600 line-through" : "text-zinc-200"}`}>{row.name}</span>
                    <span className="tabular-nums text-zinc-500">{row.expired ? "expired" : formatBytes(row.size)}</span>
                  </li>
                ))}
              </ul>
              {run.htmlUrl && <a href={run.htmlUrl} target="_blank" rel="noreferrer noopener" className="mt-1 inline-flex items-center gap-1 px-2 text-[12px] text-zinc-400 underline-offset-2 hover:text-white hover:underline">Download on the server<ExternalLink aria-hidden className="h-3 w-3" /></a>}
            </div>
          )}
        </nav>
        <section className="min-w-0 space-y-2">
          {job && (
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="flex items-center gap-2 text-[15px] font-medium text-zinc-100"><RunStateIcon status={job.status} conclusion={job.conclusion} />{job.name}</h2>
              <span className="text-[12px] text-zinc-500">{job.runner ? `on ${job.runner}` : ""}{job.labels.length ? ` · ${job.labels.join(", ")}` : ""}</span>
              {log && log !== "too_large" && <a href={codeJobLogPath(owner, repo, job.id)} download className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-white/12 px-2.5 py-1 text-xs text-zinc-200 hover:bg-white/5"><Download aria-hidden className="h-3.5 w-3.5" />Raw log</a>}
            </div>
          )}
          {!job ? null : log === null ? (
            <p className="rounded-xl border border-white/10 px-4 py-8 text-center text-[13px] text-zinc-400">{job.status === "completed" ? "This job has no log (it may have been skipped, or its log expired)." : "The log appears once a runner picks up this job."}</p>
          ) : log === "too_large" ? (
            <p className="rounded-xl border border-white/10 px-4 py-8 text-center text-[13px] text-zinc-400">This log is larger than {Math.round(MAX_JOB_LOG_BYTES / 1024 / 1024)} MB. {job.htmlUrl && <a href={job.htmlUrl} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2">Open it on the server</a>}</p>
          ) : (
            <>
              <JobLogViewer sections={log.sections} durations={log.sections.map((section) => formatDuration(secondsBetween(section.startedAt, section.endedAt)))} />
              {log.truncated && <p className="text-[12px] text-amber-200/80">Showing the last {log.sections.reduce((sum, section) => sum + section.lines.length, 0).toLocaleString("en-US")} of {log.lineCount.toLocaleString("en-US")} lines; download the raw log for all of it.</p>}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
