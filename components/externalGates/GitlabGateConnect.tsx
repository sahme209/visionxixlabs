"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";

const ERRORS: Record<string, string> = {
  invalid_gitlab_address: "Enter the https address of your GitLab, such as https://gitlab.com.",
  invalid_token: "Paste the approver user's access token.",
  gitlab_token_rejected: "GitLab refused that token. Check it hasn't expired and has the api scope.",
  gitlab_unreachable: "V19 couldn't reach that GitLab address.",
  gitlab_address_private_ip_blocked: "That address points to a private network, which V19 can't reach.",
  gitlab_address_localhost_blocked: "That address points to this machine, which V19 can't use.",
  gitlab_address_host_unresolvable: "That address doesn't resolve.",
};

/** Connect (or replace) the GitLab user V19 approves deployments as; owners and admins only (the server checks). */
export function GitlabGateConnect({ connections }: { connections: Array<{ id: string; baseUrl: string; accountName: string }> }) {
  const router = useRouter();
  const [baseUrl, setBaseUrl] = useState("https://gitlab.com"); const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  async function send(method: "POST" | "DELETE", id?: string) {
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/dashboard/external-gates/gitlab${id ? `?id=${encodeURIComponent(id)}` : ""}`, { method, headers: { "content-type": "application/json" }, ...(method === "POST" ? { body: JSON.stringify({ baseUrl, token }) } : {}) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.ok) setError(res.status === 403 ? "Only workspace owners and admins can change this." : ERRORS[body.error] ?? "That didn't save. Try again.");
      else { setToken(""); router.refresh(); }
    } finally { setBusy(false); }
  }
  return (
    <div className="mt-3 space-y-2">
      {connections.length > 0 && <ul aria-label="GitLab approver connections" className="space-y-1.5 text-sm">{connections.map((c) => (
        <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/8 px-3 py-2">
          <span className="min-w-0 break-all text-zinc-200">{c.baseUrl} <span className="text-zinc-400">as {c.accountName}</span></span>
          <button type="button" disabled={busy} onClick={() => void send("DELETE", c.id)} className="rounded-lg border border-white/15 px-2.5 py-1 text-xs text-zinc-300 disabled:opacity-50">Disconnect</button>
        </li>))}</ul>}
      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); void send("POST"); }}>
        <label className="sr-only" htmlFor="gitlab-gate-url">GitLab address</label>
        <input id="gitlab-gate-url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} className="min-w-[180px] flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-sm" />
        <label className="sr-only" htmlFor="gitlab-gate-token">Approver user access token</label>
        <input id="gitlab-gate-token" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Approver user's access token (api)" className="min-w-[220px] flex-1 rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-sm" />
        <button type="submit" disabled={busy || !token} className="rounded-lg bg-zinc-100 px-3 py-1.5 text-sm font-medium text-zinc-950 disabled:opacity-50">Connect GitLab</button>
      </form>
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    </div>
  );
}
