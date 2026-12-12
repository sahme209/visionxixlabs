"use client";
/**
 * Hosting home: every app with what runs in each environment, the servers they run on with live load, and the
 * one-command server enrollment. Refreshes every 10 seconds.
 */
import Link from "next/link";
import { useCallback, useState } from "react";
import { api, errorText, gb, Meter, RolloutPill, ROLLOUT_STATUS, SERVER_HEALTH, shortSha, Sparkline, StatusDot, StatusPill, timeAgo } from "./hostingUi";
import { fmtCount, fmtPct } from "./OpsTabs";
import { DatabasesSection } from "./DataTabs";
import { SharedVariablesSection } from "./SharedVariables";
import { OffsiteBackupsSection } from "./OffsiteBackups";
import { SetupAssist } from "@/components/cockpit/SetupAssist";
import { attentionHeadline, attentionItems } from "@/lib/hosting/hostingAttention";
import { biggestUses, diskLevel, parseStorage, storageTotals } from "@/lib/hosting/hostingStorage";
import { AttentionStrip } from "./AttentionStrip";
import { Freshness, useLiveRefresh } from "./LiveStatus";

interface Facts { architecture?: string; os?: string; dockerVersion?: string; agentVersion?: string; publicIp?: string; memoryMb?: number; diskFreeMb?: number; storage?: unknown }
interface Load { cpuPercent: number; memoryUsedMb: number; memoryTotalMb: number; diskUsedMb: number; diskTotalMb: number }
export interface OverviewServer { id: string; name: string; status: string; health: string; facts: Facts; lastSeenAt: string | null; enrollmentOpen: boolean; load: Load | null; cpuSeries: number[]; memorySeries: number[] }
interface AppEnv { targetId: string; environmentId: string; environmentName: string; tier: string; serverName: string; serverHealth: string; url: string | null; running: { commitSha: string; branch: string | null; at: string } | null; last: { status: string; commitSha: string; at: string } | null; canary?: { rolloutId?: string; commitSha: string; percent: number; steps?: number[]; step?: number; byHand?: boolean } | null }
export interface OverviewApp { id: string; name: string; slug: string; repositoryFullName: string; buildMode: string; environments: AppEnv[]; openPreviews: number; traffic?: { requests: number; errorRate: number | null; uptime: number | null; lastHour: number[] }; firing?: Array<{ id: string; kind: string; summary: string; startedAt: string; environmentName: string }> }
interface Legacy { id: string; environmentId: string; repositoryFullName: string; serverId: string; slot: string; port: number; rollouts: Array<{ status: string; commitSha: string; createdAt: string }> }
export interface OverviewEnv { id: string; name: string; slug: string; tier: string }
export interface Overview { canEdit: boolean; servers: OverviewServer[]; environments: OverviewEnv[]; targets: Legacy[]; apps: OverviewApp[]; repositories?: Array<{ fullName: string; defaultBranch: string }> }

function envState(env: AppEnv): "trouble" | "rolling" | "live" | "idle" {
  const tone = env.last ? ROLLOUT_STATUS[env.last.status]?.tone : undefined;
  if (tone === "bad") return "trouble";
  if (env.canary || tone === "busy") return "rolling";
  return env.running ? "live" : "idle";
}

export function HostingOverview() {
  const [data, setData] = useState<Overview | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [install, setInstall] = useState<{ serverId: string; command: string } | null>(null);
  const [serverName, setServerName] = useState("");
  const [addingServer, setAddingServer] = useState(false);

  const fetchOverview = useCallback(async () => {
    const r = await api<Overview>("/api/control/hosting");
    if (r.ok) { setData(r.data); setLoadError(false); } else setLoadError(true);
    return r.ok;
  }, []);
  const live = useLiveRefresh(fetchOverview, 10_000);
  const load = live.refresh;

  async function act(payload: Record<string, unknown>) {
    setBusy(true); setMessage(null);
    const r = await api<Record<string, unknown>>("/api/control/hosting", { method: "POST", json: payload });
    setBusy(false);
    if (!r.ok) { setMessage(r.message ?? errorText(r.error)); return null; }
    await load();
    return r.data;
  }

  if (loadError && !data) return <div role="alert" className="cockpit-notice mt-6"><p>Hosting couldn&apos;t be loaded.</p><button type="button" onClick={() => void load()} className="cockpit-btn cockpit-btn-sm">Try again</button></div>;
  if (!data) return <div className="mt-8 grid gap-3 sm:grid-cols-2" aria-busy="true" aria-label="Loading hosting">{[0, 1, 2, 3].map((i) => <div key={i} className="hosting-card h-36 animate-pulse" />)}</div>;

  const servers = data.servers.filter((s) => s.status !== "revoked");
  const online = servers.filter((s) => s.health === "online").length;
  const liveEnvs = data.apps.reduce((n, a) => n + a.environments.filter((e) => e.running).length, 0);
  const previews = data.apps.reduce((n, a) => n + a.openPreviews, 0);
  const placements = data.apps.flatMap((app) => app.environments.map((env) => ({ app, env })));
  const troubled = placements.filter((p) => envState(p.env) === "trouble").length;
  const offline = servers.filter((s) => s.health === "offline").length;
  const requests = data.apps.reduce((n, a) => n + (a.traffic?.requests ?? 0), 0);
  const attention = attentionItems({ servers, apps: data.apps }, new Date());
  const headline = attentionHeadline(attention) ?? (troubled > 0 ? `${troubled} environment${troubled === 1 ? "" : "s"} need${troubled === 1 ? "s" : ""} a look`
    : offline > 0 ? `${offline} server${offline === 1 ? " is" : "s are"} offline`
    : liveEnvs > 0 ? `Everything placed is live on ${online} server${online === 1 ? "" : "s"}`
    : data.apps.length > 0 ? "Nothing is deployed yet" : "Servers are ready for a first app");
  const urgent = attention.some((i) => i.level === "now");

  return (
    <div className="hosting mt-6 space-y-8">
      {message && <p role="status" className="rounded-lg border border-white/10 bg-white/4 p-3 text-sm text-amber-100">{message}</p>}

      <div className="flex flex-wrap items-center gap-2">
        {data.canEdit && <Link href="/control/hosting/new" className="hosting-btn hosting-btn-primary">New app</Link>}
        {data.canEdit && <button type="button" className="hosting-btn" onClick={() => setAddingServer((v) => !v)} aria-expanded={addingServer}>Add server</button>}
        {!data.canEdit && <p className="text-xs text-zinc-400">Only workspace owners and admins can add apps and servers. Anyone who can deploy can deploy, promote and roll back.</p>}
      </div>

      {(data.apps.length > 0 || servers.length > 0) && (
        <section aria-label="What runs where" className="cockpit-brief cockpit-fleet">
          <div className="cockpit-gates-head">
            <p className="cockpit-gates-headline" data-tone={urgent ? "red" : attention.length || troubled > 0 || offline > 0 ? "amber" : liveEnvs > 0 ? "green" : undefined}>{headline}</p>
            <p className="text-[13px] text-zinc-400">{[`${data.apps.length} app${data.apps.length === 1 ? "" : "s"}`, `${liveEnvs} live environment${liveEnvs === 1 ? "" : "s"}`, previews > 0 ? `${previews} open preview${previews === 1 ? "" : "s"}` : null, requests > 0 ? `${fmtCount(requests)} requests in 24 hours` : null].filter(Boolean).join(" · ")}</p>
            <Freshness at={live.at} failing={live.failing} onRetry={() => void load()} />
          </div>
          <AttentionStrip items={attention} onChanged={load} />
          {servers.length > 0 && (
            <ol className="cockpit-fleet-lanes" aria-label="Servers and what runs on them">
              {servers.map((s) => {
                const placed = placements.filter((p) => p.env.serverName === s.name);
                const health = SERVER_HEALTH[s.health] ?? SERVER_HEALTH.waiting_for_agent;
                return (
                  <li key={s.id} data-health={s.health}>
                    <span className="cockpit-fleet-server"><StatusDot tone={health.tone} live={s.health === "online"} /><span className="truncate">{s.name}</span></span>
                    <span className="cockpit-fleet-load" role="img" aria-label={s.load ? `CPU ${Math.round(s.load.cpuPercent)}%` : health.label}>{s.load ? <><i style={{ ["--w" as string]: `${Math.min(100, Math.round(s.load.cpuPercent))}%` }} /><b>{Math.round(s.load.cpuPercent)}% CPU</b></> : <b>{health.label}</b>}</span>
                    <span className="cockpit-fleet-slots">
                      {placed.length === 0 ? <span className="cockpit-fleet-none">Nothing placed here yet</span> : placed.map(({ app, env }) => (
                        <Link key={env.targetId} href={`/control/hosting/apps/${app.id}`} className="cockpit-fleet-slot" data-state={envState(env)} data-tip={`${app.name} · ${env.environmentName} · ${{ live: "live", rolling: "rolling out", trouble: "needs attention", idle: "nothing deployed" }[envState(env)]}. Open the app.`}>
                          <span>{app.name}</span><span>{env.environmentName}</span>
                        </Link>
                      ))}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      )}

      {addingServer && data.canEdit && (
        <form className="hosting-card flex flex-wrap items-end gap-3 p-4" onSubmit={async (e) => { e.preventDefault(); const d = await act({ action: "add_server", name: serverName }); if (d) { setInstall({ serverId: String(d.serverId), command: String(d.installCommand) }); setServerName(""); setAddingServer(false); } }}>
          <SetupAssist task="hosting_add_server" className="w-full" onApply={(v) => { if (typeof v.name === "string") setServerName(v.name); }} />
          <label className="hosting-field min-w-[16rem] flex-1">Server name<input className="hosting-input" value={serverName} onChange={(e) => setServerName(e.target.value)} placeholder="oracle-ashburn-1" autoFocus /></label>
          <button type="submit" disabled={busy || !serverName.trim()} className="hosting-btn hosting-btn-primary">Add and get install command</button>
          <p className="w-full text-xs text-zinc-400">Any rented Linux VM with Docker works (Ubuntu, Oracle Linux, Debian; Arm or x86). The agent connects out to V19; V19 never logs in to the server and holds no key for it.</p>
        </form>
      )}

      <section aria-labelledby="hosting-apps-heading">
        <h2 id="hosting-apps-heading" className="text-base font-medium">Apps</h2>
        {data.apps.length === 0 ? (
          <div className="hosting-card mt-3 p-6">
            <p className="text-sm text-zinc-200">Run your first app in three steps.</p>
            <ol className="hosting-steps mt-4 space-y-4 text-sm">
              <li data-done={servers.length > 0}><p className="text-zinc-100">Add a server</p><p className="text-xs text-zinc-400">Any rented VM. You get one command to run on it.</p></li>
              <li data-done={online > 0}><p className="text-zinc-100">Run the install command</p><p className="text-xs text-zinc-400">The agent installs Docker and Caddy for HTTPS, then checks in.</p></li>
              <li><p className="text-zinc-100">Create an app from a repository</p><p className="text-xs text-zinc-400">V19 builds the Dockerfile on your server, gives it an HTTPS address, and opens a preview for every pull request.</p></li>
            </ol>
            {data.canEdit && <Link href="/control/hosting/new" className="hosting-btn hosting-btn-primary mt-4">New app</Link>}
          </div>
        ) : (
          <div className="mt-3 grid gap-3 lg:grid-cols-2">
            {data.apps.map((app) => (
              <Link key={app.id} href={`/control/hosting/apps/${app.id}`} className="hosting-card block p-4">
                <div className="flex items-start gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-medium text-zinc-50">{app.name}</p>
                    <p className="hosting-mono truncate text-xs text-zinc-400">{app.repositoryFullName}</p>
                  </div>
                  <span className="ml-auto flex shrink-0 items-center gap-2 text-xs text-zinc-400">
                    {app.openPreviews > 0 && <span className="hosting-pill">{app.openPreviews} preview{app.openPreviews === 1 ? "" : "s"}</span>}
                    <span className="hosting-pill">{app.buildMode === "auto" ? "Zero-config build" : app.buildMode === "dockerfile" ? "Built from Dockerfile" : "Prebuilt image"}</span>
                  </span>
                </div>
                {app.environments.length === 0 ? <p className="mt-4 text-xs text-zinc-400">Not placed in any environment yet.</p> : (
                  <ol className="hosting-pipeline mt-4" aria-label={`${app.name} environments`}>
                    {app.environments.map((env) => (
                      <li key={env.targetId} className="hosting-raised hosting-stage">
                        <p className="hosting-eyebrow">{env.environmentName}</p>
                        <div className="mt-2 flex items-center gap-2 text-sm">
                          {env.last && env.last.status !== "healthy" && env.last.status !== "superseded" ? <RolloutPill status={env.last.status} /> : env.canary ? <StatusPill label={`Rolling out · ${env.canary.percent}%`} tone="busy" /> : env.running ? <StatusPill label="Live" tone="ok" /> : <StatusPill label="Not deployed" tone="idle" />}
                        </div>
                        <p className="mt-2 truncate text-xs text-zinc-400">{env.running ? <><span className="hosting-mono text-zinc-200">{shortSha(env.running.commitSha)}</span>{env.running.branch ? ` · ${env.running.branch}` : ""} · {timeAgo(env.running.at)}</> : `on ${env.serverName || "a removed server"}`}</p>
                      </li>
                    ))}
                  </ol>
                )}
                {app.traffic && (app.traffic.requests > 0 || app.traffic.uptime !== null) && (
                  <div className="mt-3 flex items-end gap-4 border-t border-white/[0.06] pt-3 text-xs text-zinc-400">
                    <span><span className="hosting-mono text-sm text-zinc-100">{fmtCount(app.traffic.requests)}</span> requests · 24h</span>
                    <span><span className="hosting-mono text-sm text-zinc-100">{fmtPct(app.traffic.errorRate)}</span> 5xx</span>
                    <span><span className="hosting-mono text-sm text-zinc-100">{fmtPct(app.traffic.uptime, 2)}</span> uptime</span>
                    <span className="ml-auto w-28"><Sparkline values={app.traffic.lastHour} label={`${app.name} requests per minute, last hour`} /></span>
                  </div>
                )}
              </Link>
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby="hosting-servers-heading">
        <h2 id="hosting-servers-heading" className="text-base font-medium">Servers</h2>
        {servers.length === 0 ? <p className="cockpit-empty-line mt-2">No servers yet.</p> : (
          <ul className="mt-3 grid gap-3 lg:grid-cols-2">
            {servers.map((s) => {
              const health = SERVER_HEALTH[s.health] ?? SERVER_HEALTH.waiting_for_agent;
              const memPct = s.load && s.load.memoryTotalMb ? (s.load.memoryUsedMb / s.load.memoryTotalMb) * 100 : 0;
              const diskPct = s.load && s.load.diskTotalMb ? (s.load.diskUsedMb / s.load.diskTotalMb) * 100 : 0;
              return (
                <li key={s.id} id={`server-${s.id}`} className="hosting-card hosting-target p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusDot tone={health.tone} live={s.health === "online"} />
                    <p className="font-medium text-zinc-50">{s.name}</p>
                    <span className="text-xs text-zinc-400">{health.label}{s.lastSeenAt && s.health !== "online" ? ` · last seen ${timeAgo(s.lastSeenAt)}` : ""}</span>
                    {data.canEdit && <span className="ml-auto flex gap-1">
                      <button type="button" disabled={busy} className="hosting-btn hosting-btn-quiet text-xs" onClick={async () => { const d = await act({ action: "new_token", serverId: s.id }); if (d) setInstall({ serverId: s.id, command: String(d.installCommand) }); }}>New install command</button>
                      <button type="button" disabled={busy} className="hosting-btn hosting-btn-quiet text-xs" onClick={() => { if (window.confirm(`Remove ${s.name}? Its agent stops and deploys to it are refused.`)) void act({ action: "remove_server", serverId: s.id }); }}>Remove</button>
                    </span>}
                  </div>
                  <p className="mt-1 text-xs text-zinc-400">{[s.facts.publicIp, s.facts.architecture, s.facts.os, s.facts.dockerVersion && `Docker ${s.facts.dockerVersion}`, s.facts.agentVersion && `agent ${s.facts.agentVersion}`].filter(Boolean).join(" · ") || "No details reported yet"}</p>
                  {s.load ? (
                    <div className="mt-4 grid grid-cols-3 gap-4">
                      <div><p className="hosting-eyebrow">CPU</p><p className="hosting-kpi text-lg">{Math.round(s.load.cpuPercent)}%</p><Sparkline values={s.cpuSeries} max={100} label={`${s.name} CPU over the last hour`} /></div>
                      <div><p className="hosting-eyebrow">Memory</p><p className="hosting-kpi text-lg">{Math.round(memPct)}%</p><Sparkline values={s.memorySeries} max={100} label={`${s.name} memory over the last hour`} /></div>
                      <div><p className="hosting-eyebrow">Disk</p><p className="hosting-kpi text-lg">{Math.round(diskPct)}%</p><p className="mb-2 text-[12px] text-zinc-400">{gb(s.load.diskUsedMb)} of {gb(s.load.diskTotalMb)}</p><Meter percent={diskPct} label={`${s.name} disk used`} /></div>
                    </div>
                  ) : <p className="mt-4 text-xs text-zinc-500">Load appears a minute after the agent checks in.</p>}
                  <DiskUses facts={s.facts} load={s.load} />
                  {install?.serverId === s.id && (
                    <div className="hosting-raised mt-4 p-3">
                      <p className="text-xs text-zinc-300">Run this once on the server. It works for 1 hour, only once, and isn&apos;t shown again:</p>
                      <pre className="hosting-mono mt-2 overflow-x-auto whitespace-pre-wrap break-all text-[12px] text-zinc-100">{install.command}</pre>
                      <button type="button" className="hosting-btn mt-2 text-xs" onClick={() => void navigator.clipboard?.writeText(install.command)}>Copy command</button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <SharedVariablesSection />
      <OffsiteBackupsSection />

      <DatabasesSection servers={servers.map((s) => ({ id: s.id, name: s.name }))} environments={data.environments.map((e) => ({ id: e.id, name: e.name }))} apps={data.apps.map((a) => ({ id: a.id, name: a.name }))} canEdit={data.canEdit} />

      {data.targets.length > 0 && (
        <section aria-labelledby="hosting-legacy-heading">
          <h2 id="hosting-legacy-heading" className="text-base font-medium">Earlier image targets</h2>
          <p className="mt-1 text-xs text-zinc-400">Set up per environment before apps existed. They keep deploying from Deployments; create an app for the same repository to get previews, logs and metrics.</p>
          <ul className="hosting-card mt-3 divide-y divide-white/[0.07]">
            {data.targets.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                <span className="hosting-mono text-zinc-100">{t.repositoryFullName}</span>
                <span className="text-xs text-zinc-400">{data.environments.find((e) => e.id === t.environmentId)?.name ?? "environment"} · {data.servers.find((s) => s.id === t.serverId)?.name ?? "removed server"} · port {t.port}</span>
                {t.rollouts[0] && <RolloutPill status={t.rollouts[0].status} />}
                {data.canEdit && <button type="button" disabled={busy} className="hosting-btn hosting-btn-quiet ml-auto text-xs" onClick={() => { if (window.confirm("Remove this target? The server stops routing its domains to it.")) void act({ action: "remove_target", targetId: t.id }); }}>Remove</button>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** What uses a server's disk, from the agent's 10-minute count (agent 0.26.0+), with a plain warning when it is low. */
function DiskUses({ facts, load }: { facts: Facts; load: Load | null }) {
  const storage = parseStorage(facts.storage);
  const level = load ? diskLevel(load.diskUsedMb, load.diskTotalMb) : null;
  if (!storage && level !== "low") return null;
  const uses = storage ? biggestUses(storageTotals(storage), 4) : [];
  return (
    <div className="mt-3" data-fix="disk-uses">
      {level === "low" && <p className="text-xs text-red-300">Disk space is running low. New deploys and backups can fail when it is full; delete old backups, clear build caches, or give the server a bigger disk.</p>}
      {uses.length > 0 && <p className="mt-1 text-xs text-zinc-400">Uses: {uses.join(" · ")}. <span className="text-zinc-500">Counted {timeAgo(storage!.at)}.</span></p>}
      {storage && !uses.length && <p className="mt-1 text-xs text-zinc-500">No images, caches, databases or disks yet. Counted {timeAgo(storage.at)}.</p>}
    </div>
  );
}
