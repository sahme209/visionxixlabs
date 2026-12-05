import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink, GitBranch, PlayCircle } from "lucide-react";
import { CodeRepoHeader, CodeUnavailable, FORGEJO_ERROR_TEXT } from "@/components/cockpit/code/CodeChrome";
import { RunWorkflowButton } from "@/components/cockpit/code/CodeActions";
import { RunStateIcon, runStateText } from "@/components/cockpit/code/CodeActionsView";
import { relativeTime, shortSha } from "@/components/cockpit/code/codeFormat";
import { codeActionsPath, codeRunPath, codeTreePath } from "@/lib/integrations/forgejo/codePaths";
import { loadActionsHome } from "@/lib/integrations/forgejo/forgejoActions";
import { RUNS_PER_PAGE } from "@/lib/integrations/forgejo/forgejoActionsClient";
import { formatDuration, secondsBetween } from "@/lib/integrations/forgejo/actionLog";
import { codePageContext, SEGMENT } from "../../../codeAccess";

export const dynamic = "force-dynamic";

const STATUS_FILTERS: Array<{ id: string; label: string }> = [
  { id: "", label: "All" },
  { id: "failure", label: "Failed" },
  { id: "success", label: "Succeeded" },
  { id: "in_progress", label: "Running" },
  { id: "queued", label: "Queued" },
];

const EVENT_TEXT: Record<string, string> = { push: "Push", pull_request: "Pull request", workflow_dispatch: "Run by hand", schedule: "Schedule", release: "Release" };

/** The repository's CI runs (Forgejo / Gitea Actions), newest first, by workflow, branch and result. */
export default async function CodeActionsPage({ params, searchParams }: { params: Promise<{ owner: string; repo: string }>; searchParams: Promise<{ workflow?: string; branch?: string; status?: string; page?: string }> }) {
  const { owner, repo } = await params;
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo)) notFound();
  const query = await searchParams;
  const workflow = (query.workflow ?? "").slice(0, 200);
  const branch = (query.branch ?? "").slice(0, 255);
  const status = STATUS_FILTERS.some((row) => row.id === query.status) ? query.status ?? "" : "";
  const page = Math.max(1, Math.min(200, Number.parseInt(query.page ?? "1", 10) || 1));
  const { organizationId, canMerge } = await codePageContext(codeActionsPath(owner, repo));
  const loaded = await loadActionsHome(organizationId, owner, repo, page, { ...(workflow ? { workflow } : {}), ...(branch ? { branch } : {}), ...(status ? { status } : {}) }).catch(() => null);
  if (!loaded || !loaded.ok) return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[loaded?.error ?? "forgejo_api_failed"]} action={{ href: "/control/code", label: "Back to Code" }} />;
  const { repo: meta, workflows, branches, runs, total, source } = loaded.data;
  const filters = { workflow, branch, status };
  const chip = (active: boolean) => `rounded-full border px-2.5 py-0.5 text-[12px] ${active ? "border-sky-400/50 text-sky-100" : "border-white/10 text-zinc-300 hover:bg-white/5"}`;
  return (
    <div className="space-y-5">
      <CodeRepoHeader owner={owner} name={repo} repo={meta} active="actions" trail={[{ label: "Actions" }]} />
      <div className="grid gap-5 lg:grid-cols-[14rem_1fr]">
        <nav aria-label="Workflows" className="space-y-1">
          <p className="px-2 text-[11px] uppercase tracking-wide text-zinc-500">Workflows</p>
          <Link href={codeActionsPath(owner, repo, { branch, status })} aria-current={!workflow ? "page" : undefined} className={`block rounded-lg px-2 py-1.5 text-[13px] ${!workflow ? "bg-white/[0.06] text-zinc-100" : "text-zinc-400 hover:bg-white/[0.03] hover:text-white"}`}>All workflows</Link>
          {workflows.map((row) => (
            <Link key={row.id} href={codeActionsPath(owner, repo, { workflow: row.id, branch, status })} aria-current={workflow === row.id ? "page" : undefined} className={`block truncate rounded-lg px-2 py-1.5 text-[13px] ${workflow === row.id ? "bg-white/[0.06] text-zinc-100" : "text-zinc-400 hover:bg-white/[0.03] hover:text-white"}`}>
              {row.name}{row.state !== "active" && <span className="ml-1 text-[12px] text-zinc-500">(off)</span>}
            </Link>
          ))}
          {workflows.length === 0 && <p className="px-2 text-[12px] text-zinc-500">No workflow files yet. Add one under <code className="font-mono">.forgejo/workflows/</code> (or <code className="font-mono">.gitea/</code>, <code className="font-mono">.github/</code>).</p>}
        </nav>
        <section className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {STATUS_FILTERS.map((row) => <Link key={row.id || "all"} href={codeActionsPath(owner, repo, { ...filters, status: row.id })} aria-current={status === row.id ? "page" : undefined} className={chip(status === row.id)}>{row.label}</Link>)}
            <form action={codeActionsPath(owner, repo)} className="ml-auto flex items-center gap-1.5">
              {workflow && <input type="hidden" name="workflow" value={workflow} />}
              {status && <input type="hidden" name="status" value={status} />}
              <label className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-black/30 px-2 py-1"><GitBranch aria-hidden className="h-3.5 w-3.5 text-zinc-500" /><span className="sr-only">Branch</span>
                <select name="branch" defaultValue={branch} className="bg-transparent font-mono text-[12px] text-zinc-100 outline-none">
                  <option value="">All branches</option>
                  {branches.map((row) => <option key={row.name} value={row.name}>{row.name}</option>)}
                </select>
              </label>
              <button type="submit" className="rounded-lg border border-white/12 px-2 py-1 text-xs text-zinc-200 hover:bg-white/5">Filter</button>
            </form>
            {canMerge && <RunWorkflowButton repository={`${owner}/${repo}`} workflows={workflows.filter((row) => row.state === "active").map((row) => ({ id: row.id, name: row.name }))} branches={branches.map((row) => row.name)} defaultBranch={branch && branches.some((row) => row.name === branch) ? branch : meta?.defaultBranch ?? branches[0]?.name ?? "main"} />}
          </div>
          <div className="overflow-hidden rounded-xl border border-white/10">
            <p className="border-b border-white/10 bg-white/[0.03] px-4 py-2 text-[12px] text-zinc-400">{total} workflow run{total === 1 ? "" : "s"}{workflow ? ` of ${workflows.find((row) => row.id === workflow)?.name ?? workflow}` : ""}</p>
            <ul className="divide-y divide-white/[0.06]">
              {runs.map((run) => {
                const href = source === "runs" ? codeRunPath(owner, repo, run.id) : run.htmlUrl;
                const seconds = secondsBetween(run.startedAt, run.completedAt);
                return (
                  <li key={`${run.workflow}#${run.number}`} className="flex items-start gap-3 px-4 py-3 hover:bg-white/[0.02]">
                    <RunStateIcon status={run.status} conclusion={run.conclusion} className="mt-0.5 h-4 w-4" />
                    <div className="min-w-0 flex-1">
                      {href ? <Link href={href} className="block truncate text-[14px] font-medium text-zinc-100 hover:text-sky-200">{run.title || run.workflow}</Link> : <span className="block truncate text-[14px] font-medium text-zinc-100">{run.title || run.workflow}</span>}
                      <p className="mt-0.5 flex flex-wrap gap-x-2 text-[12px] text-zinc-500">
                        <span className="text-zinc-300">{workflows.find((row) => row.id === run.workflow)?.name ?? run.workflow}</span>
                        <span>#{run.number}</span>
                        <span>{EVENT_TEXT[run.event] ?? run.event}{run.actor ? ` by ${run.actor}` : ""}</span>
                        {run.headSha && <span className="font-mono">{shortSha(run.headSha)}</span>}
                      </p>
                    </div>
                    {run.branch && <Link href={codeTreePath(owner, repo, run.branch)} className="hidden max-w-[12rem] truncate rounded-md bg-sky-400/10 px-1.5 py-0.5 font-mono text-[12px] text-sky-200 sm:block">{run.branch}</Link>}
                    <div className="w-28 shrink-0 text-right text-[12px] text-zinc-500">
                      <p>{run.startedAt ? relativeTime(run.startedAt) : runStateText(run.status, run.conclusion)}</p>
                      {seconds !== null && <p className="tabular-nums">{formatDuration(seconds)}</p>}
                    </div>
                  </li>
                );
              })}
              {runs.length === 0 && <li className="px-4 py-10 text-center text-[13px] text-zinc-400"><PlayCircle aria-hidden className="mx-auto mb-2 h-6 w-6 text-zinc-600" />No runs{workflow || branch || status ? " match these filters" : " yet"}.</li>}
            </ul>
          </div>
          <div className="flex items-center justify-between text-[12px] text-zinc-400">
            {page > 1 ? <Link href={codeActionsPath(owner, repo, { ...filters, page: page - 1 })} className="hover:text-white">← Newer</Link> : <span />}
            {source === "runs" && runs.length === RUNS_PER_PAGE && <Link href={codeActionsPath(owner, repo, { ...filters, page: page + 1 })} className="hover:text-white">Older →</Link>}
          </div>
          {source === "tasks" && <p className="flex items-center gap-1.5 text-[12px] text-amber-200/80">This server is older and lists runs without their logs; each run opens on the server<ExternalLink aria-hidden className="h-3 w-3" />. Gitea 1.25 or a Forgejo with the runs API shows logs here.</p>}
        </section>
      </div>
    </div>
  );
}
