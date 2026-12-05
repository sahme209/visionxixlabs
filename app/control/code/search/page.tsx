import Link from "next/link";
import { Search } from "lucide-react";
import { CockpitPageHeader } from "@/components/cockpit/CockpitPageHeader";
import { CodeUnavailable } from "@/components/cockpit/code/CodeChrome";
import { CodeResults, IssueResults } from "@/components/cockpit/code/CodeSearchView";
import { MAX_RESULT_FILES, SEARCH_ERROR_TEXT } from "@/lib/integrations/forgejo/codeSearch";
import { codeSearchPath, type CodeSearchKind } from "@/lib/integrations/forgejo/codePaths";
import { searchWorkspaceCode, searchWorkspaceIssues } from "@/lib/integrations/forgejo/forgejoSearch";
import { codePageContext } from "../codeAccess";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const KINDS: Array<{ id: CodeSearchKind; label: string }> = [
  { id: "code", label: "Code" },
  { id: "pulls", label: "Pull requests" },
  { id: "issues", label: "Issues" },
];
const STATES = ["open", "closed", "all"] as const;

/** Search every V19 Code repository in the workspace: code, pull requests and issues. */
export default async function CodeSearchPage({ searchParams }: { searchParams: Promise<{ q?: string; type?: string; state?: string; repo?: string }> }) {
  const query = await searchParams;
  // The repository header's box sends ?repo=owner/name; fold it into the query.
  const scoped = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(query.repo ?? "") && !/(?:^|\s)repo:/i.test(query.q ?? "") ? `repo:${query.repo} ` : "";
  const q = `${scoped}${query.q ?? ""}`.slice(0, 300);
  const kind: CodeSearchKind = KINDS.some((row) => row.id === query.type) ? query.type as CodeSearchKind : "code";
  const state = STATES.find((row) => row === query.state) ?? "open";
  const { organizationId, canManage } = await codePageContext(codeSearchPath(q, kind));
  const header = (
    <CockpitPageHeader
      title="Search V19 Code"
      description="Search the code on every repository's default branch, and pull requests and issues, across your V19 Code server."
      howItWorks={
        <ul className="list-disc space-y-1 pl-4">
          <li><code>retry backoff</code> finds lines with both words; <code>&quot;charge failed&quot;</code> an exact phrase; <code>/retr(y|ies)\s+\d/</code> a regular expression.</li>
          <li>Narrow with <code>repo:api</code> or <code>repo:acme/api</code>, <code>path:src/payments</code>, <code>lang:ts</code> or <code>ext:yml</code>; <code>case:yes</code> matches case.</li>
          <li>V19 reads each repository&apos;s latest commit once and keeps it, so the first search after a push takes a moment longer.</li>
        </ul>
      }
    />
  );

  const form = (
    <form action="/control/code/search" className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="type" value={kind} />
      {kind !== "code" && <input type="hidden" name="state" value={state} />}
      <label className="flex min-w-[16rem] flex-1 items-center gap-2 rounded-lg border border-white/12 bg-black/30 px-3 py-1.5 focus-within:border-sky-400/50">
        <Search aria-hidden className="h-4 w-4 text-zinc-500" />
        <span className="sr-only">Search</span>
        <input name="q" defaultValue={q} autoFocus={!q} placeholder={kind === "code" ? "Search code, e.g. retry lang:ts repo:api" : `Search ${kind === "pulls" ? "pull requests" : "issues"}, e.g. currency repo:api`} className="w-full bg-transparent text-[14px] text-zinc-100 outline-none placeholder:text-zinc-600" />
      </label>
      <button type="submit" className="rounded-lg bg-white/10 px-3 py-1.5 text-[13px] text-zinc-100 hover:bg-white/15">Search</button>
    </form>
  );

  const tabs = (
    <nav aria-label="What to search" className="flex flex-wrap items-center gap-1 border-b border-white/10">
      {KINDS.map((row) => (
        <Link key={row.id} href={codeSearchPath(q, row.id)} aria-current={kind === row.id ? "page" : undefined} className={`-mb-px border-b-2 px-3 py-2 text-[13px] ${kind === row.id ? "border-orange-400 text-zinc-100" : "border-transparent text-zinc-400 hover:text-white"}`}>{row.label}</Link>
      ))}
      {kind !== "code" && (
        <span className="ml-auto flex gap-1 pb-1">
          {STATES.map((row) => <Link key={row} href={codeSearchPath(q, kind, row)} aria-current={state === row ? "page" : undefined} className={`rounded-full border px-2.5 py-0.5 text-[12px] capitalize ${state === row ? "border-sky-400/50 text-sky-100" : "border-white/10 text-zinc-400 hover:text-white"}`}>{row}</Link>)}
        </span>
      )}
    </nav>
  );

  let body: React.ReactNode = null;
  const onlyQualifiers = kind === "code" && q.trim() !== "" && q.trim().split(/\s+/).every((token) => /^repo:\S+$/i.test(token));
  if (!q.trim() || onlyQualifiers) {
    body = <p className="rounded-xl border border-white/10 px-4 py-10 text-center text-[13px] text-zinc-400">Type what you&apos;re looking for. Press <kbd className="rounded border border-white/15 px-1">/</kbd> on any Code page to come back here.</p>;
  } else if (kind === "code") {
    const found = await searchWorkspaceCode(organizationId, q).catch(() => null);
    if (!found || (!found.ok && found.error === "forgejo_not_connected")) {
      body = <CodeUnavailable title="Connect your V19 Code server" message="Connect a Forgejo or Gitea server to search its code." action={canManage ? { href: "/control/integrations/forgejo", label: "Connect a server" } : undefined} />;
    } else if (!found.ok) {
      body = <p role="alert" className="rounded-xl border border-amber-400/25 px-4 py-3 text-[13px] text-amber-100">{SEARCH_ERROR_TEXT[found.error] ?? "That search didn't work."}</p>;
    } else {
      const data = found.data;
      body = (
        <div className="space-y-3">
          <p className="text-[12px] text-zinc-500">
            {data.totalFiles === 0 ? "No files match" : `${data.totalFiles.toLocaleString("en-US")} file${data.totalFiles === 1 ? "" : "s"} match`} · searched {data.filesSearched.toLocaleString("en-US")} file{data.filesSearched === 1 ? "" : "s"} in {data.repositories} repositor{data.repositories === 1 ? "y" : "ies"} · {(data.ms / 1000).toFixed(1)}s
            {data.truncated && <> · showing the best {MAX_RESULT_FILES}; narrow with <code>repo:</code>, <code>path:</code> or <code>lang:</code></>}
          </p>
          {data.results.length > 0 && <CodeResults results={data.results} />}
          {(data.unreachable.length > 0 || data.tooLarge.length > 0 || data.partial.length > 0) && (
            <p className="text-[11px] text-amber-200/80">
              {data.unreachable.length > 0 && <>The server didn&apos;t answer for {data.unreachable.join(", ")}. </>}
              {data.tooLarge.length > 0 && <>{data.tooLarge.join(", ")} {data.tooLarge.length === 1 ? "is" : "are"} too large to search here (over 25 MB compressed). </>}
              {data.partial.length > 0 && <>Only the first 20,000 files of {data.partial.join(", ")} were searched.</>}
            </p>
          )}
        </div>
      );
    }
  } else {
    const found = await searchWorkspaceIssues(organizationId, q, kind === "pulls" ? "pull" : "issue", state).catch(() => null);
    if (!found || (!found.ok && found.error === "forgejo_not_connected")) {
      body = <CodeUnavailable title="Connect your V19 Code server" message="Connect a Forgejo or Gitea server to search its pull requests and issues." action={canManage ? { href: "/control/integrations/forgejo", label: "Connect a server" } : undefined} />;
    } else if (!found.ok) {
      body = <p role="alert" className="rounded-xl border border-amber-400/25 px-4 py-3 text-[13px] text-amber-100">The server didn&apos;t answer the search. Try again in a moment.</p>;
    } else if (found.data.hits.length === 0) {
      body = <p className="rounded-xl border border-white/10 px-4 py-10 text-center text-[13px] text-zinc-400">No {state === "all" ? "" : `${state} `}{kind === "pulls" ? "pull requests" : "issues"} match.</p>;
    } else {
      body = (
        <div className="space-y-2">
          <p className="text-[12px] text-zinc-500">{found.data.hits.length}{found.data.hits.length >= 50 ? "+" : ""} {kind === "pulls" ? "pull request" : "issue"}{found.data.hits.length === 1 ? "" : "s"} across {found.data.repositories} repositor{found.data.repositories === 1 ? "y" : "ies"}, most recently updated first</p>
          <IssueResults hits={found.data.hits} now={new Date()} />
        </div>
      );
    }
  }

  return (
    <div className="space-y-5">
      {header}
      {form}
      {tabs}
      {body}
    </div>
  );
}
