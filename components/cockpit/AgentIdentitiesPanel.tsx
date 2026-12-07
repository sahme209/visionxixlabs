"use client";

import { useCallback, useEffect, useState } from "react";

type Kind = "login" | "branch_prefix" | "email" | "trailer";
type Identity = { kind: Kind; value: string; vendor: string };
type Custom = Identity & { id: string };
type Data = { canManage: boolean; builtIn: Identity[]; custom: Custom[] };

const KIND_LABEL: Record<Kind, string> = { login: "Account (opens PRs or commits)", branch_prefix: "Branch prefix", email: "Commit email", trailer: "Text in commit or PR" };
const PLACEHOLDER: Record<Kind, string> = { login: "acme-agent[bot]", branch_prefix: "agent/", email: "agent@acme.com", trailer: "Generated-by: acme-agent" };
const ERRORS: Record<string, string> = {
  invalid_agent_identity: "Enter at least 3 characters and a vendor name. A branch prefix must end with /.",
  agent_identity_built_in: "V19 already recognises that one.",
  agent_identity_exists: "That identity is already on the list.",
  agent_identity_limit: "A workspace can add up to 200 identities.",
  governance_configuration_mutation_unavailable: "Governance is enrolled, so identities can't be removed right now.",
  workspace_admin_required: "Only owners and admins change this list.",
};

/** The marks V19 uses to tell that an AI coding agent worked on a change, plus the workspace's own. */
export function AgentIdentitiesPanel() {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState<Identity>({ kind: "login", value: "", vendor: "" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();

  const load = useCallback(async () => {
    const res = await fetch("/api/control/agent-identities", { cache: "no-store" }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; data?: Data } | null : null;
    if (res?.ok && body?.ok && body.data) { setData(body.data); setFailed(false); } else setFailed(true);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function add() {
    setBusy(true);
    const res = await fetch("/api/control/agent-identities", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(draft) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
    setBusy(false);
    if (res?.ok && body?.ok) { setDraft({ kind: draft.kind, value: "", vendor: "" }); setMessage(undefined); await load(); return; }
    setMessage(ERRORS[body?.error ?? ""] ?? "The identity couldn't be saved. Try again.");
  }
  async function remove(id: string) {
    setBusy(true);
    const res = await fetch(`/api/control/agent-identities?id=${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
    setBusy(false);
    if (res?.ok && body?.ok) { setMessage(undefined); await load(); return; }
    setMessage(ERRORS[body?.error ?? ""] ?? "The identity couldn't be removed. Try again.");
  }

  if (failed) return <div role="alert" className="cockpit-notice mt-3"><p>The AI agent list could not be read.</p><button type="button" onClick={() => void load()} className="cockpit-btn cockpit-btn-sm">Try again</button></div>;
  if (!data) return <p role="status" className="cockpit-loading mt-3" aria-live="polite">Loading AI agent identities…</p>;

  const vendors = [...new Set(data.builtIn.map((b) => b.vendor))];
  return (
    <div className="mt-4 space-y-3" aria-label="AI coding agents">
      <p className="text-xs text-zinc-400">
        A deploy rule with <span className="text-zinc-200">AI agent changes</span> ticked asks for an approval from someone who didn&apos;t direct or write the change whenever one of these marks appears on its pull request, branch or commits. V19 recognises {vendors.join(", ")}. Add the accounts, branch prefixes, emails or text your own agents use.
      </p>
      <details className="rounded-lg border border-white/8 p-3 text-xs text-zinc-300">
        <summary className="cursor-pointer text-zinc-200">Marks V19 recognises ({data.builtIn.length})</summary>
        <ul className="mt-2 space-y-1">{data.builtIn.map((b) => <li key={`${b.kind}:${b.value}`}><span className="text-zinc-400">{KIND_LABEL[b.kind]}:</span> <span className="font-mono">{b.value}</span> · {b.vendor}</li>)}</ul>
      </details>
      {data.custom.length > 0 && (
        <ul className="space-y-2" aria-label="Identities this workspace added">
          {data.custom.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/8 p-3 text-sm">
              <span><span className="text-xs text-zinc-400">{KIND_LABEL[c.kind]}:</span> <span className="font-mono">{c.value}</span> · {c.vendor}</span>
              {data.canManage && <button type="button" disabled={busy} onClick={() => void remove(c.id)} aria-label={`Remove ${c.value}`} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">Remove</button>}
            </li>
          ))}
        </ul>
      )}
      {data.canManage ? (
        <form onSubmit={(e) => { e.preventDefault(); void add(); }} aria-label="Add an AI agent identity" className="grid gap-3 rounded-lg border border-white/10 bg-[#111111] p-4 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
          <label className="text-xs text-zinc-400">Kind
            <select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as Kind })} className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100">
              {(Object.keys(KIND_LABEL) as Kind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select></label>
          <label className="text-xs text-zinc-400">Value
            <input required value={draft.value} onChange={(e) => setDraft({ ...draft, value: e.target.value })} placeholder={PLACEHOLDER[draft.kind]} className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 font-mono text-sm text-zinc-100" /></label>
          <label className="text-xs text-zinc-400">Agent or vendor
            <input required value={draft.vendor} onChange={(e) => setDraft({ ...draft, vendor: e.target.value })} placeholder="Acme internal agent" className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100" /></label>
          <button type="submit" disabled={busy} className="cockpit-btn cockpit-btn-primary disabled:opacity-50">Add</button>
        </form>
      ) : <p className="text-xs text-zinc-500">Owners and admins add identities.</p>}
      {message && <p role="alert" className="text-xs text-zinc-200">{message}</p>}
    </div>
  );
}
