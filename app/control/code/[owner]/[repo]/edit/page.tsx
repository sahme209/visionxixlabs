import { notFound } from "next/navigation";
import { CodeRepoHeader, CodeUnavailable, FORGEJO_ERROR_TEXT } from "@/components/cockpit/code/CodeChrome";
import { FileEditor } from "@/components/cockpit/code/CodeEditBits";
import { codeBlobPath, codeEditPath, codeNewFilePath, codeTreePath } from "@/lib/integrations/forgejo/codePaths";
import { openCodeRepository } from "@/lib/integrations/forgejo/forgejoCode";
import { forgejoErrorCode } from "@/lib/integrations/forgejo/forgejoApi";
import { cleanRef, cleanRepoPath, MAX_FILE_BYTES } from "@/lib/integrations/forgejo/forgejoCodeClient";
import { codePageContext, SEGMENT } from "../../../codeAccess";

export const dynamic = "force-dynamic";

/** Edit, rename or delete a file (`delete=1`), or add a new one (`new=1`), on a branch, from the browser. */
export default async function CodeEditPage({ params, searchParams }: { params: Promise<{ owner: string; repo: string }>; searchParams: Promise<{ ref?: string; path?: string; dir?: string; new?: string; delete?: string }> }) {
  const { owner, repo } = await params;
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo)) notFound();
  const query = await searchParams;
  const adding = query.new === "1";
  const deleting = !adding && query.delete === "1";
  const ref = cleanRef(query.ref ?? "");
  const path = adding ? null : cleanRepoPath(query.path ?? "");
  const dir = adding ? cleanRepoPath(query.dir ?? "") ?? "" : "";
  const callback = ref ? (adding ? codeNewFilePath(owner, repo, ref, dir) : codeEditPath(owner, repo, ref, path ?? "")) : `/control/code/${owner}/${repo}`;
  const { organizationId, canMerge } = await codePageContext(callback);
  const back = { href: `/control/code/${owner}/${repo}`, label: `Back to ${owner}/${repo}` };
  const opened = await openCodeRepository(organizationId, owner, repo).catch(() => null);
  if (!opened || !opened.ok) return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[opened?.error ?? "forgejo_api_failed"]} action={{ href: "/control/code", label: "Back to Code" }} />;
  const { client } = opened;
  try {
    const [meta, branches] = await Promise.all([client.getRepository(), client.listBranches()]);
    if (!meta) return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT.forgejo_not_found} action={back} />;
    const branch = branches.find((row) => row.name === ref);
    if (!branch) return <CodeUnavailable title="Pick a branch to edit" message="Files can be edited on a branch, not on a tag or a single commit." action={{ href: codeTreePath(owner, repo, meta.defaultBranch), label: `Browse ${meta.defaultBranch}` }} />;
    if (!adding && !path) return <CodeUnavailable title="No file chosen" message="Pick a file to edit." action={{ href: codeTreePath(owner, repo, branch.name), label: `Browse ${branch.name}` }} />;
    if (deleting && path) {
      const [sha, shown] = await Promise.all([client.fileSha(branch.name, path), client.readFile(branch.name, path)]);
      if (!sha) return <CodeUnavailable title="File not found" message={`There is no file “${path}” on ${branch.name}.`} action={{ href: codeTreePath(owner, repo, branch.name), label: `Browse ${branch.name}` }} />;
      const parts = path.split("/");
      return (
        <div className="space-y-5">
          <CodeRepoHeader owner={owner} name={repo} repo={meta} active="code" trail={[...parts.map((part, index) => ({ label: part, href: index === parts.length - 1 ? codeBlobPath(owner, repo, branch.name, path) : codeTreePath(owner, repo, branch.name, parts.slice(0, index + 1).join("/")) })), { label: "Delete" }]} />
          <FileEditor repository={`${owner}/${repo}`} owner={owner} name={repo} branch={branch.name} path={path} sha={sha} initialText={shown?.kind === "text" ? shown.text : ""} protectedBranch={branch.protected} canCommit={canMerge} deleting />
        </div>
      );
    }
    const file = path ? await client.readFileForEdit(branch.name, path) : null;
    if (path && !file) return <CodeUnavailable title="This file can't be edited here" message={`V19 edits text files up to ${Math.round(MAX_FILE_BYTES / 1024)} KB. “${path}” is missing on ${branch.name}, binary or larger than that.`} action={{ href: codeBlobPath(owner, repo, branch.name, path), label: "View the file" }} />;
    const trailPath = path ?? dir;
    const parts = trailPath ? trailPath.split("/") : [];
    const trail = [
      ...parts.map((part, index) => ({ label: part, href: index === parts.length - 1 && path ? codeBlobPath(owner, repo, branch.name, path) : codeTreePath(owner, repo, branch.name, parts.slice(0, index + 1).join("/")) })),
      { label: adding ? "New file" : "Edit" },
    ];
    return (
      <div className="space-y-5">
        <CodeRepoHeader owner={owner} name={repo} repo={meta} active="code" trail={trail} />
        <FileEditor
          repository={`${owner}/${repo}`}
          owner={owner}
          name={repo}
          branch={branch.name}
          path={path}
          dir={dir}
          sha={file?.sha ?? null}
          initialText={file?.text ?? ""}
          protectedBranch={branch.protected}
          canCommit={canMerge}
        />
      </div>
    );
  } catch (error) {
    return <CodeUnavailable title={`${owner}/${repo}`} message={FORGEJO_ERROR_TEXT[forgejoErrorCode(error)]} action={back} />;
  }
}
