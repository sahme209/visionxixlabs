"use client";

import { useCallback, useEffect, useState } from "react";
import { SERVICE_ACCOUNT_ERROR_TEXT, SERVICE_ACCOUNT_ROLES, SERVICE_ROLE_LABEL, type ServiceAccountRole } from "@/lib/iam/serviceAccounts";

type Account = { id: string; name: string; role: string; createdBy: string; createdAt: string; activeKeys: number };

/** Service accounts: named identities that own API keys, so a pipeline's keys outlive the person who made them. */
export function ServiceAccounts() {
  const [accounts, setAccounts] = useState<Account[] | null | "unavailable">(null);
  const [name, setName] = useState(""); const [role, setRole] = useState<ServiceAccountRole>("operator");
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/control/service-accounts").then((x) => x.json()).catch(() => null);
    setAccounts(r?.ok ? r.serviceAccounts : "unavailable");
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function create() {
    setBusy(true); setError(null);
    const r = await fetch("/api/control/service-accounts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, role }) }).then((x) => x.json()).catch(() => null);
    if (r?.ok) { setName(""); await load(); } else setError(SERVICE_ACCOUNT_ERROR_TEXT[r?.error] ?? "The service account wasn't made. Nothing changed; try again shortly.");
    setBusy(false);
  }
  async function disable(a: Account) {
    if (!window.confirm(`Switch off "${a.name}"? Its ${a.activeKeys} active key${a.activeKeys === 1 ? "" : "s"} stop working at once. This can't be undone.`)) return;
    setBusy(true); setError(null);
    const r = await fetch(`/api/control/service-accounts?id=${encodeURIComponent(a.id)}`, { method: "DELETE" }).then((x) => x.json()).catch(() => null);
    if (!r?.ok) setError(`${a.name} wasn't switched off, so its keys still work.`);
    await load(); setBusy(false);
  }

  return (
    <section aria-labelledby="service-accounts-heading" className="mt-8">
      <h2 id="service-accounts-heading" className="text-base font-semibold text-zinc-100">Service accounts</h2>
      <p className="mt-1 max-w-2xl text-[13px] leading-5 text-zinc-400">A service account owns keys for a pipeline or tool instead of a person, so the keys keep working when the person who made them leaves. It has its own role (never owner or admin), can never sign in, and its keys deploy and approve as that role. Choose it under "Belongs to" when you make a key. Switching it off revokes all its keys.</p>
      {accounts === "unavailable" && <p role="alert" className="cockpit-notice mt-3">Service accounts couldn't be loaded right now.</p>}
      {Array.isArray(accounts) && accounts.length > 0 && <ul className="mt-3 divide-y divide-white/5 rounded-md border border-white/10">
        {accounts.map((a) => <li key={a.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
          <div><p className="text-zinc-100">{a.name}</p><p className="text-xs text-zinc-500">{SERVICE_ROLE_LABEL[a.role as ServiceAccountRole] ?? a.role} · {a.activeKeys} active key{a.activeKeys === 1 ? "" : "s"} · made by {a.createdBy} on {a.createdAt.slice(0, 10)}</p></div>
          <button type="button" disabled={busy} onClick={() => void disable(a)} className="cockpit-btn cockpit-btn-sm">Switch off</button>
        </li>)}
      </ul>}
      <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <div><label htmlFor="sa-name" className="block text-xs text-zinc-400">Name</label><input id="sa-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="release-pipeline" className="mt-1 w-56 rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm" /></div>
        <div><label htmlFor="sa-role" className="block text-xs text-zinc-400">Role</label><select id="sa-role" value={role} onChange={(e) => setRole(e.target.value as ServiceAccountRole)} className="mt-1 rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm">{SERVICE_ACCOUNT_ROLES.map((r) => <option key={r} value={r}>{SERVICE_ROLE_LABEL[r]}</option>)}</select></div>
        <button type="submit" disabled={busy || name.trim().length < 3} className="cockpit-btn cockpit-btn-primary disabled:opacity-50">Make service account</button>
      </form>
      {error && <p role="alert" className="mt-2 text-xs text-zinc-200">{error}</p>}
    </section>
  );
}
