"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

const LABEL: Record<number, string> = { 0: "No approval", 1: "1 approval", 2: "2 approvals" };
const ERRORS: Record<string, string> = {
  workspace_owner_required_to_lower: "Only an owner can lower or remove an approval rule.",
  workspace_admin_required: "Only owners and admins can change approval rules.",
  environment_not_found: "This environment no longer exists. Refresh the page.",
};

/**
 * How many owners or admins, other than the requester, must approve a release to one environment.
 * Admins can only add or raise a rule; the server enforces the same.
 */
export function EnvironmentApprovalSelect(props: { environmentId: string; environmentName: string; level: number; canEdit: boolean; isOwner: boolean; ownersAndAdmins: number }) {
  const router = useRouter();
  const [level, setLevel] = useState(props.level);
  const [state, setState] = useState<{ kind: "idle" | "busy" } | { kind: "error"; message: string }>({ kind: "idle" });
  const short = level === 0 ? 0 : Math.max(0, level + 1 - props.ownersAndAdmins);

  async function change(next: number) {
    const previous = level;
    setLevel(next); setState({ kind: "busy" });
    try {
      const res = await fetch("/api/control/environments/approvals", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ environmentId: props.environmentId, level: next }) });
      const body = await res.json().catch(() => null) as { ok?: boolean; error?: string } | null;
      // Refresh the page so warnings that depend on the rule (such as "Production without an approval rule") update.
      if (res.ok && body?.ok) { setState({ kind: "idle" }); router.refresh(); return; }
      setLevel(previous);
      setState({ kind: "error", message: ERRORS[body?.error ?? ""] ?? "The rule could not be saved. Try again." });
    } catch {
      setLevel(previous);
      setState({ kind: "error", message: "The rule could not be saved. Try again." });
    }
  }

  if (!props.canEdit) return <span className="text-[11px] text-zinc-300">{LABEL[level] ?? `${level} approvals`}</span>;
  return (
    <div className="flex flex-col items-end gap-1">
      <label className="flex items-center gap-2 text-[11px] text-zinc-400">
        <span className="sr-only">Approvals required for {props.environmentName}</span>
        <select value={level} disabled={state.kind === "busy"} onChange={(e) => void change(Number(e.target.value))} className="rounded-md border border-white/10 bg-black/30 px-2 py-1 text-xs text-zinc-100">
          {[0, 1, 2].map((option) => <option key={option} value={option} disabled={!props.isOwner && option < props.level}>{LABEL[option]}</option>)}
        </select>
      </label>
      {short > 0 && <p className="max-w-56 text-right text-[11px] leading-4 text-amber-300">The requester can&apos;t approve their own release. Invite {short} more {short === 1 ? "owner or admin" : "owners or admins"}, or releases here can&apos;t be approved.</p>}
      <span aria-live="polite">{state.kind === "error" && <span className="text-[11px] text-red-300">{state.message}</span>}</span>
    </div>
  );
}
