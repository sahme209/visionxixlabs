import Link from "next/link";
import type { ReactNode } from "react";
import { Archive, BarChart3, BookMarked, CircleDot, Copy, ExternalLink, GitPullRequest, Code2, KanbanSquare, Lock, PlayCircle, RefreshCw, Search } from "lucide-react";
import { CodeShortcut } from "./CodeFinder";
import { codeActionsPath, codeBoardPath, codeInsightsPath, codeIssuesPath, codePullsPath, codeRepoPath, codeSearchPath } from "@/lib/integrations/forgejo/codePaths";
import type { CodeRepository } from "@/lib/integrations/forgejo/forgejoCodeClient";
import { CopyText } from "./CodeClientBits";

/** Shared chrome for V19 Code pages: breadcrumb, repository header and tabs. */

export function Pill({ children, tone = "zinc" }: { children: ReactNode; tone?: "zinc" | "emerald" | "amber" | "rose" | "sky" | "violet" }) {
  const tones: Record<string, string> = {
    zinc: "border-white/12 text-zinc-300",
    emerald: "border-emerald-400/30 bg-emerald-400/10 text-emerald-200",
    amber: "border-white/10 bg-white/4 text-amber-100",
    rose: "border-rose-400/30 bg-rose-400/10 text-rose-200",
    sky: "border-sky-400/30 bg-sky-400/10 text-sky-200",
    violet: "border-violet-400/30 bg-violet-400/10 text-violet-200",
  };
  return <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[12px] font-medium leading-4 ${tones[tone]}`}>{children}</span>;
}

export function CodeUnavailable({ title, message, action, heading = "h1" }: { title: string; message: string; action?: { href: string; label: string }; /** "h2" when the page already has its own header (one h1 per page). */ heading?: "h1" | "h2" }) {
  const Heading = heading;
  return (
    <section className="max-w-2xl rounded-2xl border border-white/10 bg-white/[0.02] p-6">
      <Heading className="text-xl font-medium">{title}</Heading>
      <p className="mt-2 text-[13px] leading-6 text-zinc-400">{message}</p>
      {action && <Link href={action.href} className="cockpit-btn cockpit-btn-primary mt-4">{action.label}</Link>}
    </section>
  );
}

export const FORGEJO_ERROR_TEXT: Record<string, string> = {
  forgejo_not_connected: "Connect your V19 Code server first.",
  repository_not_registered: "This repository isn't registered in V19. Register it from your V19 Code server settings.",
  pull_request_not_found: "This pull request doesn't exist on the server.",
  issue_not_found: "This issue doesn't exist on the server (or it's a pull request).",
  forgejo_not_found: "That isn't on the server (or V19's token can't see it).",
  forgejo_auth_failed: "The server rejected V19's token. Replace it in V19 Code settings.",
  forgejo_write_denied: "V19's token can read but not write. Use a token with repository write access.",
  forgejo_conflict: "The server refused: it may have changed since you looked. Reload and try again.",
  forgejo_api_failed: "The server didn't answer as expected. Try again shortly.",
  run_not_found: "That workflow run isn't on the server, or it's older than the runs V19 reads.",
};

export function CodeBreadcrumb({ owner, name, trail = [] }: { owner: string; name: string; trail?: Array<{ label: string; href?: string }> }) {
  return (
    <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1 text-[13px] text-zinc-400">
      <Link href="/control/code" className="hover:text-white">Code</Link>
      <span aria-hidden>/</span>
      <span>{owner}</span>
      <span aria-hidden>/</span>
      <Link href={codeRepoPath(owner, name)} className="font-semibold text-zinc-100 hover:underline">{name}</Link>
      {trail.map((item, index) => (
        <span key={index} className="inline-flex items-center gap-1">
          <span aria-hidden>/</span>
          {item.href ? <Link href={item.href} className="hover:text-white">{item.label}</Link> : <span className="text-zinc-200">{item.label}</span>}
        </span>
      ))}
    </nav>
  );
}

export function CodeRepoHeader({ owner, name, repo, active, trail }: { owner: string; name: string; repo: CodeRepository | null; active: "code" | "issues" | "pulls" | "actions" | "board" | "insights"; trail?: Array<{ label: string; href?: string }> }) {
  const tab = (id: "code" | "issues" | "pulls" | "actions" | "board" | "insights", href: string, label: string, icon: ReactNode, count?: number) => (
    <Link href={href} aria-current={active === id ? "page" : undefined} className={`inline-flex items-center gap-2 border-b-2 px-3 pb-2.5 pt-1 text-[13px] transition ${active === id ? "border-zinc-100 text-zinc-100" : "border-transparent text-zinc-400 hover:border-white/20 hover:text-white"}`}>
      {icon}{label}{count !== undefined && count > 0 && <span className="rounded-full bg-white/10 px-1.5 text-[12px] text-zinc-200">{count}</span>}
    </Link>
  );
  return (
    <header className="border-b border-white/10">
      <CodeShortcut keyName="/" href={codeSearchPath(`repo:${owner}/${name} `)} />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <BookMarked aria-hidden className="h-4 w-4 text-zinc-500" />
            <CodeBreadcrumb owner={owner} name={name} trail={trail} />
            {repo?.private && <Pill><Lock aria-hidden className="h-3 w-3" />Private</Pill>}
            {repo?.mirror && <Pill tone="sky"><RefreshCw aria-hidden className="h-3 w-3" />Standby copy</Pill>}
            {repo?.archived && <Pill tone="amber"><Archive aria-hidden className="h-3 w-3" />Archived</Pill>}
          </div>
          {repo?.description && <p className="mt-2 max-w-3xl text-[13px] text-zinc-400">{repo.description}</p>}
        </div>
        {repo && (
          <div className="flex flex-wrap items-center gap-2">
            <form action="/control/code/search" role="search" className="flex items-center gap-1.5 rounded-lg border border-white/12 bg-black/30 px-2 py-1 focus-within:border-sky-400/50">
              <input type="hidden" name="repo" value={`${owner}/${name}`} />
              <Search aria-hidden className="h-3.5 w-3.5 text-zinc-500" />
              <label className="sr-only" htmlFor="code-repo-search">Search this repository&apos;s code</label>
              <input id="code-repo-search" name="q" placeholder="Search this repository" className="w-40 bg-transparent text-xs text-zinc-100 outline-none placeholder:text-zinc-500" />
            </form>
            {repo.cloneUrl && <CopyText text={repo.cloneUrl} label="Copy clone URL" icon={<Copy aria-hidden className="h-3.5 w-3.5" />} />}
            <a href={repo.htmlUrl} target="_blank" rel="noreferrer noopener" className="cockpit-btn cockpit-btn-sm gap-1.5">Open on server<ExternalLink aria-hidden className="h-3 w-3" /></a>
          </div>
        )}
      </div>
      <div className="mt-4 flex gap-1">
        {tab("code", codeRepoPath(owner, name), "Code", <Code2 aria-hidden className="h-4 w-4" />)}
        {tab("issues", codeIssuesPath(owner, name), "Issues", <CircleDot aria-hidden className="h-4 w-4" />, repo?.openIssues)}
        {tab("pulls", codePullsPath(owner, name), "Pull requests", <GitPullRequest aria-hidden className="h-4 w-4" />, repo?.openPullRequests)}
        {tab("actions", codeActionsPath(owner, name), "Actions", <PlayCircle aria-hidden className="h-4 w-4" />)}
        {tab("board", codeBoardPath(owner, name), "Board", <KanbanSquare aria-hidden className="h-4 w-4" />)}
        {tab("insights", codeInsightsPath(owner, name), "Insights", <BarChart3 aria-hidden className="h-4 w-4" />)}
      </div>
    </header>
  );
}
