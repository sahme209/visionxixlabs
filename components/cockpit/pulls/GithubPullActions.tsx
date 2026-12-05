"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

const ERRORS: Record<string, string> = {
  merge_check_not_passing: "V19's merge check isn't passing yet. The checklist above says what's missing.",
  head_changed: "Someone pushed to this branch since you opened it. Reload to review the new commit.",
  pull_request_is_draft: "This pull request is a draft. Mark it ready for review on its branch first.",
  pull_request_closed: "This pull request is closed.",
  merge_refused: "GitHub refused the merge (its own branch protection or a conflict).",
  action_outcome_unknown: "GitHub didn't confirm whether the merge happened. Reload before trying again.",
  no_rule_applies: "No deploy rule covers this branch, so there is nobody to ask. Merge needs only GitHub's own protection.",
  github_not_connected: "The V19 GitHub App isn't connected to this repository.",
  forbidden_role: "Your role can't merge. Ask an owner, admin or operator.",
  governance_enrolled: "Governance is enrolled, so V19 can't change repositories right now.",
};

async function post(path: string, body?: object) {
  const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) }).catch(() => null);
  const data = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string; detail?: string; data?: { requests?: Array<{ environment: string }> } } | null : null;
  return { ok: Boolean(res?.ok && data?.ok), error: data?.error ?? "", detail: data?.detail, data: data?.data };
}

/** Ask for approval and Merge, for a GitHub pull request shown in V19. */
export function GithubPullActions({ base, headSha, canMerge, mergeReady, needsApproval, open }: { base: string; headSha: string; canMerge: boolean; mergeReady: boolean; needsApproval: boolean; open: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"ask" | "merge" | null>(null);
  const [style, setStyle] = useState<"squash" | "merge" | "rebase">("squash");
  const [message, setMessage] = useState<string>();
  if (!open) return null;

  async function ask() {
    setBusy("ask");
    const r = await post(`${base}/approval`);
    setBusy(null);
    setMessage(r.ok ? `Approval requested for ${(r.data?.requests ?? []).map((q) => q.environment).join(", ")}. Approvers decide it under Deployments → Approvals.` : ERRORS[r.error] ?? "The request couldn't be sent. Try again.");
    if (r.ok) router.refresh();
  }
  async function merge() {
    setBusy("merge");
    const r = await post(`${base}/merge`, { style, headSha });
    setBusy(null);
    if (r.ok) { setMessage("Merged."); router.refresh(); return; }
    setMessage(`${ERRORS[r.error] ?? "The merge didn't go through. Try again."}${r.detail ? ` (${r.detail})` : ""}`);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {needsApproval && <button type="button" disabled={busy !== null} onClick={() => void ask()} className="cockpit-btn disabled:opacity-50">{busy === "ask" ? "Asking…" : "Ask for approval"}</button>}
        {canMerge && (
          <>
            <label className="sr-only" htmlFor="merge-style">Merge style</label>
            <select id="merge-style" value={style} onChange={(e) => setStyle(e.target.value as typeof style)} className="rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100">
              <option value="squash">Squash and merge</option>
              <option value="merge">Create a merge commit</option>
              <option value="rebase">Rebase and merge</option>
            </select>
            <button type="button" disabled={busy !== null || !mergeReady} onClick={() => void merge()} className="cockpit-btn cockpit-btn-primary disabled:opacity-50" title={mergeReady ? undefined : "Available once V19's merge check passes"}>{busy === "merge" ? "Merging…" : "Merge"}</button>
          </>
        )}
      </div>
      {!canMerge && <p className="text-xs text-zinc-500">Owners, admins and operators merge.</p>}
      {message && <p role="status" className="text-xs text-zinc-200">{message}</p>}
    </div>
  );
}
