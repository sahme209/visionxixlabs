"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { RotateCcw, Trash2 } from "lucide-react";

/** Delete-branch button with an inline Restore, like GitHub's branches page. */

const ERROR: Record<string, string> = {
  default_branch: "The default branch can't be deleted.",
  branch_protected: "This branch is protected on the server.",
  branch_has_open_pull: "Close or merge its open pull request first.",
  head_changed: "Someone pushed to this branch since you loaded the page. Reload and check it again.",
  branch_exists: "A branch with this name exists again, so it wasn't restored.",
  branch_not_found: "The branch or its commit is gone.",
  forbidden_role: "Your role can't delete branches. Ask an owner or admin.",
  forgejo_write_denied: "V19's token can't delete branches here. Give it write access.",
};

export function BranchDeleteButton({ repository, branch, sha, blockedReason }: { repository: string; branch: string; sha: string; blockedReason: string | null }) {
  const router = useRouter();
  const [state, setState] = useState<{ kind: "idle" | "busy" | "deleted" } | { kind: "error"; text: string }>({ kind: "idle" });
  async function send(action: "delete" | "restore") {
    setState({ kind: "busy" });
    const response = await fetch("/api/dashboard/forgejo-code/branch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repository, action, branch, sha }) }).catch(() => null);
    const body = response ? await response.json().catch(() => null) : null;
    if (response?.ok && body?.ok) {
      setState(action === "delete" ? { kind: "deleted" } : { kind: "idle" });
      router.refresh();
      return;
    }
    setState({ kind: "error", text: ERROR[body?.error] ?? `The branch wasn't ${action === "delete" ? "deleted" : "restored"}. Try again.` });
  }
  if (state.kind === "deleted") {
    return (
      <span className="inline-flex items-center gap-2 text-[12px] text-zinc-400">
        Deleted
        <button type="button" onClick={() => void send("restore")} className="inline-flex items-center gap-1 rounded-md border border-white/12 px-2 py-0.5 text-zinc-200 hover:bg-white/5"><RotateCcw aria-hidden className="h-3 w-3" />Restore</button>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-2">
      {state.kind === "error" && <span role="alert" className="text-[11px] text-amber-200">{state.text}</span>}
      <button
        type="button"
        disabled={blockedReason !== null || state.kind === "busy"}
        title={blockedReason ?? `Delete ${branch}. You can restore it right after.`}
        aria-label={`Delete branch ${branch}`}
        onClick={() => void send("delete")}
        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 hover:bg-rose-400/10 hover:text-rose-200 disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-zinc-400"
      >
        <Trash2 aria-hidden className="h-3.5 w-3.5" />
      </button>
    </span>
  );
}
