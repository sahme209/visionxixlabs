import Link from "next/link";
import { CockpitPageHeader } from "@/components/cockpit/CockpitPageHeader";
import { CodeUnavailable } from "@/components/cockpit/code/CodeChrome";
import { IssueBoard } from "@/components/cockpit/code/CodeBoard";
import { codeBoardPath, codeIssuePath, codePullPath } from "@/lib/integrations/forgejo/codePaths";
import { BOARD_DONE_LIMIT, BOARD_OPEN_LIMIT } from "@/lib/integrations/forgejo/forgejoIssues";
import { loadWorkspaceBoard, WORKSPACE_REPO_LIMIT } from "@/lib/integrations/forgejo/forgejoWorkspace";
import { codePageContext } from "../codeAccess";

export const dynamic = "force-dynamic";

/**
 * One board across the workspace's V19 Code repositories. Each card still
 * lives in its own repository: moving it sets that issue's status label,
 * the same as on the repository's own board.
 */
export default async function CodeWorkspaceBoardPage({ searchParams }: { searchParams: Promise<{ repo?: string | string[] }> }) {
  const raw = (await searchParams).repo;
  const only = (Array.isArray(raw) ? raw : raw ? [raw] : []).map((value) => value.trim()).filter((value) => /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value)).slice(0, WORKSPACE_REPO_LIMIT);
  const { organizationId, canManage } = await codePageContext("/control/code/board");
  const header = (
    <CockpitPageHeader
      title="Board across repositories"
      description="Every registered repository's issues on one board. Drag a card or use its menu to move it; the move is made in that issue's own repository."
    />
  );
  const board = await loadWorkspaceBoard(organizationId, only).catch(() => null);
  if (!board) return <div className="space-y-6">{header}<CodeUnavailable heading="h2" title="Connect your V19 Code server" message="Connect a Forgejo or Gitea server to see its issues here." action={canManage ? { href: "/control/integrations/forgejo", label: "Connect a server" } : undefined} /></div>;
  const chip = (active: boolean) => `rounded-full border px-2.5 py-0.5 text-[12px] ${active ? "border-sky-400/50 text-sky-100" : "border-white/10 text-zinc-300 hover:bg-white/5"}`;
  return (
    <div className="space-y-4">
      {header}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12px] text-zinc-400">Repositories</span>
        <Link href="/control/code/board" aria-current={only.length === 0 ? "page" : undefined} className={chip(only.length === 0)}>All</Link>
        {board.repositories.map((full) => <Link key={full} href={`/control/code/board?${new URLSearchParams({ repo: full }).toString()}`} aria-current={only.length === 1 && only[0].toLowerCase() === full.toLowerCase() ? "page" : undefined} className={chip(only.length === 1 && only[0].toLowerCase() === full.toLowerCase())}>{full}</Link>)}
      </div>
      <IssueBoard
        key={only.join(",") || "all"}
        repository={board.repositories[0] ?? ""}
        showRepository
        cards={board.cards.map((card) => {
          const [owner, name] = card.repository.split("/");
          return {
            repository: card.repository,
            number: card.issue.number,
            title: card.issue.title,
            href: codeIssuePath(owner, name, card.issue.number),
            column: card.column,
            automatic: card.automatic,
            labels: card.issue.labels,
            assignees: card.issue.assignees,
            milestone: card.issue.milestone?.title ?? null,
            pulls: card.pulls.map((pull) => ({ ...pull, href: codePullPath(owner, name, pull.number) })),
          };
        })}
      />
      <p className="text-[12px] text-zinc-500">
        Per repository, shows up to {BOARD_OPEN_LIMIT} open issues and the {BOARD_DONE_LIMIT} most recently closed. Milestones belong to one repository, so filter by milestone on a repository&apos;s own board{board.repositories.length === 1 ? <> (<Link href={codeBoardPath(...(board.repositories[0].split("/") as [string, string]))} className="underline underline-offset-2">open it</Link>)</> : null}.
        {board.unreachable.length > 0 && <span className="text-amber-200/80"> The server didn&apos;t answer for {board.unreachable.join(", ")}.</span>}
        {board.partial && <span> Only the first {WORKSPACE_REPO_LIMIT} repositories are shown.</span>}
      </p>
    </div>
  );
}
