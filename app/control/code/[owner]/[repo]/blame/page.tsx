import { notFound } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { BranchPicker } from "@/components/cockpit/code/CodeClientBits";
import { CodeRepoHeader, CodeUnavailable, FORGEJO_ERROR_TEXT } from "@/components/cockpit/code/CodeChrome";
import { BlameLines } from "@/components/cockpit/code/CodeViews";
import { codeBlamePath, codeBlobPath, codeTreePath } from "@/lib/integrations/forgejo/codePaths";
import { openCodeRepository } from "@/lib/integrations/forgejo/forgejoCode";
import { forgejoErrorCode } from "@/lib/integrations/forgejo/forgejoApi";
import { cleanRef, cleanRepoPath } from "@/lib/integrations/forgejo/forgejoCodeClient";
import { BLAME_HISTORY, loadBlame } from "@/lib/integrations/forgejo/forgejoEditing";
import { codePageContext, SEGMENT } from "../../../codeAccess";

export const dynamic = "force-dynamic";

/** Who last changed each line of a file, computed by V19 from the file's history. */
export default async function CodeBlamePage({ params, searchParams }: { params: Promise<{ owner: string; repo: string }>; searchParams: Promise<{ ref?: string; path?: string }> }) {
  const { owner, repo } = await params;
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo)) notFound();
  const query = await searchParams;
  const { organizationId } = await codePageContext(`/control/code/${owner}/${repo}`);
  const opened = await openCodeRepository(organizationId, owner, repo).catch(() => null);
  if (!opened || !opened.ok) return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[opened?.error ?? "forgejo_api_failed"]} action={{ href: "/control/code", label: "Back to Code" }} />;
  const { client } = opened;
  try {
    const meta = await client.getRepository();
    if (!meta) return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT.forgejo_not_found} action={{ href: "/control/code", label: "Back to Code" }} />;
    const ref = cleanRef(query.ref ?? "") ?? meta.defaultBranch;
    const path = cleanRepoPath(query.path ?? "");
    if (!path) return <CodeUnavailable title="No file chosen" message="Pick a file from the repository." action={{ href: codeTreePath(owner, repo, ref), label: `Browse ${ref}` }} />;
    const [blame, branches] = await Promise.all([loadBlame(client, ref, path), client.listBranches().catch(() => [])]);
    const parts = path.split("/");
    const trail = [
      ...parts.map((part, index) => ({ label: part, href: index === parts.length - 1 ? codeBlobPath(owner, repo, ref, path) : codeTreePath(owner, repo, ref, parts.slice(0, index + 1).join("/")) })),
      { label: "Blame" },
    ];
    const hrefFor = Object.fromEntries(branches.map((branch) => [branch.name, codeBlamePath(owner, repo, branch.name, path)]));
    const authors = blame ? new Set(blame.lines.map((row) => row.commit?.authorName).filter(Boolean)).size : 0;
    return (
      <div className="space-y-5">
        <CodeRepoHeader owner={owner} name={repo} repo={meta} active="code" trail={trail} />
        <div className="flex flex-wrap items-center gap-2">
          <BranchPicker branches={branches} current={ref} hrefFor={hrefFor} />
          <a href={codeBlobPath(owner, repo, ref, path)} className="rounded-lg border border-white/12 px-2.5 py-1 text-xs text-zinc-200 hover:bg-white/5">View file</a>
        </div>
        {!blame ? (
          <CodeUnavailable title="File not found" message={`There is no file “${path}” on ${ref}.`} action={{ href: codeTreePath(owner, repo, ref), label: `Browse ${ref}` }} />
        ) : blame.unavailable ? (
          <CodeUnavailable title="No line-by-line blame for this file" message={blame.unavailable === "binary" ? "This is a binary file." : "This file is too large to blame here. Open it on the server."} action={{ href: codeBlobPath(owner, repo, ref, path), label: "View the file" }} />
        ) : (
          <section className="overflow-hidden rounded-xl border border-white/10 bg-[#121212]">
            <div className="flex flex-wrap items-center gap-3 border-b border-white/10 bg-white/[0.03] px-4 py-2 text-[12px] text-zinc-400">
              <span className="font-mono text-zinc-200">{parts[parts.length - 1]}</span>
              <span>{blame.lines.length.toLocaleString("en-US")} lines</span>
              <span>{blame.commits} commit{blame.commits === 1 ? "" : "s"} read</span>
              <span>{authors} author{authors === 1 ? "" : "s"}</span>
              <span className="ml-auto flex items-center gap-1.5"><span aria-hidden className="h-2 w-6 rounded-full bg-gradient-to-r from-amber-200/15 to-amber-300" />older → newer</span>
            </div>
            {blame.renames.length > 0 && (
              <p className="border-b border-white/10 bg-white/[0.02] px-4 py-2 text-[12px] text-zinc-400">
                Followed {blame.renames.length === 1 ? "a rename" : `${blame.renames.length} renames`}: {blame.renames.map((rename) => <span key={rename.commit.sha} className="mr-2 inline-block"><code className="font-mono text-zinc-300">{rename.from}</code> → <code className="font-mono text-zinc-300">{rename.to}</code> in <a href={`${meta.htmlUrl}/commit/${rename.commit.sha}`} target="_blank" rel="noreferrer noopener" className="font-mono text-sky-200 hover:underline">{rename.commit.sha.slice(0, 7)}</a></span>)}
              </p>
            )}
            {blame.truncated && (
              <p className="border-b border-white/10 bg-white/[0.02] px-4 py-2 text-[12px] text-zinc-400">
                Some lines are older than the last {BLAME_HISTORY} changes to this file, so V19 shows them as older rather than guessing. <a href={`${meta.htmlUrl}/blame/branch/${ref.split("/").map(encodeURIComponent).join("/")}/${parts.map(encodeURIComponent).join("/")}`} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-sky-200 hover:underline">Full blame on the server<ExternalLink aria-hidden className="h-3 w-3" /></a>
              </p>
            )}
            <BlameLines path={path} lines={blame.lines} commitHref={(sha) => `${meta.htmlUrl}/commit/${sha}`} />
          </section>
        )}
      </div>
    );
  } catch (error) {
    return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[forgejoErrorCode(error)]} action={{ href: "/control/code", label: "Back to Code" }} />;
  }
}
