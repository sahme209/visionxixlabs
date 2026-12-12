import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CircleCheck, CircleDot, ExternalLink, Flag, GitPullRequest, Link2, RotateCcw, Tag, Users } from "lucide-react";
import { CodeRepoHeader, CodeUnavailable, FORGEJO_ERROR_TEXT, Pill } from "@/components/cockpit/code/CodeChrome";
import { CodeMarkdown } from "@/components/cockpit/code/CodeMarkdown";
import { commentAuthor } from "@/components/cockpit/code/CodeViews";
import { IssueAssigneesEditor, IssueCommentForm, IssueLabelsEditor, IssueMilestoneEditor } from "@/components/cockpit/code/CodeReviewBits";
import { labelStyle, openedInV19By, relativeTime } from "@/components/cockpit/code/codeFormat";
import { codeIssuePath, codeIssuesPath, codePullPath } from "@/lib/integrations/forgejo/codePaths";
import { loadIssue } from "@/lib/integrations/forgejo/forgejoIssues";
import type { CodeIssueEvent } from "@/lib/integrations/forgejo/forgejoCodeClient";
import { codePageContext, SEGMENT } from "../../../../codeAccess";
import { ReactionBar } from "@/components/cockpit/code/CodeCollabBits";
import { readReactions } from "@/lib/integrations/forgejo/collaborationStore";

export const dynamic = "force-dynamic";

const STATE_NOTE = /^(Closed|Reopened) in V19 by \*\*(.{1,120}?)\*\*\.$/;

/**
 * V19 closes and reopens with its own account and leaves a one-line note
 * naming the person; show that as one event by the person instead of two.
 */
function foldStateNotes(events: CodeIssueEvent[], botLogin: string | null): CodeIssueEvent[] {
  if (!botLogin) return events;
  const isBot = (login: string) => login.toLowerCase() === botLogin;
  // 1. "Closed in V19 by **Name**." replaces the bare close by V19's account just before it.
  const noted: CodeIssueEvent[] = [];
  for (const event of events) {
    const note = event.kind === "comment" && isBot(event.login) ? STATE_NOTE.exec(event.body.trim()) : null;
    if (!note) { noted.push(event); continue; }
    const kind = note[1] === "Closed" ? "closed" : "reopened";
    const index = noted.findLastIndex((previous) => previous.kind === kind && isBot(previous.login));
    if (index >= 0) noted.splice(index, 1);
    noted.push({ kind, id: event.id, login: note[2], at: event.at });
  }
  // 2. "Close with comment" in V19: the state change right after a V19 comment is that person's.
  return noted.map((event, index) => {
    const previous = noted[index - 1];
    if ((event.kind !== "closed" && event.kind !== "reopened") || !isBot(event.login) || previous?.kind !== "comment" || !isBot(previous.login)) return event;
    const via = commentAuthor(previous.login, previous.body, botLogin);
    return via.viaV19 ? { ...event, login: via.author } : event;
  });
}

function Event({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li className="relative flex items-center gap-2 text-[12px] text-zinc-400">
      <span aria-hidden className="absolute -left-[1.55rem] flex h-4 w-4 items-center justify-center rounded-full bg-[#0f0f0f]">{icon}</span>
      {children}
    </li>
  );
}

/** One issue: description, timeline (comments, closes, labels, linked pull requests), comment and close, labels. */
export default async function CodeIssuePage({ params }: { params: Promise<{ owner: string; repo: string; number: string }> }) {
  const { owner, repo, number: rawNumber } = await params;
  const number = Number.parseInt(rawNumber, 10);
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo) || !Number.isInteger(number) || number < 1 || String(number) !== rawNumber) notFound();
  const { organizationId, userId } = await codePageContext(codeIssuePath(owner, repo, number));
  const loaded = await loadIssue(organizationId, owner, repo, number).catch(() => ({ ok: false as const, error: "forgejo_api_failed" as const }));
  if (!loaded.ok) return <CodeUnavailable title={`${owner}/${repo}#${number}`} message={FORGEJO_ERROR_TEXT[loaded.error] ?? FORGEJO_ERROR_TEXT.forgejo_api_failed} action={{ href: codeIssuesPath(owner, repo), label: "Back to issues" }} />;
  const { issue, labels, meta, botLogin, assignable, milestones } = loaded.data;
  const events = foldStateNotes(loaded.data.events, botLogin);
  const repository = `${loaded.data.repository.owner}/${loaded.data.repository.name}`;
  const linkedPulls = [...new Map(events.flatMap((event) => event.kind === "referenced" && event.ref.isPull ? [[event.ref.number, event.ref] as const] : [])).values()];
  const openedInV19 = openedInV19By(issue.body);
  const shownLogin = (login: string) => (botLogin && login.toLowerCase() === botLogin ? "V19" : login);
  const participants = [...new Set([openedInV19?.name ?? shownLogin(issue.authorLogin), ...events.filter((event) => event.kind === "comment").map((event) => event.kind === "comment" ? shownLogin(commentAuthor(event.login, event.body, botLogin).author) : "")])].filter((name) => name && name !== "V19");
  const opener = commentAuthor(issue.authorLogin, issue.body, botLogin);
  const reactions = await readReactions(organizationId, loaded.data.repository.id, [`issue:${issue.number}`, ...events.flatMap((event) => (event.kind === "comment" ? [`comment:${event.id}`] : []))], userId);
  const reactionsFor = (subject: string) => (reactions ? reactions[subject] ?? [] : null);

  return (
    <div className="space-y-4">
      <CodeRepoHeader owner={owner} name={repo} repo={meta} active="issues" trail={[{ label: "Issues", href: codeIssuesPath(owner, repo) }, { label: `#${number}` }]} />
      <div>
        <h1 className="text-2xl font-medium tracking-tight text-zinc-100">{issue.title} <span className="font-normal text-zinc-500">#{issue.number}</span></h1>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-zinc-400">
          {issue.state === "open" ? <Pill tone="emerald"><CircleDot aria-hidden className="h-3 w-3" />Open</Pill> : <Pill tone="violet"><CircleCheck aria-hidden className="h-3 w-3" />Closed</Pill>}
          <span><span className="font-medium text-zinc-200">{openedInV19?.name ?? issue.authorLogin}</span> opened this {relativeTime(issue.createdAt)}{openedInV19 ? " in V19" : ""} · {events.filter((event) => event.kind === "comment").length} comments</span>
          <a href={issue.htmlUrl} target="_blank" rel="noreferrer noopener" className="cockpit-btn cockpit-btn-sm ml-auto gap-1">On server<ExternalLink aria-hidden className="h-3 w-3" /></a>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <div className="min-w-0 space-y-4">
          <article className="overflow-hidden rounded-xl border border-white/10">
            <header className="border-b border-white/10 bg-white/[0.03] px-4 py-2 text-[12px] text-zinc-400"><span className="font-medium text-zinc-200">{openedInV19?.name ?? opener.author}</span> opened this {relativeTime(issue.createdAt)}</header>
            <div className="px-4 py-4">{(openedInV19?.body ?? issue.body).trim() ? <CodeMarkdown source={openedInV19?.body ?? issue.body} /> : <p className="cockpit-empty-line">No description provided.</p>}</div>
            <div className="border-t border-white/5 px-4 py-2"><ReactionBar repository={repository} subject={`issue:${issue.number}`} initial={reactionsFor(`issue:${issue.number}`)} /></div>
          </article>

          <ol className="space-y-3 border-l border-white/10 pl-5">
            {events.map((event) => {
              if (event.kind === "comment") {
                const shown = commentAuthor(event.login, event.body, botLogin);
                return (
                  <li key={event.id} className="relative">
                    <span aria-hidden className="absolute -left-[1.55rem] top-3 h-2.5 w-2.5 rounded-full bg-zinc-600" />
                    <article className="overflow-hidden rounded-xl border border-white/10">
                      <header className="flex items-center gap-2 border-b border-white/10 bg-white/[0.03] px-4 py-2 text-[12px] text-zinc-400"><span className="font-medium text-zinc-200">{shown.author}</span>{shown.viaV19 && <Pill tone="sky">via V19</Pill>}<span>commented {relativeTime(event.at)}</span></header>
                      <div className="px-4 py-3"><CodeMarkdown source={shown.body} /></div>
                      <div className="border-t border-white/5 px-4 py-2"><ReactionBar repository={repository} subject={`comment:${event.id}`} initial={reactionsFor(`comment:${event.id}`)} /></div>
                    </article>
                  </li>
                );
              }
              if (event.kind === "closed") return <Event key={event.id} icon={<CircleCheck className="h-3.5 w-3.5 text-violet-300" />}><span className="font-medium text-zinc-200">{shownLogin(event.login)}</span> closed this {relativeTime(event.at)}</Event>;
              if (event.kind === "reopened") return <Event key={event.id} icon={<RotateCcw className="h-3.5 w-3.5 text-emerald-300" />}><span className="font-medium text-zinc-200">{shownLogin(event.login)}</span> reopened this {relativeTime(event.at)}</Event>;
              if (event.kind === "assigned" || event.kind === "unassigned") return <Event key={event.id} icon={<Users className="h-3.5 w-3.5 text-zinc-400" />}><span className="font-medium text-zinc-200">{shownLogin(event.login)}</span> {event.kind === "assigned" ? "assigned" : "unassigned"} <span className="font-medium text-zinc-200">{event.assignee}</span> {relativeTime(event.at)}</Event>;
              if (event.kind === "milestoned" || event.kind === "demilestoned") return <Event key={event.id} icon={<Flag className="h-3.5 w-3.5 text-zinc-400" />}><span className="font-medium text-zinc-200">{shownLogin(event.login)}</span> {event.kind === "milestoned" ? "added this to" : "removed this from"} <span className="font-medium text-zinc-200">{event.milestone}</span> {relativeTime(event.at)}</Event>;
              if (event.kind === "labeled" || event.kind === "unlabeled") return <Event key={event.id} icon={<Tag className="h-3.5 w-3.5 text-zinc-400" />}><span className="font-medium text-zinc-200">{shownLogin(event.login)}</span> {event.kind === "labeled" ? "added" : "removed"} <span className="rounded-full border px-2 py-px text-[12px]" style={labelStyle(event.label.color)}>{event.label.name}</span> {relativeTime(event.at)}</Event>;
              if (event.kind !== "referenced") return null;
              return (
                <Event key={event.id} icon={event.ref.isPull ? <GitPullRequest className="h-3.5 w-3.5 text-sky-300" /> : <Link2 className="h-3.5 w-3.5 text-zinc-400" />}>
                  <span className="font-medium text-zinc-200">{shownLogin(event.login)}</span> mentioned this in
                  <Link href={event.ref.isPull ? codePullPath(owner, repo, event.ref.number) : codeIssuePath(owner, repo, event.ref.number)} className="text-sky-200 hover:underline">{event.ref.title} #{event.ref.number}</Link>
                  {relativeTime(event.at)}
                </Event>
              );
            })}
          </ol>

          <IssueCommentForm repository={repository} number={issue.number} state={issue.state} />
        </div>

        <aside className="space-y-4">
          <section className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
            <h2 className="flex items-center gap-2 text-[13px] font-medium text-zinc-100"><Users aria-hidden className="h-4 w-4 text-zinc-400" />Assignees</h2>
            <div className="mt-3"><IssueAssigneesEditor repository={repository} number={issue.number} assignable={assignable} current={issue.assignees} /></div>
          </section>
          <section className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
            <h2 className="flex items-center gap-2 text-[13px] font-medium text-zinc-100"><Tag aria-hidden className="h-4 w-4 text-zinc-400" />Labels</h2>
            <div className="mt-3"><IssueLabelsEditor repository={repository} number={issue.number} labels={labels.map((label) => ({ name: label.name, color: label.color, description: label.description }))} current={issue.labels.map((label) => label.name)} /></div>
          </section>
          <section className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
            <h2 className="flex items-center gap-2 text-[13px] font-medium text-zinc-100"><Flag aria-hidden className="h-4 w-4 text-zinc-400" />Milestone</h2>
            <div className="mt-3"><IssueMilestoneEditor repository={repository} number={issue.number} milestones={milestones.map((row) => ({ id: row.id, title: row.title, state: row.state, dueOn: row.dueOn }))} current={issue.milestone?.id ?? null} /></div>
          </section>
          <section className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
            <h2 className="flex items-center gap-2 text-[13px] font-medium text-zinc-100"><GitPullRequest aria-hidden className="h-4 w-4 text-sky-300" />Linked pull requests</h2>
            {linkedPulls.length === 0 ? <p className="mt-2 text-[12px] text-zinc-500">None yet. Write &quot;Fixes #{issue.number}&quot; in a pull request and the server closes this issue when it merges.</p> : (
              <ul className="mt-2 space-y-1.5">{linkedPulls.map((ref) => <li key={ref.number} className="text-[12px]"><Link href={codePullPath(owner, repo, ref.number)} className="text-sky-200 hover:underline">{ref.title} #{ref.number}</Link> <span className="text-zinc-500">({ref.state})</span></li>)}</ul>
            )}
          </section>
          <section className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
            <h2 className="text-[13px] font-medium text-zinc-100">Participants</h2>
            <p className="mt-2 text-[12px] text-zinc-400">{participants.join(", ")}</p>
          </section>
        </aside>
      </div>
    </div>
  );
}
