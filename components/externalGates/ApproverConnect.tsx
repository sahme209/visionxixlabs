"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";

const ERRORS: Record<string, string> = {
  invalid_gitlab_address: "Enter the https address, such as https://gitlab.com.",
  invalid_address: "Enter the https address.",
  invalid_token: "Paste the approver account's key or token.",
  invalid_account_id: "Enter your Harness account ID (Account settings → Overview).",
  token_rejected: "That key was refused. Check it hasn't expired and belongs to the approver account.",
  unreachable: "V19 couldn't reach that address.",
  account_unreadable: "V19 couldn't read who that key belongs to.",
  address_private_ip_blocked: "That address points to a private network, which V19 can't reach.",
  address_localhost_blocked: "That address points to this machine, which V19 can't use.",
  address_host_unresolvable: "That address doesn't resolve.",
  gitlab_token_rejected: "GitLab refused that token. Check it hasn't expired and has the api scope.",
  gitlab_unreachable: "V19 couldn't reach that GitLab address.",
  gitlab_address_private_ip_blocked: "That address points to a private network, which V19 can't reach.",
  gitlab_address_localhost_blocked: "That address points to this machine, which V19 can't use.",
  gitlab_address_host_unresolvable: "That address doesn't resolve.",
};

export type ApproverProvider = "gitlab" | "harness" | "octopus";
const NAME: Record<ApproverProvider, string> = { gitlab: "GitLab", harness: "Harness", octopus: "Octopus Deploy" };
const DEFAULT_URL: Record<ApproverProvider, string> = { gitlab: "https://gitlab.com", harness: "https://app.harness.io", octopus: "https://" };
const TOKEN_HINT: Record<ApproverProvider, string> = { gitlab: "Approver user's access token (api)", harness: "Service account API key", octopus: "Service account API key" };

/** Connect (or replace) the account V19 approves deployments as; owners and admins only (the server checks). */
export function ApproverConnect({ provider, connections }: { provider: ApproverProvider; connections: Array<{ id: string; baseUrl: string; accountName: string }> }) {
  const router = useRouter();
  const [baseUrl, setBaseUrl] = useState(DEFAULT_URL[provider]); const [token, setToken] = useState(""); const [account, setAccount] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  async function send(method: "POST" | "DELETE", id?: string) {
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/dashboard/external-gates/${provider}${id ? `?id=${encodeURIComponent(id)}` : ""}`, { method, headers: { "content-type": "application/json" }, ...(method === "POST" ? { body: JSON.stringify({ baseUrl, token, ...(provider === "harness" ? { account } : {}) }) } : {}) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.ok) setError(res.status === 403 ? "Only workspace owners and admins can change this." : ERRORS[body.error] ?? "That didn't save. Try again.");
      else { setToken(""); router.refresh(); }
    } finally { setBusy(false); }
  }
  return (
    <div className="mt-3 space-y-2">
      {connections.length > 0 && <ul aria-label={`${NAME[provider]} approver connections`} className="space-y-1.5 text-sm">{connections.map((c) => (
        <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/8 px-3 py-2">
          <span className="min-w-0 break-all text-zinc-200">{c.baseUrl} <span className="text-zinc-400">as {c.accountName}</span></span>
          <button type="button" disabled={busy} onClick={() => void send("DELETE", c.id)} className="rounded-lg border border-white/15 px-2.5 py-1 text-xs text-zinc-300 disabled:opacity-50">Disconnect</button>
        </li>))}</ul>}
      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); void send("POST"); }}>
        <label className="sr-only" htmlFor={`${provider}-gate-url`}>{NAME[provider]} address</label>
        <input id={`${provider}-gate-url`} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} className="min-w-[180px] flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-sm" />
        {provider === "harness" && <><label className="sr-only" htmlFor="harness-gate-account">Harness account ID</label>
        <input id="harness-gate-account" value={account} onChange={(e) => setAccount(e.target.value)} placeholder="Account ID" className="min-w-[140px] rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-sm" /></>}
        <label className="sr-only" htmlFor={`${provider}-gate-token`}>{TOKEN_HINT[provider]}</label>
        <input id={`${provider}-gate-token`} type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder={TOKEN_HINT[provider]} className="min-w-[220px] flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-sm" />
        <button type="submit" disabled={busy || !token} className="rounded-lg bg-zinc-100 px-3 py-1.5 text-sm font-medium text-zinc-950 disabled:opacity-50">Connect {NAME[provider]}</button>
      </form>
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    </div>
  );
}
