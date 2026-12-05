"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type Group = { slug: string; name: string; memberUserIds: string[] };
type Person = { id: string; label: string };

const ERRORS: Record<string, string> = {
  group_exists: "A group with that name already exists.",
  group_member_not_in_workspace: "Everyone in a group must be a member of this workspace.",
  workspace_owner_required_to_remove: "Only an owner can remove people from a group.",
  workspace_owner_required_to_add_yourself: "Only an owner can add you to a group of approvers.",
  workspace_owner_required: "Only an owner can delete a group.",
  group_in_use: "Environments still use this group. Choose other approvers for them first.",
  group_members_invalid: "Choose between 1 and 50 people.",
  group_slug_invalid: "Use a short name with letters and numbers.",
};

const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

/** Named approver groups, such as a change advisory board. Environments can require approval from one. */
export function ApproverGroupsPanel(props: { groups: Group[]; people: Person[]; canEdit: boolean; isOwner: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState<{ slug: string | null; name: string; members: string[] } | null>(null);
  const [message, setMessage] = useState<string>();
  const nameOf = (id: string) => props.people.find((p) => p.id === id)?.label ?? id;

  async function save() {
    if (!editing) return;
    const create = editing.slug === null;
    const res = await fetch("/api/control/approver-groups", { method: create ? "POST" : "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug: editing.slug ?? slugOf(editing.name), name: editing.name, memberUserIds: editing.members }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
    if (res?.ok && body?.ok) { setEditing(null); setMessage(undefined); router.refresh(); return; }
    setMessage(ERRORS[body?.error ?? ""] ?? "The group could not be saved. Try again.");
  }
  async function remove(slug: string) {
    const res = await fetch(`/api/control/approver-groups?slug=${encodeURIComponent(slug)}`, { method: "DELETE" }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
    if (res?.ok && body?.ok) { router.refresh(); return; }
    setMessage(ERRORS[body?.error ?? ""] ?? "The group could not be deleted. Try again.");
  }

  return (
    <div className="mt-4 space-y-3">
      {props.groups.length === 0 && <p className="cockpit-empty">No approver groups yet. Until one exists, owners and admins approve.</p>}
      {props.groups.map((g) => (
        <div key={g.slug} className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-white/8 p-3">
          <div className="min-w-0">
            <p className="text-sm">{g.name} <span className="font-mono text-[11px] text-zinc-500">{g.slug}</span></p>
            <p className="mt-1 text-xs text-zinc-400">{g.memberUserIds.map(nameOf).join(", ")}</p>
          </div>
          {props.canEdit && (
            <span className="flex gap-2">
              <button type="button" onClick={() => setEditing({ slug: g.slug, name: g.name, members: [...g.memberUserIds] })} className="rounded-md border border-white/12 px-2.5 py-1 text-xs text-zinc-200">Edit</button>
              {props.isOwner && <button type="button" onClick={() => void remove(g.slug)} className="rounded-md border border-white/12 px-2.5 py-1 text-xs text-zinc-200">Delete</button>}
            </span>
          )}
        </div>
      ))}
      {props.canEdit && !editing && <button type="button" onClick={() => setEditing({ slug: null, name: "", members: [] })} className="rounded-md border border-white/12 px-3 py-1.5 text-xs text-zinc-100">New approver group</button>}
      {editing && (
        <div className="rounded-lg border border-white/12 p-3 text-xs">
          <label className="block text-zinc-400">Name
            <input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="Change advisory board" className="mt-1 w-full rounded-md border border-white/10 bg-black/30 px-2 py-1.5 text-sm text-zinc-100" />
          </label>
          <fieldset className="mt-3"><legend className="text-zinc-400">Members</legend>
            <div className="mt-1 grid gap-1 sm:grid-cols-2">{props.people.map((p) => (
              <label key={p.id} className="flex items-center gap-2 text-zinc-200"><input type="checkbox" checked={editing.members.includes(p.id)} onChange={() => setEditing({ ...editing, members: editing.members.includes(p.id) ? editing.members.filter((m) => m !== p.id) : [...editing.members, p.id] })} />{p.label}</label>
            ))}</div>
          </fieldset>
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={!editing.name.trim() || editing.members.length === 0} onClick={() => void save()} className="rounded-md bg-zinc-100 px-3 py-1.5 text-xs font-medium text-zinc-950 disabled:opacity-50">Save group</button>
            <button type="button" onClick={() => { setEditing(null); setMessage(undefined); }} className="px-2 py-1.5 text-xs text-zinc-400">Cancel</button>
          </div>
        </div>
      )}
      {message && <p role="alert" className="text-xs text-amber-300">{message}</p>}
    </div>
  );
}
