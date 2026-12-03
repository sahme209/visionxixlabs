"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

const LEVELS = [0, 1, 2, 3, 4, 5];
const LABEL = (n: number) => (n === 0 ? "No approval" : n === 1 ? "1 approval" : `${n} approvals`);
const ERRORS: Record<string, string> = {
  workspace_owner_required_to_lower: "Only an owner can lower or remove an approval rule.",
  workspace_admin_required: "Only owners and admins can change approval rules.",
  environment_not_found: "This environment no longer exists. Refresh the page.",
  workspace_owner_required_to_change_approvers: "Only an owner can change who may approve.",
  group_not_found: "That approver group no longer exists. Refresh the page.",
};

/**
 * How many owners or admins, other than the requester, must approve a release to one environment.
 * Admins can only add or raise a rule; the server enforces the same.
 */
export function EnvironmentApprovalSelect(props: { environmentId: string; environmentName: string; level: number; canEdit: boolean; isOwner: boolean; ownersAndAdmins: number; groups?: Array<{ slug: string; name: string; size: number }>; group?: string | null }) {
  const router = useRouter();
  const [level, setLevel] = useState(props.level);
  const [group, setGroup] = useState<string | null>(props.group ?? null);
  const [state, setState] = useState<{ kind: "idle" | "busy" } | { kind: "error"; message: string }>({ kind: "idle" });
  const groupInfo = group ? props.groups?.find((g) => g.slug === group) : undefined;
  // The requester can't approve, so a rule needs one more eligible person than its count.
  const pool = groupInfo ? groupInfo.size : props.ownersAndAdmins;
  // Too few approvers for anyone (short), or only for releases requested by someone in the pool (requester can't approve their own).
  const short = level === 0 ? 0 : Math.max(0, level - pool);
  const shortForMembers = level === 0 || short > 0 ? 0 : Math.max(0, level + 1 - pool);

  async function change(next: number, nextGroup: string | null = group) {
    const previous = level, previousGroup = group;
    setLevel(next); setGroup(nextGroup); setState({ kind: "busy" });
    try {
      const res = await fetch("/api/control/environments/approvals", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ environmentId: props.environmentId, level: next, ...(nextGroup !== previousGroup ? { approverGroup: nextGroup } : {}) }) });
      const body = await res.json().catch(() => null) as { ok?: boolean; error?: string } | null;
      // Refresh the page so warnings that depend on the rule (such as "Production without an approval rule") update.
      if (res.ok && body?.ok) { setState({ kind: "idle" }); router.refresh(); return; }
      setLevel(previous); setGroup(previousGroup);
      setState({ kind: "error", message: ERRORS[body?.error ?? ""] ?? "The rule could not be saved. Try again." });
    } catch {
      setLevel(previous); setGroup(previousGroup);
      setState({ kind: "error", message: "The rule could not be saved. Try again." });
    }
  }

  if (!props.canEdit) return <span className="text-[11px] text-zinc-300">{LABEL(level)}{groupInfo ? ` from ${groupInfo.name}` : ""}</span>;
  return (
    <div className="flex flex-col items-end gap-1">
      <label className="flex items-center gap-2 text-[11px] text-zinc-400">
        <span className="sr-only">Approvals required for {props.environmentName}</span>
        <select value={level} disabled={state.kind === "busy"} onChange={(e) => void change(Number(e.target.value))} className="rounded-md border border-white/10 bg-black/30 px-2 py-1 text-xs text-zinc-100">
          {LEVELS.map((option) => <option key={option} value={option} disabled={!props.isOwner && option < props.level}>{LABEL(option)}</option>)}
        </select>
      </label>
      {(props.groups?.length ?? 0) > 0 && (
        <label className="flex items-center gap-2 text-[11px] text-zinc-400">
          <span className="sr-only">Who may approve for {props.environmentName}</span>
          <select value={group ?? ""} disabled={state.kind === "busy" || !props.isOwner} onChange={(e) => void change(level, e.target.value || null)} className="rounded-md border border-white/10 bg-black/30 px-2 py-1 text-xs text-zinc-100">
            <option value="">Owners and admins</option>
            {props.groups!.map((g) => <option key={g.slug} value={g.slug}>{g.name}</option>)}
          </select>
        </label>
      )}
      {short > 0 && <p className="max-w-56 text-right text-[11px] leading-4 text-amber-300">{groupInfo ? <>Add {short} more {short === 1 ? "person" : "people"} to {groupInfo.name}</> : <>Invite {short} more {short === 1 ? "owner or admin" : "owners or admins"}</>}, or releases here can&apos;t be approved.</p>}
      {shortForMembers > 0 && <p className="max-w-56 text-right text-[11px] leading-4 text-zinc-400">People can&apos;t approve their own release, so when someone {groupInfo ? <>in {groupInfo.name}</> : <>who is an owner or admin</>} deploys here, {shortForMembers} more {shortForMembers === 1 ? "approver is" : "approvers are"} needed than {groupInfo ? "the group" : "the workspace"} has.</p>}
      <span aria-live="polite">{state.kind === "error" && <span className="text-[11px] text-red-300">{state.message}</span>}</span>
    </div>
  );
}
