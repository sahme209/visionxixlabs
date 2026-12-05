"use client";

import { useEffect, useState, type FormEvent } from "react";
import { SetupAssist } from "@/components/cockpit/SetupAssist";

/**
 * Workspace connection to a self-hosted Forgejo / Gitea server.
 * The token is sent once, validated on the server and stored encrypted; it is
 * never read back into the browser.
 */

const endpoint = "/api/dashboard/forgejo-connection";
const actionClass = "rounded-md border border-white/15 bg-white/5 px-3 py-1.5 text-[12px] text-zinc-100 hover:bg-white/10 disabled:opacity-50";
const fieldClass = "mt-1 w-full rounded-md border border-white/15 bg-zinc-950 px-3 py-2 text-[13px] text-zinc-100";

interface Status {
  connected: boolean;
  status: "not_connected" | "active" | "needs_attention" | "revoked";
  baseUrl: string | null;
  flavor: "forgejo" | "gitea" | null;
  version: string | null;
  login: string | null;
  lastValidatedAt: string | null;
}

interface StandbyCopy {
  fullName: string;
  htmlUrl: string;
  originalUrl: string | null;
  state: "fresh" | "late" | "stale" | "refresh_off" | "never_synced";
  summary: string;
}

const STATE_TONE: Record<StandbyCopy["state"], string> = {
  fresh: "text-emerald-300",
  late: "text-amber-300",
  stale: "text-rose-300",
  refresh_off: "text-amber-300",
  never_synced: "text-zinc-400",
};

/**
 * Pull mirrors on the connected server. A standby copy is a full copy of a
 * repository that lives elsewhere (usually GitHub), kept so work can continue
 * if that host is down or the account is locked.
 */
function StandbyCopies() {
  const [copies, setCopies] = useState<StandbyCopy[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${endpoint}/standby-copies`, { cache: "no-store", signal: controller.signal })
      .then(async (r) => {
        const j = await r.json();
        if (j?.ok) setCopies(j.data.copies as StandbyCopy[]);
        else setFailed(true);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, []);

  return (
    <div className="mt-3 border-t border-white/6 pt-3">
      <h3 className="text-[12px] font-semibold text-zinc-100">Standby copies</h3>
      <p className="text-[12px] text-zinc-400">
        Pull mirrors on this server. Each is a full copy of a repository hosted elsewhere, so work can continue if that host is down.
        The original stays the main copy.
      </p>
      {failed && <p className="mt-1 text-[12px] text-zinc-300">V19 couldn&apos;t read the mirrors on this server. Check the token can list repositories.</p>}
      {!failed && copies === null && <p role="status" className="cockpit-loading mt-1">Checking…</p>}
      {copies?.length === 0 && (
        <p className="mt-1 text-[12px] text-zinc-400">
          No pull mirrors yet. In Forgejo choose New migration, tick &quot;This repository will be a mirror&quot;, and it shows up here.
        </p>
      )}
      {copies && copies.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {copies.map((copy) => (
            <li key={copy.fullName} className="text-[12px]">
              <a href={copy.htmlUrl} target="_blank" rel="noreferrer" className="font-medium text-zinc-100 underline-offset-2 hover:underline">{copy.fullName}</a>
              {copy.originalUrl && <span className="text-zinc-400"> · copy of {copy.originalUrl}</span>}
              <span className={`block ${STATE_TONE[copy.state]}`}>{copy.summary}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const ERROR_TEXT: Record<string, string> = {
  forgejo_url_invalid: "That isn't a valid URL.",
  forgejo_https_url_required: "Use the server's https:// address.",
  forgejo_origin_only_required: "Use just the server address, for example https://git.example.com.",
  forgejo_private_host_blocked: "V19 can only reach servers on the public internet.",
  forgejo_host_not_allowed: "This server isn't on the workspace's allowed list.",
  forgejo_auth_failed: "The server rejected that token. Create one with read access to repositories.",
  forgejo_api_failed: "The server didn't answer like Forgejo or Gitea.",
  governance_enrolled_connection_increase: "This workspace is under Governance, so new connections are paused.",
  forgejo_connection_changed: "The connection changed while saving. Try again.",
  connection_manager_required: "Only workspace owners and admins can connect a server.",
};

export function ForgejoConnectionPanel() {
  const [status, setStatus] = useState<Status | null>(null);
  const [hidden, setHidden] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [baseUrl, setBaseUrl] = useState("");
  const [token, setToken] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { cache: "no-store", signal: controller.signal })
      .then(async (r) => {
        if (r.status === 401 || r.status === 403) { setHidden(true); return; }
        const j = await r.json();
        if (j?.ok) setStatus(j.data as Status);
      })
      .catch(() => { /* status stays unknown */ });
    return () => controller.abort();
  }, []);

  async function connect(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const r = await fetch(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseUrl, token }),
      });
      const j = await r.json();
      if (j?.ok) {
        setStatus(j.data as Status);
        setToken("");
        setOpen(false);
        setMessage("Connected.");
      } else {
        setMessage(ERROR_TEXT[j?.error] ?? "V19 couldn't connect to that server.");
      }
    } catch {
      setMessage("V19 couldn't reach the server. Check the address and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    setMessage("");
    try {
      const r = await fetch(endpoint, { method: "DELETE" });
      const j = await r.json();
      if (j?.ok) {
        setStatus((s) => (s ? { ...s, connected: false, status: "revoked" } : s));
        setMessage("Disconnected.");
      } else {
        setMessage(ERROR_TEXT[j?.error] ?? "V19 couldn't disconnect. Check the status below.");
      }
    } catch {
      setMessage("V19 couldn't confirm the disconnect. Reload to check.");
    } finally {
      setBusy(false);
    }
  }

  if (hidden) return null;

  const label = status?.connected
    ? `${status.flavor === "gitea" ? "Gitea" : "Forgejo"} ${status.version ?? ""} at ${status.baseUrl} · signed in as ${status.login}`
    : status?.status === "revoked" ? "Disconnected" : "Not connected";

  return (
    <section aria-labelledby="forgejo-connection-title" className="mb-6 rounded-2xl border border-white/6 bg-white/1.5 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="forgejo-connection-title" className="text-[13px] font-semibold text-zinc-100">Self-hosted Git server</h2>
          <p className="text-[12px] text-zinc-400">
            Optional. Connect your own Forgejo or Gitea server to govern repositories that don&apos;t live on GitHub.
          </p>
          <p className="mt-1 text-[12px] text-zinc-300">{status ? label : "Checking…"}</p>
        </div>
        <div className="flex gap-2">
          {!open && (
            <button type="button" className={actionClass} disabled={busy} onClick={() => setOpen(true)}>
              {status?.connected ? "Replace token" : "Connect server"}
            </button>
          )}
          {status?.connected && !open && (
            <button type="button" className={actionClass} disabled={busy} onClick={disconnect}>Disconnect</button>
          )}
        </div>
      </div>
      {open && (
        <form onSubmit={connect} className="mt-3 grid gap-3 sm:grid-cols-2">
          <SetupAssist task="code_connect_server" className="sm:col-span-2" onApply={(v) => { if (typeof v.baseUrl === "string") setBaseUrl(v.baseUrl); }} />
          <label className="block text-[12px] text-zinc-400">
            Server address
            <input className={fieldClass} type="url" required placeholder="https://git.example.com"
              value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} disabled={busy} />
          </label>
          <label className="block text-[12px] text-zinc-400">
            Access token (read access to repositories; write access too if you want the merge check)
            <input className={fieldClass} type="password" required autoComplete="off"
              value={token} onChange={(e) => setToken(e.target.value)} disabled={busy} />
          </label>
          <div className="flex gap-2 sm:col-span-2">
            <button type="submit" className={actionClass} disabled={busy || !baseUrl || !token}>
              {busy ? "Checking…" : "Check and connect"}
            </button>
            <button type="button" className={actionClass} disabled={busy} onClick={() => { setOpen(false); setToken(""); }}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {status?.connected && !open && <StandbyCopies />}
      <p role="status" aria-live="polite" className="mt-2 text-[12px] text-zinc-300">{message}</p>
    </section>
  );
}
