import Link from "next/link";
import { notFound } from "next/navigation";
import { CodeRepoHeader, CodeUnavailable, FORGEJO_ERROR_TEXT } from "@/components/cockpit/code/CodeChrome";
import { IssueBoard } from "@/components/cockpit/code/CodeBoard";
import { codeBoardPath, codeIssuePath, codeNewIssuePath, codePullPath } from "@/lib/integrations/forgejo/codePaths";
import { BOARD_DONE_LIMIT, BOARD_OPEN_LIMIT, loadBoard } from "@/lib/integrations/forgejo/forgejoIssues";
import { codePageContext, SEGMENT } from "../../../codeAccess";

export const dynamic = "force-dynamic";

/**
 * The issue board of one V19 Code repository, optionally for one milestone.
 * Columns are kept as `status/…` labels on the issues, so the board reads
 * the same on the server and in the API.
 */
export default async function CodeBoardPage({ params, searchParams }: { params: Promise<{ owner: string; repo: string }>; searchParams: Promise<{ milestone?: string }> }) {
  const { owner, repo } = await params;
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo)) notFound();
  const milestone = ((await searchParams).milestone ?? "").trim().slice(0, 255) || null;
  const { organizationId } = await codePageContext(codeBoardPath(owner, repo, milestone ?? undefined));
  const loaded = await loadBoard(organizationId, owner, repo, milestone).catch(() => null);
  if (!loaded || !loaded.ok) return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[loaded?.error ?? "forgejo_api_failed"]} action={{ href: "/control/code", label: "Back to Code" }} />;
  const { repo: meta, cards, milestones, more } = loaded.data;
  const repository = `${owner}/${repo}`;
  return (
    <div className="space-y-5">
      <CodeRepoHeader owner={owner} name={repo} repo={meta} active="board" trail={[{ label: "Board" }]} />
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12px] text-zinc-400">Milestone</span>
        <Link href={codeBoardPath(owner, repo)} aria-current={milestone === null ? "page" : undefined} className={`rounded-full border px-2.5 py-0.5 text-[12px] ${milestone === null ? "border-sky-400/50 text-sky-100" : "border-white/10 text-zinc-300 hover:bg-white/5"}`}>All issues</Link>
        {milestones.map((row) => (
          <Link key={row.id} href={codeBoardPath(owner, repo, row.title)} aria-current={milestone === row.title ? "page" : undefined} className={`rounded-full border px-2.5 py-0.5 text-[12px] ${milestone === row.title ? "border-sky-400/50 text-sky-100" : "border-white/10 text-zinc-300 hover:bg-white/5"}`}>
            {row.title}{row.state === "closed" ? " (closed)" : ""}
          </Link>
        ))}
        <Link href={codeNewIssuePath(owner, repo)} className="ml-auto rounded-lg bg-emerald-500 px-3 py-1 text-xs font-medium text-emerald-950 hover:bg-emerald-400">New issue</Link>
      </div>
      <IssueBoard
        key={milestone ?? "all"}
        repository={repository}
        cards={cards.map((card) => ({
          number: card.issue.number,
          title: card.issue.title,
          href: codeIssuePath(owner, repo, card.issue.number),
          column: card.column,
          automatic: card.automatic,
          labels: card.issue.labels,
          assignees: card.issue.assignees,
          milestone: milestone ? null : card.issue.milestone?.title ?? null,
          pulls: card.pulls.map((pull) => ({ ...pull, href: codePullPath(owner, repo, pull.number) })),
        }))}
      />
      <p className="text-[11px] text-zinc-500">
        Drag a card, or use its menu, to move it. Moving sets a <code className="font-mono">status/…</code> label on the issue, and Done closes it, so the board reads the same on the server.
        Issues nobody has placed go to In review on their own while an open pull request mentions them.
        Shows up to {BOARD_OPEN_LIMIT} open issues and the {BOARD_DONE_LIMIT} most recently closed{more ? "; there are more open issues than that, so narrow it to a milestone" : ""}.
      </p>
    </div>
  );
}
