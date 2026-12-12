"use client";
import { useCallback, useEffect, useState } from "react";
import { CAPABILITY_CATALOG, type CatalogCapability } from "@/lib/desktop/customRoleCapabilities";
import { ENVIRONMENT_SCOPE_ERRORS, scopeSentence, staleScopeIds } from "@/lib/iam/environmentScope";

interface Role { id: string; name: string; description: string; removedCapabilities: string[]; /** null = every environment; undefined = not readable right now */ environmentIds?: string[] | null }
interface Env { id: string; name: string; tier: string }
interface Member { userId: string; email: string; role: string }
const ASSIGNABLE = new Set(["operator", "security_reviewer", "finance_viewer", "read_only"]);
const ERRORS: Record<string, string> = {
  name_invalid: "Give the role a name of up to 60 characters.", nothing_removed: "Remove at least one capability or limit the environments; otherwise use the built-in role.",
  environments_invalid: ENVIRONMENT_SCOPE_ERRORS.environments_invalid, role_scope_unavailable: "The role's environments couldn't be saved. Try again; nothing else changed.",
  role_name_taken: "A role with that name already exists.", role_limit_reached: "This workspace has 25 custom roles, the most allowed.",
  role_not_assignable_to_owner_or_admin: "Owners and admins keep their full role; custom roles apply to operators, security reviewers, finance viewers and read-only members.",
  workspace_admin_required: "Only owners and admins can change roles.",
};

/**
 * Custom roles: a built-in role with capabilities removed and, optionally, limited to chosen environments.
 * They can only take away, never add, and apply to operators, security reviewers, finance viewers and read-only members.
 */
export function CustomRolesPanel({ members }: { members: Member[] }) {
  const [data, setData] = useState<{ canEdit: boolean; roles: Role[]; members: Array<{ userId: string; role: string; customRoleId: string | null }>; environments?: Env[]; scopesReadable?: boolean } | "error" | null>(null);
  const empty = { name: "", description: "", removed: new Set<CatalogCapability>(), limited: false, envs: new Set<string>() };
  const [draft, setDraft] = useState<{ id?: string; name: string; description: string; removed: Set<CatalogCapability>; limited: boolean; envs: Set<string> }>(empty);
  const [message, setMessage] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { const r = await fetch("/api/control/roles", { cache: "no-store" }); const b = await r.json(); setData(r.ok && b.ok ? b.data : "error"); } catch { setData("error"); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function send(method: string, url: string, payload: unknown, done: string) {
    setBusy(true); setMessage(null);
    try {
      const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const b = await r.json().catch(() => null) as { ok?: boolean; error?: string } | null;
      if (r.ok && b?.ok) { setMessage({ tone: "ok", text: done }); await load(); return true; }
      setMessage({ tone: "warn", text: ERRORS[b?.error ?? ""] ?? "That could not be saved. Try again." }); return false;
    } catch { setMessage({ tone: "warn", text: "The request could not be reached. Try again." }); return false; }
    finally { setBusy(false); }
  }
  if (data === null) return <p role="status" className="cockpit-loading">Loading custom roles…</p>;
  if (data === "error") return <div role="alert" className="cockpit-notice"><p>Custom roles could not be loaded.</p><button type="button" onClick={() => void load()} className="cockpit-btn cockpit-btn-sm">Try again</button></div>;
  const assignment = new Map(data.members.map((m) => [m.userId, m.customRoleId]));
  const environments = data.environments ?? [];
  const envNames = Object.fromEntries(environments.map((e) => [e.id, e.name]));
  const scopesReadable = data.scopesReadable !== false;
  const input = "mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100";
  return (
    <div className="space-y-4">
      <p className="text-xs leading-5 text-zinc-400">A custom role starts from a member&apos;s built-in role and removes capabilities from it, and can limit which environments its members deploy to, roll back and approve for. It never adds any. Owners and admins keep their full role. Changes apply to the member&apos;s next request.</p>
      {data.roles.length === 0 ? <p className="cockpit-empty-line">No custom roles yet.</p> : (
        <ul className="divide-y divide-white/[0.07] rounded-xl border border-white/8">{data.roles.map((r) => (
          <li key={r.id} className="flex flex-wrap items-start gap-3 p-4">
            <div className="min-w-0 flex-1"><p className="text-sm text-zinc-100">{r.name}</p>{r.description && <p className="text-xs text-zinc-400">{r.description}</p>}<p className="mt-1 text-xs text-zinc-400">Removes: {r.removedCapabilities.length ? r.removedCapabilities.map((c) => CAPABILITY_CATALOG.find((x) => x.id === c)?.label ?? c).join(", ") : "nothing"}</p><p className="text-xs text-zinc-400">Environments: {r.environmentIds === undefined ? "Not known right now" : scopeSentence(r.environmentIds, envNames)}</p></div>
            {data.canEdit && <div className="flex gap-3 text-xs"><button type="button" onClick={() => setDraft({ id: r.id, name: r.name, description: r.description, removed: new Set(r.removedCapabilities as CatalogCapability[]), limited: Boolean(r.environmentIds?.length), envs: new Set((r.environmentIds ?? []).filter((id) => id in envNames)) })} className="text-zinc-200 underline underline-offset-2">Edit</button><button type="button" disabled={busy} aria-label={`Delete ${r.name}`} onClick={() => void send("DELETE", "/api/control/roles", { id: r.id }, `Deleted ${r.name}. Members who had it are back on their built-in role.`)} className="text-zinc-400 underline underline-offset-2">Delete</button></div>}
          </li>))}</ul>)}
      {data.canEdit && (
        <form className="rounded-xl border border-white/8 p-4" onSubmit={(e) => { e.preventDefault(); if (draft.limited && draft.envs.size === 0) { setMessage({ tone: "warn", text: "Pick at least one environment, or choose every environment." }); return; } const payload = { ...(draft.id ? { id: draft.id } : {}), name: draft.name, description: draft.description, removedCapabilities: [...draft.removed], ...(scopesReadable ? { environmentIds: draft.limited ? [...draft.envs] : [] } : {}) }; void send(draft.id ? "PATCH" : "POST", "/api/control/roles", payload, draft.id ? "Role updated." : "Role created.").then((ok) => { if (ok) setDraft(empty); }); }}>
          <h3 className="text-sm font-medium text-zinc-100">{draft.id ? `Edit ${draft.name}` : "New custom role"}</h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-xs text-zinc-400">Name<input value={draft.name} maxLength={60} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Release operator, no production bypass" className={input} /></label>
            <label className="text-xs text-zinc-400">Description<input value={draft.description} maxLength={300} onChange={(e) => setDraft({ ...draft, description: e.target.value })} className={input} /></label>
          </div>
          <fieldset className="mt-3"><legend className="text-xs text-zinc-400">Remove these capabilities</legend>
            <ul className="mt-2 grid gap-2 sm:grid-cols-2">{CAPABILITY_CATALOG.map((c) => <li key={c.id}><label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={draft.removed.has(c.id)} onChange={(e) => { const next = new Set(draft.removed); if (e.target.checked) next.add(c.id); else next.delete(c.id); setDraft({ ...draft, removed: next }); }} className="mt-0.5" /><span><span className="block text-zinc-100">{c.label}</span><span className="block text-zinc-500">{c.help}</span></span></label></li>)}</ul>
          </fieldset>
          <fieldset className="mt-3"><legend className="text-xs text-zinc-400">Environments its members can deploy to, roll back and approve for</legend>
            {!scopesReadable ? <p className="mt-2 text-xs text-zinc-400">Which environments roles cover couldn&apos;t be read right now, so saving keeps them as they are.</p> : (<>
              <div className="mt-2 flex flex-wrap gap-4 text-xs text-zinc-200">
                <label className="flex items-center gap-2"><input type="radio" name="role-env-scope" checked={!draft.limited} onChange={() => setDraft({ ...draft, limited: false })} />Every environment</label>
                <label className="flex items-center gap-2"><input type="radio" name="role-env-scope" checked={draft.limited} onChange={() => setDraft({ ...draft, limited: true })} />Only these</label>
              </div>
              {draft.limited && (environments.length === 0 ? <p className="mt-2 text-xs text-zinc-400">This workspace has no environments yet.</p> : (
                <ul className="mt-2 grid gap-2 sm:grid-cols-3">{environments.map((e) => <li key={e.id}><label className="flex items-center gap-2 text-xs text-zinc-200"><input type="checkbox" checked={draft.envs.has(e.id)} onChange={(ev) => { const next = new Set(draft.envs); if (ev.target.checked) next.add(e.id); else next.delete(e.id); setDraft({ ...draft, envs: next }); }} />{e.name}<span className="text-zinc-500">{e.tier}</span></label></li>)}</ul>))}
              {draft.limited && <p className="mt-2 text-xs text-zinc-500">Environments added later aren&apos;t covered until you add them here.</p>}
              {draft.id && staleScopeIds(data.roles.find((r) => r.id === draft.id)?.environmentIds ?? null, environments.map((e) => e.id)).length > 0 && <p className="mt-2 text-xs text-zinc-400">Some environments this role named were removed; saving drops them.</p>}
            </>)}
          </fieldset>
          <div className="mt-3 flex gap-3"><button type="submit" disabled={busy} className="cockpit-btn cockpit-btn-primary disabled:opacity-50">{draft.id ? "Save role" : "Create role"}</button>{draft.id && <button type="button" onClick={() => setDraft(empty)} className="text-sm text-zinc-300">Cancel</button>}</div>
        </form>)}
      {data.roles.length > 0 && (
        <div>
          <h3 className="text-sm font-medium text-zinc-100">Assign to members</h3>
          <ul className="mt-2 space-y-1.5">{members.filter((m) => ASSIGNABLE.has(m.role)).map((m) => (
            <li key={m.userId} className="flex flex-wrap items-center gap-3 text-xs"><span className="min-w-0 flex-1 truncate text-zinc-200">{m.email} <span className="text-zinc-500">· {m.role.replaceAll("_", " ")}</span></span>
              <label className="sr-only" htmlFor={`custom-role-${m.userId}`}>Custom role for {m.email}</label>
              <select id={`custom-role-${m.userId}`} disabled={!data.canEdit || busy} value={assignment.get(m.userId) ?? ""} onChange={(e) => void send("POST", "/api/control/roles/assign", { userId: m.userId, customRoleId: e.target.value || null }, `Updated ${m.email}.`)} className="rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-xs text-zinc-100"><option value="">Built-in role only</option>{data.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
            </li>))}</ul>
          {members.every((m) => !ASSIGNABLE.has(m.role)) && <p className="cockpit-empty-line">No members with a role that custom roles apply to.</p>}
        </div>)}
      <p aria-live="polite" className={`text-sm ${message?.tone === "warn" ? "text-amber-300" : "text-zinc-300"}`}>{message?.text ?? ""}</p>
    </div>
  );
}
