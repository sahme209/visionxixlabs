import Link from "next/link";
import { notFound } from "next/navigation";
import { CodeRepoHeader, CodeUnavailable, FORGEJO_ERROR_TEXT } from "@/components/cockpit/code/CodeChrome";
import { ReleaseList, TagList } from "@/components/cockpit/code/CodeHistoryViews";
import { NewTagForm } from "@/components/cockpit/code/CodeHistoryBits";
import { codeNewReleasePath, codeRepoPath, codeReleasesPath } from "@/lib/integrations/forgejo/codePaths";
import { loadReleases } from "@/lib/integrations/forgejo/forgejoHistory";
import { codePageContext, SEGMENT } from "../../../codeAccess";

export const dynamic = "force-dynamic";

/** Releases with notes and files (each deployable through V19 Hosting), and every tag. */
export default async function CodeReleasesPage({ params, searchParams }: { params: Promise<{ owner: string; repo: string }>; searchParams: Promise<{ tab?: string; page?: string }> }) {
  const { owner, repo } = await params;
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo)) notFound();
  const query = await searchParams;
  const tab = query.tab === "tags" ? "tags" : "releases";
  const page = Math.max(1, Number(query.page) || 1);
  const { organizationId, canMerge } = await codePageContext(codeReleasesPath(owner, repo, tab === "tags" ? "tags" : undefined));
  const loaded = await loadReleases(organizationId, owner, repo, tab, page).catch(() => ({ ok: false as const, error: "forgejo_api_failed" as const }));
  if (!loaded.ok) return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[loaded.error] ?? FORGEJO_ERROR_TEXT.forgejo_api_failed} action={{ href: codeRepoPath(owner, repo), label: "Back to the code" }} />;
  const { meta, releases, tags, branches, hasMore } = loaded.data;
  const pageHref = (next: number) => `${codeReleasesPath(owner, repo, tab === "tags" ? "tags" : undefined)}${next > 1 ? `${tab === "tags" ? "&" : "?"}page=${next}` : ""}`;
  return (
    <div className="space-y-5">
      <CodeRepoHeader owner={owner} name={repo} repo={meta} active="code" trail={[{ label: tab === "tags" ? "Tags" : "Releases" }]} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <nav aria-label="Releases or tags" className="flex gap-1">
          {(["releases", "tags"] as const).map((row) => (
            <Link key={row} href={codeReleasesPath(owner, repo, row === "tags" ? "tags" : undefined)} aria-current={tab === row ? "page" : undefined} className={`rounded-lg px-3 py-1 text-[13px] capitalize ${tab === row ? "bg-white/10 text-zinc-100" : "text-zinc-400 hover:text-white"}`}>{row}</Link>
          ))}
        </nav>
        {canMerge && (tab === "releases"
          ? <Link href={codeNewReleasePath(owner, repo)} className="rounded-lg bg-emerald-500/90 px-3 py-1.5 text-[13px] font-medium text-black hover:bg-emerald-400">Draft a new release</Link>
          : <NewTagForm repository={`${owner}/${repo}`} branches={branches} tags={tags.map((row) => row.name)} defaultTarget={meta.defaultBranch} />)}
      </div>
      {tab === "releases" ? (releases.length === 0
        ? <p className="rounded-xl border border-white/10 px-4 py-10 text-center text-[13px] text-zinc-400">{page > 1 ? "No older releases." : <>No releases yet. {canMerge ? <Link href={codeNewReleasePath(owner, repo)} className="text-sky-200 hover:underline">Draft the first one</Link> : "An owner or admin can draft one"} from a tag{tags.length > 0 ? <>; this repository has <Link href={codeReleasesPath(owner, repo, "tags")} className="text-sky-200 hover:underline">{tags.length}{tags.length === 50 ? "+" : ""} tag{tags.length === 1 ? "" : "s"}</Link></> : ""}.</>}</p>
        : <ReleaseList owner={owner} name={repo} releases={releases} tags={tags} now={new Date()} canEdit={canMerge} />)
        : tags.length === 0 ? <p className="rounded-xl border border-white/10 px-4 py-10 text-center text-[13px] text-zinc-400">{page > 1 ? "No older tags." : "No tags yet."}</p>
        : <TagList owner={owner} name={repo} tags={tags} />}
      {(page > 1 || hasMore) && (
        <nav aria-label="Pages" className="flex justify-center gap-2">
          {page > 1 && <Link href={pageHref(page - 1)} className="rounded-lg border border-white/12 px-3 py-1 text-[13px] text-zinc-200 hover:bg-white/5">Newer</Link>}
          {hasMore && <Link href={pageHref(page + 1)} className="rounded-lg border border-white/12 px-3 py-1 text-[13px] text-zinc-200 hover:bg-white/5">Older</Link>}
        </nav>
      )}
    </div>
  );
}
