import { notFound } from "next/navigation";
import { GitBranch } from "lucide-react";
import { CodeRepoHeader, CodeUnavailable, FORGEJO_ERROR_TEXT } from "@/components/cockpit/code/CodeChrome";
import { BranchTable } from "@/components/cockpit/code/CodeHistoryViews";
import { codeBranchesPath, codeRepoPath } from "@/lib/integrations/forgejo/codePaths";
import { loadBranches } from "@/lib/integrations/forgejo/forgejoHistory";
import { codePageContext, SEGMENT } from "../../../codeAccess";

export const dynamic = "force-dynamic";

/** Every branch: default first, then most recently updated, with ahead/behind, its pull request and delete/restore. */
export default async function CodeBranchesPage({ params }: { params: Promise<{ owner: string; repo: string }> }) {
  const { owner, repo } = await params;
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo)) notFound();
  const { organizationId, canMerge } = await codePageContext(codeBranchesPath(owner, repo));
  const loaded = await loadBranches(organizationId, owner, repo).catch(() => ({ ok: false as const, error: "forgejo_api_failed" as const }));
  if (!loaded.ok) return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[loaded.error] ?? FORGEJO_ERROR_TEXT.forgejo_api_failed} action={{ href: codeRepoPath(owner, repo), label: "Back to the code" }} />;
  const { meta, branches, compared } = loaded.data;
  return (
    <div className="space-y-5">
      <CodeRepoHeader owner={owner} name={repo} repo={meta} active="code" trail={[{ label: "Branches" }]} />
      <div className="flex flex-wrap items-baseline gap-3">
        <h1 className="inline-flex items-center gap-2 text-[15px] font-medium text-zinc-100"><GitBranch aria-hidden className="h-4 w-4 text-zinc-500" />{branches.length} branch{branches.length === 1 ? "" : "es"}</h1>
        <p className="text-[12px] text-zinc-500">Behind and ahead counts compare each branch with {meta.defaultBranch}.{compared ? "" : " Only the 40 most recently updated branches are compared."}{canMerge ? " Deleted branches can be restored right away, and every delete is in the audit log." : ""}</p>
      </div>
      <BranchTable owner={owner} name={repo} rows={branches} canDelete={canMerge} now={new Date()} />
    </div>
  );
}
