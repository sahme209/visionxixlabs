"use client";

import { useEffect, useState } from "react";

type Group = { id: string; displayName: string; memberCount: number; mappedRole: string | null };
const LABEL: Record<string, string> = { admin: "Admin", operator: "Operator", security_reviewer: "Security reviewer", finance_viewer: "Finance viewer", read_only: "Read only" };

/** Owners map identity-provider groups (pushed over SCIM) to workspace roles. Hidden until a group exists. */
export function ScimGroupsPanel() {
  const [state, setState] = useState<{ groups: Group[]; roles: string[]; canEdit: boolean } | null>(null);
  const [note, setNote] = useState("");
  useEffect(() => { void (async () => {
    try { const res = await fetch("/api/control/scim-groups", { cache: "no-store" }); const body = await res.json(); if (res.ok && body.ok) setState(body.data); } catch { /* hidden when unavailable */ }
  })(); }, []);
  if (!state || state.groups.length === 0) return null;
  async function map(group: Group, role: string | null) {
    setNote("");
    const res = await fetch("/api/control/scim-groups", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ groupId: group.id, role }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    if (res?.ok && body?.ok) {
      setState((s) => s && { ...s, groups: s.groups.map((g) => (g.id === group.id ? { ...g, mappedRole: role } : g)) });
      setNote(`Saved. ${body.data.rolesChanged} member${body.data.rolesChanged === 1 ? "" : "s"} changed role.${body.data.privilegeIncreaseHeld ? " Raising roles waits while Governance enrollment is active." : ""}`);
    } else setNote(body?.error === "workspace_owner_required" ? "Only a workspace owner can map groups." : "The mapping could not be saved. Try again.");
  }
  return (
    <section className="mt-6 rounded-xl border border-white/8 bg-[#171717] p-6" aria-labelledby="scim-groups-heading">
      <h2 id="scim-groups-heading" className="text-base font-medium">Roles from your identity provider</h2>
      <p className="mt-2 max-w-2xl text-xs leading-6 text-zinc-400">Groups your identity provider sends over SCIM. Map a group to a role and its members who already belong to this workspace get that role; someone in several mapped groups gets the highest. Mapping never adds people and never changes the owner.</p>
      <ul className="mt-4 divide-y divide-white/8 text-sm">
        {state.groups.map((g) => (
          <li key={g.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <span><span className="text-zinc-100">{g.displayName}</span> <span className="text-xs text-zinc-500">{g.memberCount} member{g.memberCount === 1 ? "" : "s"}</span></span>
            <label className="flex items-center gap-2 text-xs text-zinc-400">
              <span className="sr-only">Role for {g.displayName}</span>
              <select value={g.mappedRole ?? ""} disabled={!state.canEdit} onChange={(e) => void map(g, e.target.value || null)} className="rounded-md border border-white/10 bg-black/30 px-2 py-1 text-sm text-zinc-100">
                <option value="">Not mapped</option>
                {state.roles.map((r) => <option key={r} value={r}>{LABEL[r] ?? r}</option>)}
              </select>
            </label>
          </li>
        ))}
      </ul>
      {!state.canEdit && <p className="mt-2 text-xs text-zinc-500">Only a workspace owner can change mappings.</p>}
      {note && <p aria-live="polite" className="mt-2 text-xs text-zinc-300">{note}</p>}
    </section>
  );
}
