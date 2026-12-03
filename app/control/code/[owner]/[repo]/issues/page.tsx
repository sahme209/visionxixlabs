import Link from "next/link";
import { notFound } from "next/navigation";
import { CircleCheck, CircleDot, MessageSquare, Search, Tag } from "lucide-react";
import { CodeRepoHeader, CodeUnavailable, FORGEJO_ERROR_TEXT } from "@/components/cockpit/code/CodeChrome";
import { labelStyle, openedInV19By, relativeTime } from "@/components/cockpit/code/codeFormat";
import { codeIssuePath, codeIssuesPath, codeNewIssuePath } from "@/lib/integrations/forgejo/codePaths";
import { openCodeRepository } from "@/lib/integrations/forgejo/forgejoCode";
import { forgejoErrorCode } from "@/lib/integrations/forgejo/forgejoApi";
import { ISSUES_PER_PAGE, type CodeLabel } from "@/lib/integrations/forgejo/forgejoCodeClient";
import { codePageContext, SEGMENT } from "../../../codeAccess";

export const dynamic = "force-dynamic";

/** Issues on one V19 Code repository: open or closed, searchable, filterable by label. */
export default async function CodeIssuesPage({ params, searchParams }: { params: Promise<{ owner: string; repo: string }>; searchParams: Promise<{ state?: string; page?: string; q?: string; label?: string }> }) {
  const { owner, repo } = await params;
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo)) notFound();
  const query = await searchParams;
  const state = query.state === "closed" ? "closed" : "open";
  const page = Math.max(1, Math.min(200, Number.parseInt(query.page ?? "1", 10) || 1));
  const q = (query.q ?? "").trim().slice(0, 100);
  const label = (query.label ?? "").trim().slice(0, 255);
  const { organizationId } = await codePageContext(codeIssuesPath(owner, repo));
  const opened = await openCodeRepository(organizationId, owner, repo).catch(() => null);
  if (!opened || !opened.ok) return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[opened?.error ?? "forgejo_api_failed"]} action={{ href: "/control/code", label: "Back to Code" }} />;
  const { client } = opened;
  try {
    const [meta, issues, labels] = await Promise.all([
      client.getRepository(),
      client.listIssues(state, page, { q, labels: label ? [label] : [] }),
      client.listLabels().catch(() => [] as CodeLabel[]),
    ]);
    const base = codeIssuesPath(owner, repo);
    const href = (changes: Record<string, string | null>) => {
      const next: Record<string, string> = { ...(state !== "open" ? { state } : {}), ...(q ? { q } : {}), ...(label ? { label } : {}) };
      for (const [key, value] of Object.entries(changes)) { if (value === null) delete next[key]; else next[key] = value; }
      const text = new URLSearchParams(next).toString();
      return `${base}${text ? `?${text}` : ""}`;
    };
    return (
      <div className="space-y-5">
        <CodeRepoHeader owner={owner} name={repo} repo={meta} active="issues" />
        <div className="overflow-hidden rounded-xl border border-white/10">
          <div className="flex flex-wrap items-center gap-3 border-b border-white/10 bg-white/[0.03] px-4 py-2.5">
            <Link href={href({ state: null, page: null })} aria-current={state === "open" ? "page" : undefined} className={`inline-flex items-center gap-1.5 text-[13px] ${state === "open" ? "font-medium text-zinc-100" : "text-zinc-400 hover:text-white"}`}><CircleDot aria-hidden className="h-4 w-4" />{meta ? `${meta.openIssues} ` : ""}Open</Link>
            <Link href={href({ state: "closed", page: null })} aria-current={state === "closed" ? "page" : undefined} className={`inline-flex items-center gap-1.5 text-[13px] ${state === "closed" ? "font-medium text-zinc-100" : "text-zinc-400 hover:text-white"}`}><CircleCheck aria-hidden className="h-4 w-4" />Closed</Link>
            {labels.length > 0 && (
              <details className="relative">
                <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-lg border border-white/10 px-2 py-1 text-xs text-zinc-300 hover:bg-white/5 [&::-webkit-details-marker]:hidden"><Tag aria-hidden className="h-3.5 w-3.5" />{label || "Label"}</summary>
                <ul className="absolute z-10 mt-1 max-h-72 w-56 overflow-y-auto rounded-lg border border-white/10 bg-[#141414] p-1 shadow-xl">
                  {label && <li><Link href={href({ label: null, page: null })} className="block rounded-md px-2 py-1 text-xs text-zinc-400 hover:bg-white/5">Any label</Link></li>}
                  {labels.map((entry) => (
                    <li key={entry.id}><Link href={href({ label: entry.name, page: null })} aria-current={entry.name === label ? "true" : undefined} className="flex items-center gap-2 rounded-md px-2 py-1 text-xs text-zinc-200 hover:bg-white/5"><span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: labelStyle(entry.color)?.color ?? "#71717a" }} />{entry.name}</Link></li>
                  ))}
                </ul>
              </details>
            )}
            <form className="ml-auto flex items-center gap-2" action={base}>
              {state !== "open" && <input type="hidden" name="state" value={state} />}
              {label && <input type="hidden" name="label" value={label} />}
              <label className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-black/30 px-2 py-1"><Search aria-hidden className="h-3.5 w-3.5 text-zinc-500" /><span className="sr-only">Search issues</span><input name="q" defaultValue={q} placeholder="Search issues" className="w-56 bg-transparent text-xs text-zinc-100 outline-none placeholder:text-zinc-600" /></label>
            </form>
            <Link href={codeNewIssuePath(owner, repo)} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-400"><CircleDot aria-hidden className="h-3.5 w-3.5" />New issue</Link>
          </div>
          <ul className="divide-y divide-white/[0.06]">
            {issues.map((issue) => (
              <li key={issue.number} className="flex gap-3 px-4 py-3 hover:bg-white/[0.02]">
                {issue.state === "open" ? <CircleDot aria-label="Open" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" /> : <CircleCheck aria-label="Closed" className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" />}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={codeIssuePath(owner, repo, issue.number)} className="text-[14px] font-medium text-zinc-100 hover:text-sky-200">{issue.title}</Link>
                    {issue.labels.slice(0, 5).map((entry) => <Link key={entry.name} href={href({ label: entry.name, page: null })} className="rounded-full border px-2 py-px text-[11px]" style={labelStyle(entry.color)}>{entry.name}</Link>)}
                  </div>
                  <p className="mt-1 text-[12px] text-zinc-500">#{issue.number} {issue.state === "closed" ? `closed ${relativeTime(issue.closedAt)}` : `opened ${relativeTime(issue.createdAt)}`} by {openedInV19By(issue.body)?.name ?? issue.authorLogin}</p>
                </div>
                {issue.comments > 0 && <span className="inline-flex shrink-0 items-start gap-1 text-[12px] text-zinc-500"><MessageSquare aria-hidden className="mt-0.5 h-3.5 w-3.5" />{issue.comments}</span>}
              </li>
            ))}
            {issues.length === 0 && <li className="px-4 py-10 text-center text-[13px] text-zinc-500">{q || label ? "No issues match." : state === "open" ? "No open issues." : "No closed issues yet."}</li>}
          </ul>
        </div>
        {(page > 1 || issues.length === ISSUES_PER_PAGE) && (
          <nav aria-label="Pages" className="flex justify-center gap-2 text-xs">
            {page > 1 && <Link href={href({ page: String(page - 1) })} className="rounded-lg border border-white/12 px-3 py-1 text-zinc-200 hover:bg-white/5">Newer</Link>}
            {issues.length === ISSUES_PER_PAGE && <Link href={href({ page: String(page + 1) })} className="rounded-lg border border-white/12 px-3 py-1 text-zinc-200 hover:bg-white/5">Older</Link>}
          </nav>
        )}
      </div>
    );
  } catch (error) {
    return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[forgejoErrorCode(error)]} action={{ href: "/control/code", label: "Back to Code" }} />;
  }
}
