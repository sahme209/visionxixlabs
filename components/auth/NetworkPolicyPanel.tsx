"use client";

import { useEffect, useState } from "react";
import {
  MAX_NETWORK_ENTRIES, NETWORK_SURFACE_LABELS, networkPolicyErrorText, networkPolicySummary,
  type NetworkEntry, type NetworkPolicy, type NetworkPolicyMode, type NetworkSurface,
} from "@/lib/security/workspaceNetworkPolicyText";

interface Observation { who: string; ip: string; surface: NetworkSurface; outcome: "observed" | "blocked"; count: number; lastSeenAt: string }
interface Loaded { policy: NetworkPolicy & { updatedAt: string | null }; yourIp: string | null; canEdit: boolean; observations: Observation[] }

const MODES: Array<{ value: NetworkPolicyMode; label: string; hint: string }> = [
  { value: "off", label: "Off", hint: "Any network can open the workspace." },
  { value: "monitor", label: "Monitor", hint: "Nobody is blocked. V19 lists who connects from outside the list, so you can check it first." },
  { value: "enforce", label: "Enforce", hint: "Requests from outside the list get no access to this workspace." },
];

/** Owners limit which networks can open the workspace; admins can read the list and who it would block. */
export function NetworkPolicyPanel() {
  const [data, setData] = useState<Loaded | null>(null);
  const [mode, setMode] = useState<NetworkPolicyMode>("off");
  const [entries, setEntries] = useState<NetworkEntry[]>([]);
  const [apiKeys, setApiKeys] = useState(false);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  function apply(loaded: Loaded) {
    setData(loaded);
    setMode(loaded.policy.mode);
    setEntries(loaded.policy.entries);
    setApiKeys(loaded.policy.applyToApiKeys);
  }
  async function load() {
    try {
      const res = await fetch("/api/control/settings/network-policy", { cache: "no-store" });
      const body = await res.json();
      if (res.ok && body.ok) apply(body.data);
    } catch { /* hidden when unavailable */ }
  }
  useEffect(() => { void (async () => {
    try { const res = await fetch("/api/control/settings/network-policy", { cache: "no-store" }); const body = await res.json(); if (res.ok && body.ok) apply(body.data); } catch { /* hidden when unavailable */ }
  })(); }, []);
  if (!data) return null;
  const edit = data.canEdit;
  const yourIpListed = data.yourIp ? entries.some((e) => e.cidr === `${data.yourIp?.toLowerCase()}/${data.yourIp?.includes(":") ? 128 : 32}` || e.cidr === data.yourIp) : false;

  async function save() {
    setSaving(true); setNote("");
    const res = await fetch("/api/control/settings/network-policy", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode, entries, applyToApiKeys: apiKeys }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    setSaving(false);
    if (res?.ok && body?.ok) { setNote(mode === "enforce" ? "Saved. Requests from other networks are now refused." : "Saved."); await load(); }
    else setNote(networkPolicyErrorText(body?.error, body?.entry));
  }

  const blocked = data.observations.filter((o) => o.outcome === "blocked").length;
  return (
    <section className="mt-6 rounded-xl border border-white/8 bg-[#171717] p-6" aria-labelledby="network-policy-heading">
      <h2 id="network-policy-heading" className="text-base font-medium">Network allow list</h2>
      <p className="mt-2 max-w-2xl text-xs leading-6 text-zinc-400">Limit which networks can open this workspace, for example your office and VPN. It applies to the cockpit and the desktop app, and to API keys if you include them. Each API key&apos;s own IP list still applies on top.</p>
      <p className="mt-3 text-sm text-zinc-200">{networkPolicySummary(data.policy)}</p>
      <p className="mt-1 text-xs text-zinc-500">You&apos;re connecting from <span className="font-mono text-zinc-300">{data.yourIp ?? "an address V19 can't read"}</span>.</p>

      <fieldset className="mt-5" disabled={!edit}>
        <legend className="text-sm text-zinc-300">Mode</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          {MODES.map((m) => (
            <label key={m.value} className={`cursor-pointer rounded-lg border p-3 text-sm ${mode === m.value ? "border-white/40 bg-white/[0.06]" : "border-white/10"}`}>
              <span className="flex items-center gap-2"><input type="radio" name="network-mode" value={m.value} checked={mode === m.value} onChange={() => setMode(m.value)} />{m.label}</span>
              <span className="mt-1 block text-xs leading-5 text-zinc-400">{m.hint}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="mt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm text-zinc-300">Allowed networks <span className="text-zinc-500">({entries.length} of {MAX_NETWORK_ENTRIES})</span></h3>
          {edit && data.yourIp && !yourIpListed && (
            <button type="button" className="rounded-md border border-white/15 px-2.5 py-1 text-xs text-zinc-100 hover:bg-white/10" onClick={() => setEntries((e) => [...e, { cidr: `${(data.yourIp as string).toLowerCase()}/${(data.yourIp as string).includes(":") ? 128 : 32}`, label: "My current address" }])}>Add my current address</button>
          )}
        </div>
        <ul className="mt-2 space-y-2">
          {entries.map((e, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2">
              <input aria-label="Address or range" value={e.cidr} disabled={!edit} placeholder="203.0.113.0/24" onChange={(ev) => setEntries((all) => all.map((x, j) => j === i ? { ...x, cidr: ev.target.value } : x))} className="w-56 rounded-md border border-white/10 bg-black/30 px-2 py-1 font-mono text-xs text-zinc-100" />
              <input aria-label="Label" value={e.label} disabled={!edit} placeholder="Office, VPN…" maxLength={60} onChange={(ev) => setEntries((all) => all.map((x, j) => j === i ? { ...x, label: ev.target.value } : x))} className="min-w-0 flex-1 rounded-md border border-white/10 bg-black/30 px-2 py-1 text-xs text-zinc-100" />
              {edit && <button type="button" aria-label={`Remove ${e.cidr || "entry"}`} className="rounded-md px-2 py-1 text-xs text-zinc-400 hover:bg-white/10 hover:text-zinc-100" onClick={() => setEntries((all) => all.filter((_, j) => j !== i))}>Remove</button>}
            </li>
          ))}
        </ul>
        {edit && entries.length < MAX_NETWORK_ENTRIES && (
          <button type="button" className="mt-2 rounded-md px-2 py-1 text-xs text-zinc-300 hover:bg-white/10" onClick={() => setEntries((e) => [...e, { cidr: "", label: "" }])}>+ Add a network</button>
        )}
      </div>

      <label className="mt-4 flex items-start gap-3 text-sm">
        <input type="checkbox" className="mt-1" checked={apiKeys} disabled={!edit} onChange={(e) => setApiKeys(e.target.checked)} />
        <span className="text-zinc-300">Include API keys<span className="block text-xs leading-5 text-zinc-500">CI runners, SCIM from your identity provider and other automation must then call from a listed network too. Check the list below in monitor mode first.</span></span>
      </label>

      {edit ? (
        <div className="mt-5 flex items-center gap-3">
          <button type="button" disabled={saving} onClick={() => void save()} className="rounded-md bg-white px-4 py-1.5 text-sm font-medium text-black hover:bg-zinc-200 disabled:opacity-60">{saving ? "Saving…" : "Save network allow list"}</button>
          {note && <p aria-live="polite" className="text-xs text-zinc-300">{note}</p>}
        </div>
      ) : <p className="mt-4 text-xs text-zinc-500">Only a workspace owner can change this.</p>}

      <div className="mt-6 border-t border-white/8 pt-5">
        <h3 className="text-sm text-zinc-300">Outside the list in the last 7 days</h3>
        {data.observations.length === 0 ? (
          <p className="mt-2 text-xs text-zinc-500">{data.policy.mode === "off" ? "Turn on monitor to see who would be blocked." : "No requests from outside the list."}</p>
        ) : (
          <>
            {blocked > 0 && <p className="mt-1 text-xs text-zinc-400">{blocked} blocked. Each refusal is in the audit log.</p>}
            <table className="mt-3 w-full text-left text-xs">
              <thead className="text-zinc-500"><tr><th className="py-1 font-normal">Who</th><th className="py-1 font-normal">Address</th><th className="py-1 font-normal">Where</th><th className="py-1 font-normal">Result</th><th className="py-1 text-right font-normal">Last seen</th></tr></thead>
              <tbody className="divide-y divide-white/5 text-zinc-300">
                {data.observations.map((o, i) => (
                  <tr key={i}>
                    <td className="py-1.5 pr-2 break-all">{o.who}</td>
                    <td className="py-1.5 pr-2 font-mono">{o.ip}</td>
                    <td className="py-1.5 pr-2">{NETWORK_SURFACE_LABELS[o.surface] ?? o.surface}</td>
                    <td className="py-1.5 pr-2">{o.outcome === "blocked" ? "Blocked" : "Would be blocked"}</td>
                    <td className="py-1.5 text-right text-zinc-400">{new Date(o.lastSeenAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </section>
  );
}
