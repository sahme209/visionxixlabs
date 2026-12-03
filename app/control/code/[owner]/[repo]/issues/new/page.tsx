import { notFound } from "next/navigation";
import { CodeRepoHeader, CodeUnavailable, FORGEJO_ERROR_TEXT } from "@/components/cockpit/code/CodeChrome";
import { NewIssueForm } from "@/components/cockpit/code/CodeReviewBits";
import { codeIssuesPath, codeRepoPath } from "@/lib/integrations/forgejo/codePaths";
import { openCodeRepository } from "@/lib/integrations/forgejo/forgejoCode";
import { forgejoErrorCode } from "@/lib/integrations/forgejo/forgejoApi";
import type { CodeLabel } from "@/lib/integrations/forgejo/forgejoCodeClient";
import { codePageContext, SEGMENT } from "../../../../codeAccess";

export const dynamic = "force-dynamic";

/** Open a new issue on a V19 Code repository, with labels. */
export default async function CodeNewIssuePage({ params }: { params: Promise<{ owner: string; repo: string }> }) {
  const { owner, repo } = await params;
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo)) notFound();
  const { organizationId } = await codePageContext(`${codeIssuesPath(owner, repo)}/new`);
  const opened = await openCodeRepository(organizationId, owner, repo).catch(() => null);
  if (!opened || !opened.ok) return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[opened?.error ?? "forgejo_api_failed"]} action={{ href: "/control/code", label: "Back to Code" }} />;
  try {
    const [meta, labels] = await Promise.all([opened.client.getRepository(), opened.client.listLabels().catch(() => [] as CodeLabel[])]);
    return (
      <div className="space-y-5">
        <CodeRepoHeader owner={owner} name={repo} repo={meta} active="issues" trail={[{ label: "Issues", href: codeIssuesPath(owner, repo) }, { label: "New" }]} />
        <h1 className="text-xl font-medium text-zinc-100">New issue</h1>
        <NewIssueForm repository={`${opened.registered.owner}/${opened.registered.name}`} labels={labels.map((label) => ({ name: label.name, color: label.color, description: label.description }))} issueHrefPrefix={`${codeRepoPath(owner, repo)}/issues/`} />
      </div>
    );
  } catch (error) {
    return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[forgejoErrorCode(error)]} action={{ href: codeIssuesPath(owner, repo), label: "Back to issues" }} />;
  }
}
