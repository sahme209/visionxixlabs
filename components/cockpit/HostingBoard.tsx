"use client";
import { useCallback, useEffect, useState } from "react";

interface Facts { architecture?: string; os?: string; dockerVersion?: string; agentVersion?: string; publicIp?: string; memoryMb?: number; diskFreeMb?: number }
interface Server { id: string; name: string; status: string; health: "waiting_for_agent" | "online" | "offline" | "revoked"; facts: Facts; lastSeenAt: string | null; enrollmentOpen: boolean }
interface Rollout { id: string; executionId: string; image: string; commitSha: string; status: string; reason: string | null; logTail: string | null; createdAt: string }
interface Target { id: string; environmentId: string; repositoryFullName: string; serverId: string; slot: string; imageRepository: string; port: number; healthPath: string; domains: string[]; domainChecks: Array<{ domain: string; state: string }>; rollouts: Rollout[] }
interface Env { id: string; name: string; slug: string; tier: string }
interface Board { canEdit: boolean; servers: Server[]; environments: Env[]; targets: Target[] }

const HEALTH: Record<Server["health"], { label: string; tone: string }> = {
  online: { label: "Online", tone: "text-emerald-300" },
  offline: { label: "Offline (no check-in for 2 minutes)", tone: "text-amber-300" },
  waiting_for_agent: { label: "Waiting for the agent", tone: "text-zinc-300" },
  revoked: { label: "Removed", tone: "text-zinc-500" },
};
const ROLLOUT: Record<string, string> = { pending: "Waiting for the server", pulling: "Downloading image", starting: "Starting and checking health", healthy: "Running", failed: "Failed, previous version kept", superseded: "Replaced by a newer deploy" };
const DOMAIN: Record<string, string> = { points_here: "points to this server", points_elsewhere: "points somewhere else", not_set: "no DNS record yet", unknown_server_ip: "server IP not reported yet" };
const ERRORS: Record<string, string> = {
  workspace_admin_required: "Only workspace owners and admins can change hosting.",
  server_name_invalid: "Use lowercase letters, numbers and dashes (up to 40).",
  server_name_taken: "A server with this name already exists.",
  server_limit_reached: "This workspace has reached its server limit (25).",
  repository_invalid: "Repository must look like owner/name.",
  image_repository_invalid: "Image must be a repository without tag or digest, e.g. ghcr.io/acme/web.",
  port_invalid: "Port must be between 1 and 65535.",
  health_path_invalid: "Health path must start with / (for example /api/status).",
  domain_invalid: "One of the domains isn't a valid host name.",
  too_many_domains: "Up to 5 domains per app.",
  slot_taken: "Another app on this server already uses that name.",
  environment_not_found: "That environment no longer exists.",
};

export function HostingBoard() {
  const [board, setBoard] = useState<Board | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [install, setInstall] = useState<{ serverId: string; command: string } | null>(null);
  const [serverName, setServerName] = useState("");
  const [draft, setDraft] = useState({ environmentId: "", serverId: "", repositoryFullName: "", imageRepository: "", port: "3000", healthPath: "/", domains: "" });
  const [openLog, setOpenLog] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/control/hosting", { cache: "no-store" });
      const body = await res.json();
      if (!res.ok || !body.ok) throw new Error();
      setBoard(body.data); setLoadError(false);
    } catch { setLoadError(true); }
  }, []);
  useEffect(() => { void load(); const t = setInterval(() => void load(), 15000); return () => clearInterval(t); }, [load]);

  async function act(payload: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    setBusy(true); setMessage(null);
    try {
      const res = await fetch("/api/control/hosting", { method: "POST", body: JSON.stringify(payload), headers: { "Content-Type": "application/json" } });
      const body = await res.json().catch(() => null) as { ok?: boolean; error?: string; message?: string; data?: Record<string, unknown> } | null;
      if (!res.ok || !body?.ok) { setMessage(body?.message ?? ERRORS[body?.error ?? ""] ?? "That didn't work. Try again."); return null; }
      await load();
      return body.data ?? {};
    } finally { setBusy(false); }
  }

  if (loadError) return <p className="mt-8 text-sm text-amber-200">Hosting couldn&apos;t be loaded. Refresh to try again.</p>;
  if (!board) return <p className="mt-8 text-sm text-zinc-400">Loading hosting…</p>;
  const envName = (id: string) => board.environments.find((e) => e.id === id)?.name ?? "environment";
  const activeServers = board.servers.filter((s) => s.status !== "revoked");

  return (
    <div className="mt-8 space-y-10">
      {message && <p role="status" className="rounded-lg border border-amber-400/30 bg-amber-400/5 p-3 text-sm text-amber-100">{message}</p>}

      <section aria-labelledby="hosting-servers">
        <h2 id="hosting-servers" className="text-base font-medium">Servers</h2>
        <p className="mt-1 text-sm text-zinc-400">Rented cloud servers (for example Oracle Cloud&apos;s free Arm VM or any Ubuntu VM). Each one runs the V19 agent, which connects out to V19. V19 never logs in to the server and holds no key for it.</p>
        {activeServers.length === 0 ? <p className="mt-4 text-sm text-zinc-400">No servers yet.</p> : (
          <ul className="mt-4 divide-y divide-white/[0.07] rounded-xl border border-white/8">
            {activeServers.map((s) => (
              <li key={s.id} className="flex flex-wrap items-start gap-x-6 gap-y-2 px-4 py-3 text-sm">
                <div className="min-w-[10rem]"><p className="font-medium text-zinc-100">{s.name}</p><p className={`text-xs ${HEALTH[s.health].tone}`}>{HEALTH[s.health].label}</p></div>
                <p className="text-xs text-zinc-400">{[s.facts.publicIp, s.facts.architecture, s.facts.os, s.facts.dockerVersion && `Docker ${s.facts.dockerVersion}`, s.facts.memoryMb && `${Math.round(s.facts.memoryMb / 1024)} GB memory`, s.facts.diskFreeMb && `${Math.round(s.facts.diskFreeMb / 1024)} GB free disk`, s.facts.agentVersion && `agent ${s.facts.agentVersion}`].filter(Boolean).join(" · ") || "No details reported yet"}</p>
                {board.canEdit && <span className="ml-auto flex gap-3 text-xs">
                  <button type="button" disabled={busy} className="text-zinc-300 hover:underline" onClick={async () => { const d = await act({ action: "new_token", serverId: s.id }); if (d) setInstall({ serverId: s.id, command: String(d.installCommand) }); }}>New install command</button>
                  <button type="button" disabled={busy} className="text-zinc-300 hover:underline" onClick={() => { if (window.confirm(`Remove ${s.name}? Its agent stops and deploys to it are refused.`)) void act({ action: "remove_server", serverId: s.id }); }}>Remove</button>
                </span>}
                {install?.serverId === s.id && <div className="w-full rounded-lg border border-white/10 bg-black/40 p-3">
                  <p className="text-xs text-zinc-300">Run this once on the server (it works for 1 hour and only once; it is not shown again):</p>
                  <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-all font-mono text-[11px] text-zinc-100">{install.command}</pre>
                  <button type="button" className="mt-2 text-xs text-zinc-300 hover:underline" onClick={() => void navigator.clipboard?.writeText(install.command)}>Copy</button>
                </div>}
              </li>
            ))}
          </ul>
        )}
        {board.canEdit && <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={async (e) => { e.preventDefault(); const d = await act({ action: "add_server", name: serverName }); if (d) { setInstall({ serverId: String(d.serverId), command: String(d.installCommand) }); setServerName(""); } }}>
          <label className="text-xs text-zinc-400">Server name<input className="mt-1 block w-56 rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100" value={serverName} onChange={(e) => setServerName(e.target.value)} placeholder="oracle-ashburn-1" /></label>
          <button type="submit" disabled={busy || !serverName.trim()} className="rounded-md bg-white px-3 py-2 text-sm font-medium text-black disabled:opacity-50">Add server</button>
        </form>}
      </section>

      <section aria-labelledby="hosting-apps">
        <h2 id="hosting-apps" className="text-base font-medium">Apps by environment</h2>
        <p className="mt-1 text-sm text-zinc-400">Each row says where one repository runs in one environment. Deploy it from Deployments → Deploy as usual: every rule of that environment applies, and the server runs the exact image CI built for the commit. Rollback redeploys an earlier image.</p>
        {board.targets.length === 0 ? <p className="mt-4 text-sm text-zinc-400">No hosted apps yet.</p> : (
          <div className="mt-4 space-y-4">
            {board.targets.map((t) => {
              const server = board.servers.find((s) => s.id === t.serverId);
              const running = t.rollouts.find((r) => r.status === "healthy");
              return (
                <article key={t.id} className="rounded-xl border border-white/8 p-4 text-sm">
                  <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                    <h3 className="font-medium text-zinc-100">{t.repositoryFullName} <span className="text-zinc-400">in {envName(t.environmentId)}</span></h3>
                    <p className="text-xs text-zinc-400">on {server?.name ?? "a removed server"} · port {t.port} · health {t.healthPath}</p>
                    {board.canEdit && <button type="button" disabled={busy} className="ml-auto text-xs text-zinc-300 hover:underline" onClick={() => { if (window.confirm("Remove this hosted app? The server stops routing its domains to it.")) void act({ action: "remove_target", targetId: t.id }); }}>Remove</button>}
                  </div>
                  <p className="mt-1 text-xs text-zinc-500">Secrets file on the server: <span className="font-mono">/opt/v19-hosting/env/{t.slot}.env</span></p>
                  <p className="mt-2 text-xs text-zinc-300">{running ? <>Running <span className="font-mono">{running.commitSha.slice(0, 12)}</span> ({running.image.split("@")[1]?.slice(0, 19)}…)</> : "Nothing deployed yet."}</p>
                  {t.domainChecks.length > 0 && <ul className="mt-2 text-xs text-zinc-400">{t.domainChecks.map((d) => <li key={d.domain}><span className="font-mono text-zinc-200">{d.domain}</span>: {DOMAIN[d.state] ?? d.state}{d.state !== "points_here" && server?.facts.publicIp ? <> (add an A record to {server.facts.publicIp}; HTTPS starts automatically once it points here)</> : null}</li>)}</ul>}
                  {t.rollouts.length > 0 && <ol className="mt-3 space-y-1 border-t border-white/[0.07] pt-3 text-xs">
                    {t.rollouts.map((r) => <li key={r.id}>
                      <span className="text-zinc-400">{new Date(r.createdAt).toLocaleString()}</span> · <span className="font-mono text-zinc-200">{r.commitSha.slice(0, 12)}</span> · <span className={r.status === "failed" ? "text-amber-300" : r.status === "healthy" ? "text-emerald-300" : "text-zinc-300"}>{ROLLOUT[r.status] ?? r.status}</span>{r.reason ? <span className="text-zinc-400">: {r.reason}</span> : null}
                      {r.logTail ? <> · <button type="button" className="text-zinc-300 hover:underline" aria-expanded={openLog === r.id} onClick={() => setOpenLog(openLog === r.id ? null : r.id)}>{openLog === r.id ? "Hide logs" : "Logs"}</button></> : null}
                      {openLog === r.id && r.logTail && <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-black/40 p-2 font-mono text-[11px] text-zinc-200">{r.logTail}</pre>}
                    </li>)}
                  </ol>}
                </article>
              );
            })}
          </div>
        )}
        {board.canEdit && activeServers.length > 0 && <form className="mt-6 grid gap-3 rounded-xl border border-white/8 p-4 sm:grid-cols-2" onSubmit={async (e) => { e.preventDefault(); const d = await act({ action: "set_target", ...draft, port: Number(draft.port) }); if (d) setDraft({ ...draft, repositoryFullName: "", imageRepository: "", domains: "" }); }}>
          <p className="text-sm font-medium sm:col-span-2">Host an app</p>
          <label className="text-xs text-zinc-400">Environment<select required className="mt-1 block w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100" value={draft.environmentId} onChange={(e) => setDraft({ ...draft, environmentId: e.target.value })}><option value="">Choose…</option>{board.environments.map((env) => <option key={env.id} value={env.id}>{env.name}</option>)}</select></label>
          <label className="text-xs text-zinc-400">Server<select required className="mt-1 block w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100" value={draft.serverId} onChange={(e) => setDraft({ ...draft, serverId: e.target.value })}><option value="">Choose…</option>{activeServers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label className="text-xs text-zinc-400">Repository<input required className="mt-1 block w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100" placeholder="acme/web" value={draft.repositoryFullName} onChange={(e) => setDraft({ ...draft, repositoryFullName: e.target.value })} /></label>
          <label className="text-xs text-zinc-400">Image (no tag)<input required className="mt-1 block w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100" placeholder="ghcr.io/acme/web" value={draft.imageRepository} onChange={(e) => setDraft({ ...draft, imageRepository: e.target.value })} /></label>
          <label className="text-xs text-zinc-400">Port the app listens on<input required inputMode="numeric" className="mt-1 block w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100" value={draft.port} onChange={(e) => setDraft({ ...draft, port: e.target.value })} /></label>
          <label className="text-xs text-zinc-400">Health path<input className="mt-1 block w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100" placeholder="/api/status" value={draft.healthPath} onChange={(e) => setDraft({ ...draft, healthPath: e.target.value })} /></label>
          <label className="text-xs text-zinc-400 sm:col-span-2">Domains (optional, comma separated)<input className="mt-1 block w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100" placeholder="staging.example.com" value={draft.domains} onChange={(e) => setDraft({ ...draft, domains: e.target.value })} /></label>
          <p className="text-xs text-zinc-400 sm:col-span-2">Plain variables of the environment (Variables page) are passed to the app. Secrets stay on the server, in the app's own settings file shown after you save. Deploys need the build-once image digest your CI reports for each commit.</p>
          <button type="submit" disabled={busy} className="justify-self-start rounded-md bg-white px-3 py-2 text-sm font-medium text-black disabled:opacity-50">Save</button>
        </form>}
      </section>
    </div>
  );
}
