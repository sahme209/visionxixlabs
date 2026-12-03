"use client";

import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { FilePen, GitBranch, GitPullRequest, Trash2 } from "lucide-react";
import { matchLines, splitLines } from "@/lib/integrations/forgejo/blame";
import { codeBlobPath, codePullPath, codeTreePath } from "@/lib/integrations/forgejo/codePaths";

/**
 * Editing, adding, renaming or deleting a file in the browser. The change goes through
 * /api/dashboard/forgejo-code/edit, which commits with V19's token and the
 * person as author. Protected branches only take the pull request route.
 */

const EDIT_ERROR: Record<string, string> = {
  branch_protected: "This branch is protected, so changes go through a pull request. Choose “Open a pull request”.",
  branch_exists: "A branch with that name already exists. Pick another name.",
  branch_not_found: "That branch is gone or the new branch name isn't valid.",
  file_changed: "Someone changed this file since you opened it. Copy your text, reload, and apply it again.",
  file_exists: "A file with that name already exists here. Pick another name, or edit that file.",
  file_not_editable: "V19 can only edit text files under 512 KB.",
  nothing_to_change: "Nothing changed yet.",
  secret_in_change: "This change adds something that looks like a secret (a key, token or password). Remove it and keep it in Secrets instead.",
  forbidden_role: "Your role can't commit straight to a branch. Open a pull request instead.",
  already_open: "A pull request for that branch is already open.",
  forgejo_write_denied: "V19's token can't write here. Give it write access to the repository.",
  forgejo_conflict: "The server refused: the branch or file changed, or the branch is protected. Reload and check.",
  forgejo_auth_failed: "The server rejected V19's token.",
  invalid_payload: "Check the file name and branch name.",
};

export function changeSummary(before: string, after: string): { added: number; removed: number } {
  const a = splitLines(before);
  const b = splitLines(after);
  const same = matchLines(a, b).length;
  return { added: b.length - same, removed: a.length - same };
}

function defaultBranchName(path: string): string {
  const base = (path.split("/").pop() ?? "file").replace(/\.[^.]*$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "file";
  return `edit-${base}-${Math.random().toString(36).slice(2, 7)}`;
}

export function FileEditor({ repository, owner, name, branch, path, dir = "", sha, initialText, protectedBranch, canCommit, deleting = false }: {
  repository: string;
  owner: string;
  name: string;
  branch: string;
  /** The file being edited, or null when adding a new file in `dir`. */
  path: string | null;
  dir?: string;
  sha: string | null;
  initialText: string;
  protectedBranch: boolean;
  canCommit: boolean;
  /** Confirm deleting `path` instead of editing it. */
  deleting?: boolean;
}) {
  const router = useRouter();
  const adding = path === null;
  const [fileName, setFileName] = useState("");
  const [renameTo, setRenameTo] = useState(path ?? "");
  const [text, setText] = useState(initialText);
  const [message, setMessage] = useState("");
  const directAllowed = !protectedBranch && canCommit;
  const [mode, setMode] = useState<"commit" | "pull">(directAllowed ? "commit" : "pull");
  const [newBranch, setNewBranch] = useState(() => defaultBranchName(path ?? "new-file"));
  const [state, setState] = useState<{ kind: "idle" | "busy" } | { kind: "error"; text: string; where?: string[] }>({ kind: "idle" });
  const renamedTo = !adding && !deleting ? renameTo.trim().replace(/^\/+|\/+$/g, "") : "";
  const renaming = Boolean(renamedTo) && renamedTo !== path;
  const target = adding ? [dir, fileName.trim()].filter(Boolean).join("/") : renaming ? renamedTo : path;
  const summary = useMemo(() => changeSummary(initialText, text), [initialText, text]);
  // Tab indents; after Escape the next Tab moves focus on, so the editor never traps the keyboard.
  const tabLeaves = useRef(false);
  const changed = deleting || (adding ? Boolean(fileName.trim()) : text !== initialText || renaming);

  async function save() {
    if (!target) return;
    setState({ kind: "busy" });
    const response = await fetch("/api/dashboard/forgejo-code/edit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repository,
        branch,
        path: adding ? target : path,
        sha,
        ...(deleting ? { remove: true } : { text }),
        ...(renaming ? { newPath: renamedTo } : {}),
        message: message.trim(),
        mode,
        ...(mode === "pull" ? { newBranch: newBranch.trim() } : {}),
      }),
    }).catch(() => null);
    const body = response ? await response.json().catch(() => null) : null;
    if (response?.ok && body?.ok) {
      const number = typeof body.data?.number === "number" ? body.data.number : null;
      const folder = (path ?? "").split("/").slice(0, -1).join("/");
      router.push(number ? codePullPath(owner, name, number, "files") : deleting ? codeTreePath(owner, name, branch, folder) : codeBlobPath(owner, name, branch, target));
      return;
    }
    setState({ kind: "error", text: EDIT_ERROR[body?.error] ?? "The change wasn't saved. Your text is still here; try again.", where: Array.isArray(body?.where) ? body.where : undefined });
  }

  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-xl border border-white/10 bg-[#121212]">
        <div className="flex flex-wrap items-center gap-3 border-b border-white/10 bg-white/[0.03] px-4 py-2 text-[12px] text-zinc-400">
          {adding ? (
            <label className="flex min-w-0 items-center gap-1.5">
              <span className="font-mono text-zinc-500">{dir ? `${dir}/` : ""}</span>
              <span className="sr-only">File name</span>
              <input autoFocus value={fileName} onChange={(event) => setFileName(event.target.value)} maxLength={255} placeholder="name-of-file.ts" className="w-56 rounded-md border border-white/10 bg-black/30 px-2 py-0.5 font-mono text-[12px] text-zinc-100 placeholder:text-zinc-600" />
            </label>
          ) : deleting ? <span className="font-mono text-zinc-200">{path}</span> : (
            <label className="flex min-w-0 items-center gap-1.5">
              <span className="sr-only">File path (change it to rename or move the file)</span>
              <input value={renameTo} onChange={(event) => setRenameTo(event.target.value)} maxLength={1024} title="Change the name or folder to rename or move the file" className="w-80 max-w-full rounded-md border border-white/10 bg-black/30 px-2 py-0.5 font-mono text-[12px] text-zinc-100" />
              {renaming && <span className="text-amber-200">renamed from <code className="font-mono">{path}</code></span>}
            </label>
          )}
          <span>on <code className="font-mono">{branch}</code></span>
          <span className="ml-auto font-mono" aria-live="polite"><span className="text-emerald-300">+{deleting ? 0 : summary.added}</span> <span className="text-rose-300">−{deleting ? splitLines(initialText).length : summary.removed}</span></span>
        </div>
        {deleting ? (
          <p className="px-4 py-6 text-[13px] text-zinc-300">This deletes <code className="font-mono text-zinc-100">{path}</code> from <code className="font-mono">{branch}</code>. It stays in the history, so it can be brought back from an earlier commit.</p>
        ) : (<>
        <label htmlFor="file-editor" className="sr-only">File contents</label>
        <textarea
          id="file-editor"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") { tabLeaves.current = true; return; }
            if (event.key !== "Tab" || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || tabLeaves.current) { tabLeaves.current = false; return; }
            event.preventDefault();
            const el = event.currentTarget;
            const { selectionStart, selectionEnd } = el;
            setText(`${text.slice(0, selectionStart)}  ${text.slice(selectionEnd)}`);
            requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = selectionStart + 2; });
          }}
          spellCheck={false}
          rows={Math.min(40, Math.max(14, splitLines(text).length + 2))}
          className="block w-full resize-y bg-transparent p-4 font-mono text-[12px] leading-5 text-zinc-100 outline-none"
        />
        <p className="border-t border-white/10 px-4 py-1.5 text-[11px] text-zinc-500">Tab inserts two spaces. Press Esc then Tab to move on.</p>
        </>)}
      </section>

      <section className="space-y-3 rounded-xl border border-white/10 bg-white/[0.02] p-4">
        <div>
          <label htmlFor="commit-message" className="text-xs font-medium text-zinc-300">Commit message</label>
          <input id="commit-message" value={message} onChange={(event) => setMessage(event.target.value)} maxLength={500} placeholder={deleting ? `Delete ${path}` : renaming ? `Rename ${path} to ${renamedTo}` : `${adding ? "Add" : "Update"} ${target || "file"}`} className="mt-1.5 w-full rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 text-[13px] text-zinc-100 placeholder:text-zinc-600" />
        </div>
        <fieldset className="space-y-2">
          <legend className="text-xs font-medium text-zinc-300">Where should this go?</legend>
          <label className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-[12px] ${directAllowed ? "cursor-pointer border-white/10 hover:bg-white/[0.03]" : "border-white/5 opacity-60"}`}>
            <input type="radio" name="edit-mode" className="mt-0.5" disabled={!directAllowed} checked={mode === "commit"} onChange={() => setMode("commit")} />
            <span><span className="flex items-center gap-1.5 text-zinc-100"><GitBranch aria-hidden className="h-3.5 w-3.5" />Commit straight to <code className="font-mono">{branch}</code></span>
              <span className="block text-zinc-500">{protectedBranch ? "Not allowed: this branch is protected, so changes need review." : !canCommit ? "Your role can't commit straight to a branch." : "Skips review. Use it for branches nobody deploys from."}</span></span>
          </label>
          <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-white/10 px-3 py-2 text-[12px] hover:bg-white/[0.03]">
            <input type="radio" name="edit-mode" className="mt-0.5" checked={mode === "pull"} onChange={() => setMode("pull")} />
            <span className="min-w-0 flex-1"><span className="flex items-center gap-1.5 text-zinc-100"><GitPullRequest aria-hidden className="h-3.5 w-3.5" />Open a pull request into <code className="font-mono">{branch}</code></span>
              <span className="block text-zinc-500">The change goes on a new branch, then through review and V19&apos;s merge check.</span>
              {mode === "pull" && (
                <span className="mt-2 flex items-center gap-2">
                  <span className="text-zinc-400">New branch</span>
                  <input aria-label="New branch name" value={newBranch} onChange={(event) => setNewBranch(event.target.value)} maxLength={120} className="w-64 rounded-md border border-white/10 bg-black/30 px-2 py-0.5 font-mono text-[12px] text-zinc-100" />
                </span>
              )}
            </span>
          </label>
        </fieldset>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" disabled={state.kind === "busy" || !changed || !target || (mode === "pull" && !newBranch.trim())} onClick={() => void save()} className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[13px] font-medium disabled:opacity-50 ${deleting ? "bg-rose-500 text-rose-950 hover:bg-rose-400" : "bg-emerald-500 text-emerald-950 hover:bg-emerald-400"}`}>
            {deleting ? <Trash2 aria-hidden className="h-4 w-4" /> : <FilePen aria-hidden className="h-4 w-4" />}{state.kind === "busy" ? "Saving…" : deleting ? (mode === "pull" ? "Delete and open pull request" : "Delete file") : mode === "pull" ? "Commit and open pull request" : "Commit changes"}
          </button>
          <span className="text-[11px] text-zinc-500">Committed by V19 with you as the author. {deleting ? "V19 records the change in the audit trail." : "V19 checks the new lines for secrets first, and records the change in the audit trail."}</span>
        </div>
        {state.kind === "error" && (
          <div role="alert" className="text-xs text-amber-200">
            {state.text}
            {state.where?.length ? <span className="mt-1 block font-mono text-amber-100/80">{state.where.join(", ")}</span> : null}
          </div>
        )}
      </section>
    </div>
  );
}
