import { notFound } from "next/navigation";
import { CodeRepoHeader, CodeUnavailable, FORGEJO_ERROR_TEXT } from "@/components/cockpit/code/CodeChrome";
import { FileFinder } from "@/components/cockpit/code/CodeFinder";
import { codeBlobPath, codeFindPath, codeTreePath } from "@/lib/integrations/forgejo/codePaths";
import { openCodeRepository } from "@/lib/integrations/forgejo/forgejoCode";
import { forgejoErrorCode } from "@/lib/integrations/forgejo/forgejoApi";
import { cleanRef, MAX_FILE_INDEX } from "@/lib/integrations/forgejo/forgejoCodeClient";
import { codePageContext, SEGMENT } from "../../../codeAccess";

export const dynamic = "force-dynamic";

/** Go to file: every path on a branch, filtered as you type. */
export default async function CodeFindPage({ params, searchParams }: { params: Promise<{ owner: string; repo: string }>; searchParams: Promise<{ ref?: string; q?: string }> }) {
  const { owner, repo } = await params;
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo)) notFound();
  const query = await searchParams;
  const { organizationId } = await codePageContext(codeFindPath(owner, repo));
  const opened = await openCodeRepository(organizationId, owner, repo).catch(() => null);
  if (!opened || !opened.ok) return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[opened?.error ?? "forgejo_api_failed"]} action={{ href: "/control/code", label: "Back to Code" }} />;
  const { client } = opened;
  try {
    const meta = await client.getRepository();
    if (!meta) return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT.forgejo_not_found} action={{ href: "/control/code", label: "Back to Code" }} />;
    const ref = cleanRef(query.ref ?? "") ?? meta.defaultBranch;
    const index = await client.listAllFiles(ref);
    if (!index) return <CodeUnavailable title="Branch not found" message={`There's no branch, tag or commit named ${ref} in ${owner}/${repo}.`} action={{ href: codeTreePath(owner, repo, meta.defaultBranch), label: `Browse ${meta.defaultBranch}` }} />;
    // Prefix ends in "path=" so the finder appends the encoded path.
    const blobHrefPrefix = codeBlobPath(owner, repo, ref, "x").replace(/x$/, "");
    return (
      <div className="space-y-4">
        <CodeRepoHeader owner={owner} name={repo} repo={meta} active="code" trail={[{ label: "Go to file" }]} />
        <p className="text-[12px] text-zinc-400">Files on <code className="rounded bg-sky-400/10 px-1.5 py-px font-mono text-sky-200">{ref}</code>. Letters only need to appear in order, so <code className="font-mono text-zinc-300">rtsvc</code> finds <code className="font-mono text-zinc-300">routes/service.ts</code>. Use ↑ ↓ and Enter.</p>
        <FileFinder paths={index.paths} blobHrefPrefix={blobHrefPrefix} initialQuery={(query.q ?? "").slice(0, 200)} />
        {index.truncated && <p className="text-[12px] text-amber-200/80">This branch has more than {MAX_FILE_INDEX.toLocaleString("en-US")} files; only the first {MAX_FILE_INDEX.toLocaleString("en-US")} are searched.</p>}
      </div>
    );
  } catch (error) {
    return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[forgejoErrorCode(error)]} action={{ href: "/control/code", label: "Back to Code" }} />;
  }
}
