import Link from "next/link";
import { notFound } from "next/navigation";
import { CircleCheck, CircleDot, CircleX, GitMerge, GitPullRequest, GitPullRequestClosed, MessageSquare, Search } from "lucide-react";
import { CodeRepoHeader, CodeUnavailable, FORGEJO_ERROR_TEXT, Pill } from "@/components/cockpit/code/CodeChrome";
import { relativeTime } from "@/components/cockpit/code/codeFormat";
import { codeComparePath, codePullPath, codePullsPath } from "@/lib/integrations/forgejo/codePaths";
import { openCodeRepository, toStackPull } from "@/lib/integrations/forgejo/forgejoCode";
import { buildStacks, stackOf } from "@/lib/integrations/forgejo/pullStacks";
import { queuePlace } from "@/lib/integrations/forgejo/mergeQueue";
import { readQueue } from "@/lib/integrations/forgejo/mergeQueueServer";
import { forgejoErrorCode } from "@/lib/integrations/forgejo/forgejoApi";
import { PULLS_PER_PAGE, type CodeStatus } from "@/lib/integrations/forgejo/forgejoCodeClient";
import { MERGE_CHECK_CONTEXT } from "@/lib/integrations/forgejo/mergeCheck";
import { combinedChecks, orderActionFirst, pullRequestStage } from "@/lib/ui/actionFirst";
import { codePageContext, SEGMENT } from "../../../codeAccess";

export const dynamic = "force-dynamic";

function sizeLabel(additions: number | null, deletions: number | null): { label: string; tone: "zinc" | "amber" | "rose" } | null {
  if (additions === null || deletions === null) return null;
  const total = additions + deletions;
  if (total > 1000) return { label: "XL", tone: "rose" };
  if (total > 400) return { label: "L", tone: "amber" };
  if (total > 100) return { label: "M", tone: "zinc" };
  return { label: "S", tone: "zinc" };
}

function MergeCheckPill({ statuses }: { statuses: CodeStatus[] | null }) {
  if (!statuses) return null;
  const check = statuses.find((status) => status.context === MERGE_CHECK_CONTEXT);
  const others = statuses.filter((status) => status.context !== MERGE_CHECK_CONTEXT);
  const failed = others.some((status) => status.state === "failure" || status.state === "error");
  const pending = others.some((status) => status.state !== "success");
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {check ? <Pill tone={check.state === "success" ? "emerald" : check.state === "failure" || check.state === "error" ? "rose" : "amber"}>{check.state === "success" ? "Can merge" : check.state === "failure" || check.state === "error" ? "Blocked" : "Waiting"}</Pill> : <Pill>Not checked yet</Pill>}
      {others.length > 0 && (failed ? <CircleX aria-label="Some checks failed" className="h-3.5 w-3.5 text-rose-300" /> : pending ? <CircleDot aria-label="Checks running" className="h-3.5 w-3.5 text-amber-200" /> : <CircleCheck aria-label="All checks passed" className="h-3.5 w-3.5 text-emerald-300" />)}
    </span>
  );
}

/** Pull request list with V19's merge check state on each. */
export default async function CodePullsPage({ params, searchParams }: { params: Promise<{ owner: string; repo: string }>; searchParams: Promise<{ state?: string; page?: string; q?: string }> }) {
  const { owner, repo } = await params;
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo)) notFound();
  const query = await searchParams;
  const state = query.state === "closed" ? "closed" : query.state === "all" ? "all" : "open";
  const page = Math.max(1, Math.min(200, Number.parseInt(query.page ?? "1", 10) || 1));
  const q = (query.q ?? "").trim().slice(0, 100).toLowerCase();
  const { organizationId, email } = await codePageContext(`/control/code/${owner}/${repo}/pulls`);
  const opened = await openCodeRepository(organizationId, owner, repo).catch(() => null);
  if (!opened || !opened.ok) return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[opened?.error ?? "forgejo_api_failed"]} action={{ href: "/control/code", label: "Back to Code" }} />;
  const { client } = opened;
  try {
    const [meta, pulls, openPulls] = await Promise.all([client.getRepository(), client.listPulls(state, page), state === "open" ? client.listOpenPulls().catch(() => []) : Promise.resolve([])]);
    // Stacks need every open pull request, not just this page; best-effort, no badge when unreadable.
    const stacks = buildStacks(openPulls.map(toStackPull), `${owner}/${repo}`);
    const queue = state === "open" ? await readQueue(organizationId, opened.registered.id) : null;
    // The merge queue's short-lived helper pull requests (closed at once) are V19's own plumbing, not people's work.
    const people = pulls.filter((pull) => !pull.headRef.startsWith("v19-queue/"));
    const shown = q ? people.filter((pull) => pull.title.toLowerCase().includes(q) || pull.authorLogin.toLowerCase().includes(q) || pull.headRef.toLowerCase().includes(q) || `#${pull.number}` === q) : people;
    const unordered = await Promise.all(shown.map(async (pull) => ({ pull, statuses: pull.state === "open" ? await client.readStatuses(pull.headSha).catch(() => null) : null })));
    // Action first within this page: the viewer's own pull requests with failing checks, then other open ones, finished last.
    // Review requests are not read here, so "review requested from me" cannot raise a pull request on this list.
    const viewerEmail = email?.trim().toLowerCase() ?? "";
    const rows = orderActionFirst(unordered, ({ pull, statuses }) => pullRequestStage({
      state: pull.state, draft: pull.draft, authorLogin: pull.authorLogin,
      mine: Boolean(viewerEmail) && pull.authorEmail.trim().toLowerCase() === viewerEmail,
      checks: combinedChecks(statuses),
    }));
    const base = codePullsPath(owner, repo);
    const stateHref = (value: "open" | "closed") => `${base}${value === "open" ? "" : "?state=closed"}`;
    const pageHref = (value: number) => `${base}?${new URLSearchParams({ ...(state !== "open" ? { state } : {}), ...(q ? { q } : {}), page: String(value) }).toString()}`;
    return (
      <div className="space-y-4">
        <CodeRepoHeader owner={owner} name={repo} repo={meta} active="pulls" />
        <div className="overflow-hidden rounded-xl border border-white/10">
          <div className="flex flex-wrap items-center gap-3 border-b border-white/10 bg-white/[0.03] px-4 py-2.5">
            <Link href={stateHref("open")} aria-current={state === "open" ? "page" : undefined} className={`inline-flex items-center gap-1.5 text-[13px] ${state === "open" ? "font-medium text-zinc-100" : "text-zinc-400 hover:text-white"}`}><GitPullRequest aria-hidden className="h-4 w-4" />{meta ? `${meta.openPullRequests} ` : ""}Open</Link>
            <Link href={stateHref("closed")} aria-current={state === "closed" ? "page" : undefined} className={`inline-flex items-center gap-1.5 text-[13px] ${state === "closed" ? "font-medium text-zinc-100" : "text-zinc-400 hover:text-white"}`}><GitPullRequestClosed aria-hidden className="h-4 w-4" />Closed</Link>
            <form className="ml-auto flex items-center gap-2" action={base}>
              {state !== "open" && <input type="hidden" name="state" value={state} />}
              <label className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-black/30 px-2 py-1"><Search aria-hidden className="h-3.5 w-3.5 text-zinc-500" /><span className="sr-only">Filter pull requests</span><input name="q" defaultValue={query.q ?? ""} placeholder="Filter by title, author, branch" className="w-56 bg-transparent text-xs text-zinc-100 outline-none placeholder:text-zinc-600" /></label>
            </form>
            <Link href={codeComparePath(owner, repo)} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm gap-1.5"><GitPullRequest aria-hidden className="h-3.5 w-3.5" />New pull request</Link>
          </div>
          <ul className="divide-y divide-white/[0.06]">
            {rows.map(({ pull, statuses }) => {
              const size = sizeLabel(pull.additions, pull.deletions);
              const Icon = pull.state === "merged" ? GitMerge : pull.state === "closed" ? GitPullRequestClosed : GitPullRequest;
              const iconTone = pull.state === "merged" ? "text-violet-300" : pull.state === "closed" ? "text-rose-300" : pull.draft ? "text-zinc-500" : "text-emerald-300";
              return (
                <li key={pull.number} className="flex gap-3 px-4 py-3 hover:bg-white/[0.02]">
                  <Icon aria-label={pull.state} className={`mt-0.5 h-4 w-4 shrink-0 ${iconTone}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link href={codePullPath(owner, repo, pull.number)} className="text-[14px] font-medium text-zinc-100 hover:text-sky-200">{pull.title}</Link>
                      {pull.draft && <Pill>Draft</Pill>}
                      {(() => {
                        const stack = pull.state === "open" ? stackOf(stacks, pull.number) : null;
                        const at = stack ? stack.entries.findIndex((entry) => entry.number === pull.number) : -1;
                        const entry = stack?.entries[at];
                        if (!stack || !entry) return null;
                        return <span title={entry.parent === null ? `Bottom of a stack of ${stack.entries.length}; lands on ${stack.landsOn}` : `Builds on #${entry.parent}; merge that first`}><Pill tone="sky">Stack {at + 1}/{stack.entries.length}</Pill></span>;
                      })()}
                      {pull.labels.slice(0, 4).map((label) => <span key={label.name} className="rounded-full border px-2 py-px text-[12px]" style={label.color && /^[0-9a-f]{6}$/i.test(label.color.replace("#", "")) ? { borderColor: `#${label.color.replace("#", "")}66`, color: `#${label.color.replace("#", "")}` } : undefined}>{label.name}</span>)}
                      {(() => {
                        const place = queue ? queuePlace(queue.active, pull.number) : null;
                        if (place) return <span title={place.line}><Pill tone="sky">Queued {place.position}/{place.total}</Pill></span>;
                        const waiting = queue?.waiting.find((entry) => entry.number === pull.number);
                        return waiting ? <span title={`Set to merge when ready by ${waiting.queuedByName}`}><Pill tone="emerald">Merges when ready</Pill></span> : null;
                      })()}
                      <MergeCheckPill statuses={statuses} />
                    </div>
                    <p className="mt-1 text-[12px] text-zinc-500">
                      #{pull.number} {pull.state === "merged" ? `merged ${relativeTime(pull.mergedAt)}` : `opened ${relativeTime(pull.createdAt)}`} by {pull.authorLogin} · <span className="font-mono">{pull.headRef}</span> → <span className="font-mono">{pull.baseRef}</span>
                    </p>
                  </div>
                  <div className="flex shrink-0 items-start gap-3 text-[12px] text-zinc-500">
                    {size && <span title={`+${pull.additions} −${pull.deletions}`}><Pill tone={size.tone}>{size.label}</Pill></span>}
                    {pull.comments > 0 && <span className="inline-flex items-center gap-1"><MessageSquare aria-hidden className="h-3.5 w-3.5" />{pull.comments}</span>}
                  </div>
                </li>
              );
            })}
            {shown.length === 0 && <li className="px-4 py-8 text-center text-[13px] text-zinc-500">{q ? "No pull requests match that filter on this page." : state === "open" ? "No open pull requests. Nice and calm." : "No closed pull requests yet."}</li>}
          </ul>
        </div>
        {(page > 1 || pulls.length === PULLS_PER_PAGE) && (
          <nav aria-label="Pages" className="flex justify-center gap-2 text-xs">
            {page > 1 && <Link href={pageHref(page - 1)} className="cockpit-btn cockpit-btn-sm">Newer</Link>}
            {pulls.length === PULLS_PER_PAGE && <Link href={pageHref(page + 1)} className="cockpit-btn cockpit-btn-sm">Older</Link>}
          </nav>
        )}
      </div>
    );
  } catch (error) {
    return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[forgejoErrorCode(error)]} action={{ href: "/control/code", label: "Back to Code" }} />;
  }
}
