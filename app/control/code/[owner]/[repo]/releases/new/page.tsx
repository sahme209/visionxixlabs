import { notFound } from "next/navigation";
import { CodeRepoHeader, CodeUnavailable, FORGEJO_ERROR_TEXT } from "@/components/cockpit/code/CodeChrome";
import { ReleaseForm } from "@/components/cockpit/code/CodeHistoryBits";
import { codeNewReleasePath, codeReleasesPath } from "@/lib/integrations/forgejo/codePaths";
import { loadReleaseForm } from "@/lib/integrations/forgejo/forgejoReleases";
import { codePageContext, SEGMENT } from "../../../../codeAccess";

export const dynamic = "force-dynamic";

/** Draft a release: an existing or new tag, notes written or generated from merged pull requests, publish or save a draft. */
export default async function CodeNewReleasePage({ params }: { params: Promise<{ owner: string; repo: string }> }) {
  const { owner, repo } = await params;
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo)) notFound();
  const { organizationId, canMerge } = await codePageContext(codeNewReleasePath(owner, repo));
  const back = { href: codeReleasesPath(owner, repo), label: "Back to releases" };
  if (!canMerge) return <CodeUnavailable title={`${owner}/${repo}`} message="Your role can't create releases. Ask an owner, admin or operator." action={back} />;
  const loaded = await loadReleaseForm(organizationId, owner, repo).catch(() => ({ ok: false as const, error: "forgejo_api_failed" as const }));
  if (!loaded.ok) return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[loaded.error] ?? FORGEJO_ERROR_TEXT.forgejo_api_failed} action={back} />;
  const { meta, branches, tags, releaseTagPatterns } = loaded.data;
  return (
    <div className="space-y-4">
      <CodeRepoHeader owner={owner} name={repo} repo={meta} active="code" trail={[{ label: "Releases", href: codeReleasesPath(owner, repo) }, { label: "New" }]} />
      <div>
        <h1 className="text-2xl font-medium tracking-tight text-zinc-100">Draft a new release</h1>
        <p className="mt-1 text-[13px] text-zinc-400">Pick a tag or type a new one. V19 can write the notes from the pull requests merged since the last release.</p>
        {releaseTagPatterns && releaseTagPatterns.length > 0 && (
          <p className="mt-1 text-[13px] text-zinc-400">
            Release tags here ({releaseTagPatterns.join(", ")}) can only be made through V19, on a commit already on {meta.defaultBranch}.
          </p>
        )}
        {releaseTagPatterns === null && <p className="mt-1 text-[13px] text-zinc-400">V19 couldn&apos;t read this repository&apos;s release tag rule, so it won&apos;t make a new tag until it can.</p>}
      </div>
      <ReleaseForm repository={`${owner}/${repo}`} branches={branches.map((branch) => branch.name)} tags={tags.map((tag) => tag.name)} defaultBranch={meta.defaultBranch} releasesHref={codeReleasesPath(owner, repo)} />
    </div>
  );
}
