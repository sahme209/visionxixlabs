import { notFound } from "next/navigation";
import { CodeRepoHeader, CodeUnavailable, FORGEJO_ERROR_TEXT } from "@/components/cockpit/code/CodeChrome";
import { NewIssueForm } from "@/components/cockpit/code/CodeReviewBits";
import { codeIssuesPath, codeRepoPath } from "@/lib/integrations/forgejo/codePaths";
import { openCodeRepository } from "@/lib/integrations/forgejo/forgejoCode";
import { forgejoErrorCode } from "@/lib/integrations/forgejo/forgejoApi";
import type { CodeIssueTemplate, CodeLabel, CodeMilestone } from "@/lib/integrations/forgejo/forgejoCodeClient";
import Link from "next/link";
import { codePageContext, SEGMENT } from "../../../../codeAccess";

export const dynamic = "force-dynamic";

/**
 * Open a new issue on a V19 Code repository, with assignees, labels and a
 * milestone. When the repository has issue templates, pick one first (or
 * open a blank issue); a YAML issue form shows as fields.
 */
export default async function CodeNewIssuePage({ params, searchParams }: { params: Promise<{ owner: string; repo: string }>; searchParams: Promise<{ template?: string }> }) {
  const { owner, repo } = await params;
  const chosenTemplate = (await searchParams).template ?? null;
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo)) notFound();
  const { organizationId } = await codePageContext(`${codeIssuesPath(owner, repo)}/new`);
  const opened = await openCodeRepository(organizationId, owner, repo).catch(() => null);
  if (!opened || !opened.ok) return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[opened?.error ?? "forgejo_api_failed"]} action={{ href: "/control/code", label: "Back to Code" }} />;
  try {
    const [meta, labels, assignable, milestones, botLogin, templates] = await Promise.all([
      opened.client.getRepository(),
      opened.client.listLabels().catch(() => [] as CodeLabel[]),
      opened.client.listAssignees().catch(() => [] as string[]),
      opened.client.listMilestones("open").catch(() => [] as CodeMilestone[]),
      opened.client.tokenLogin().catch(() => null),
      opened.client.listIssueTemplates().catch(() => [] as CodeIssueTemplate[]),
    ]);
    const newPath = `${codeIssuesPath(owner, repo)}/new`;
    const template = chosenTemplate ? templates.find((row) => row.fileName === chosenTemplate) ?? null : null;
    if (templates.length > 0 && !template && chosenTemplate !== "blank") {
      return (
        <div className="space-y-5">
          <CodeRepoHeader owner={owner} name={repo} repo={meta} active="issues" trail={[{ label: "Issues", href: codeIssuesPath(owner, repo) }, { label: "New" }]} />
          <h1 className="text-xl font-medium text-zinc-100">New issue</h1>
          <p className="text-[13px] text-zinc-400">Pick a template. They come from this repository&apos;s <code className="font-mono">ISSUE_TEMPLATE</code> folder on {meta?.defaultBranch ?? "the default branch"}.</p>
          <ul className="divide-y divide-white/10 overflow-hidden rounded-xl border border-white/10">
            {templates.map((row) => (
              <li key={row.fileName} className="flex flex-wrap items-center gap-3 bg-white/[0.02] px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-medium text-zinc-100">{row.name}</p>
                  {row.about && <p className="text-[12px] text-zinc-400">{row.about}</p>}
                  {row.fields.length > 0 && <p className="mt-0.5 text-[11px] text-zinc-500">Form with {row.fields.filter((field) => field.type !== "markdown").length} questions</p>}
                </div>
                <Link href={`${newPath}?template=${encodeURIComponent(row.fileName)}`} className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-medium text-emerald-950 hover:bg-emerald-400">Get started</Link>
              </li>
            ))}
          </ul>
          <Link href={`${newPath}?template=blank`} className="inline-block text-[13px] text-sky-200 hover:underline">Open a blank issue</Link>
        </div>
      );
    }
    return (
      <div className="space-y-5">
        <CodeRepoHeader owner={owner} name={repo} repo={meta} active="issues" trail={[{ label: "Issues", href: codeIssuesPath(owner, repo) }, { label: "New" }]} />
        <h1 className="text-xl font-medium text-zinc-100">New issue{template ? <span className="ml-2 text-[14px] font-normal text-zinc-400">from “{template.name}”</span> : null}</h1>
        <NewIssueForm key={template?.fileName ?? "blank"} template={template ? { name: template.name, title: template.title, labels: template.labels, content: template.content, fields: template.fields } : null} repository={`${opened.registered.owner}/${opened.registered.name}`} labels={labels.map((label) => ({ name: label.name, color: label.color, description: label.description }))} issueHrefPrefix={`${codeRepoPath(owner, repo)}/issues/`} assignable={assignable.filter((login) => login.toLowerCase() !== botLogin)} milestones={milestones.map((row) => ({ id: row.id, title: row.title, state: row.state, dueOn: row.dueOn }))} />
      </div>
    );
  } catch (error) {
    return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[forgejoErrorCode(error)]} action={{ href: codeIssuesPath(owner, repo), label: "Back to issues" }} />;
  }
}
