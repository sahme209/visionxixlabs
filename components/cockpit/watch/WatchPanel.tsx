"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { FAILURE_LABEL, ROLLBACK_MODE_LABEL, TRIGGER_OUTCOME_LABEL, VERDICT_LABEL, type CheckFailure, type RollbackMode, type TriggerOutcome, type WatchVerdict } from "@/lib/watch/watchKernel";

type Check = { id: string; name: string; url: string; method: string; expectStatusMin: number; expectStatusMax: number; mustContain: string | null; timeoutMs: number; intervalMinutes: number; enabled: boolean; lastRunAt: string | null; lastOk: boolean | null };
type ReleaseRow = { executionId: string; commitSha: string | null; liveSince: string | null; runs: number; failed: number; p95Ms: number | null };
type Service = {
  id: string; name: string; environmentId: string; environmentName: string; repositoryFullName: string; hostingAppId: string | null; rollbackMode: RollbackMode; windowMinutes: number; rollbackBy: string | null;
  signal: { verdict: WatchVerdict; reasons: string[]; release: { commitSha: string | null; liveSince: string } | null; probes: { runs: number; failed: number; p95Ms: number | null }; traffic: { requests: number; errors: number; p95Ms: number | null } | null };
  checks: Check[]; releases: ReleaseRow[];
};
type Trigger = { id: string; serviceName: string; action: string; outcome: TriggerOutcome; detail: string | null; reasons: string[]; createdAt: string };
type Page = { id: string; slug: string; title: string; serviceIds: string[]; published: boolean };
type Data = { canManage: boolean; services: Service[]; statusPages: Page[]; triggers: Trigger[]; environments: Array<{ id: string; name: string; slug: string }>; hostingApps: Array<{ id: string; name: string; repositoryFullName: string }> };

const TONE: Record<WatchVerdict, string> = { healthy: "text-emerald-300", degraded: "text-zinc-200", failing: "text-rose-300", unknown: "text-zinc-400" };
const DOT: Record<WatchVerdict, string> = { healthy: "bg-emerald-400", degraded: "bg-zinc-300", failing: "bg-rose-400", unknown: "bg-zinc-500" };
const ERRORS: Record<string, string> = {
  forbidden_role: "Your role can't change Watch.",
  name_invalid: "Give it a name of up to 80 characters.",
  environment_invalid: "Choose an environment.", environment_not_found: "That environment no longer exists.",
  repository_invalid: "Use the repository as owner/name.",
  hosting_app_not_found: "That Hosting app no longer exists.",
  window_invalid: "The watch window is 10 to 240 minutes.",
  rollback_owner_required: "Automatic rollback acts as you, so you need deploy rights in this workspace.",
  url_invalid: "Use an https:// address on a public host (no localhost or private addresses, no username or password, standard port).",
  status_range_invalid: "Expected status is a range between 100 and 599.",
  must_contain_invalid: "Expected text is up to 100 characters, and only for GET checks.",
  timeout_invalid: "Timeout is 1,000 to 10,000 ms.",
  interval_invalid: "Run every 5, 15 or 60 minutes.",
  too_many: "That's the limit (50 services, 10 checks each, 20 status pages).",
  slug_invalid: "Page address: 3 to 48 lowercase letters, numbers and dashes.",
  slug_taken: "That page address is taken.",
  title_invalid: "Give the page a title of up to 80 characters.",
  services_invalid: "Choose at least one service.",
};
const short = (sha: string | null) => (sha ? sha.slice(0, 7) : "unknown");
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "never");
const input = "mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100";

async function post(json: Record<string, unknown>): Promise<string | null> {
  const res = await fetch("/api/control/watch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(json) }).catch(() => null);
  const body = res ? ((await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null) : null;
  return res?.ok && body?.ok ? null : ERRORS[body?.error ?? ""] ?? "That didn't save. Try again.";
}

function ServiceForm({ data, service, prefillAppId, onDone }: { data: Data; service: Service | null; prefillAppId: string | null; onDone: (message?: string) => void }) {
  const app = data.hostingApps.find((a) => a.id === (service?.hostingAppId ?? prefillAppId)) ?? null;
  const [name, setName] = useState(service?.name ?? app?.name ?? "");
  const [environmentId, setEnvironmentId] = useState(service?.environmentId ?? data.environments[0]?.id ?? "");
  const [repo, setRepo] = useState(service?.repositoryFullName ?? app?.repositoryFullName ?? "");
  const [hostingAppId, setHostingAppId] = useState(service?.hostingAppId ?? app?.id ?? "");
  const [mode, setMode] = useState<RollbackMode>(service?.rollbackMode ?? "notify");
  const [windowMinutes, setWindowMinutes] = useState(service?.windowMinutes ?? 30);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    const e = await post({ action: "save_service", ...(service ? { id: service.id } : {}), name, environmentId, repositoryFullName: repo, hostingAppId: hostingAppId || null, rollbackMode: mode, windowMinutes });
    setBusy(false);
    if (e) setError(e); else onDone(service ? "Saved." : "Watching it. Add a check so Watch has something to run.");
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-xs text-zinc-400">Name<input value={name} onChange={(e) => setName(e.target.value)} className={input} placeholder="Checkout API" /></label>
      <label className="text-xs text-zinc-400">Environment<select value={environmentId} onChange={(e) => setEnvironmentId(e.target.value)} className={input}>{data.environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
      <label className="text-xs text-zinc-400">Repository<input value={repo} onChange={(e) => setRepo(e.target.value)} className={`${input} font-mono`} placeholder="acme/checkout" spellCheck={false} /></label>
      <label className="text-xs text-zinc-400">V19 Hosting app (optional: adds real traffic)<select value={hostingAppId} onChange={(e) => { setHostingAppId(e.target.value); const a = data.hostingApps.find((x) => x.id === e.target.value); if (a && !repo) setRepo(a.repositoryFullName); }} className={input}><option value="">None</option>{data.hostingApps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      <label className="text-xs text-zinc-400">When a new release fails<select value={mode} onChange={(e) => setMode(e.target.value as RollbackMode)} className={input}>{(Object.keys(ROLLBACK_MODE_LABEL) as RollbackMode[]).map((m) => <option key={m} value={m}>{ROLLBACK_MODE_LABEL[m]}</option>)}</select></label>
      <label className="text-xs text-zinc-400">Watch window (minutes after a release)<input type="number" min={10} max={240} value={windowMinutes} onChange={(e) => setWindowMinutes(Number(e.target.value))} className={input} /></label>
      {mode === "rollback" && <p className="text-xs leading-5 text-zinc-400 sm:col-span-2">The rollback runs as you, through every gate (approvals, change tickets, freezes). If you lose deploy rights it stops and says so.</p>}
      <div className="flex items-center gap-3 sm:col-span-2">
        <button type="button" disabled={busy || !name.trim() || !environmentId || !repo.trim()} onClick={() => void save()} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm disabled:opacity-50">{service ? "Save" : "Start watching"}</button>
        <button type="button" onClick={() => onDone()} className="cockpit-btn cockpit-btn-sm">Cancel</button>
        {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      </div>
    </div>
  );
}

function CheckForm({ service, check, onDone }: { service: Service; check: Check | null; onDone: (message?: string) => void }) {
  const [f, setF] = useState({ name: check?.name ?? "Home page", url: check?.url ?? "https://", method: check?.method ?? "GET", expectStatusMin: check?.expectStatusMin ?? 200, expectStatusMax: check?.expectStatusMax ?? 399, mustContain: check?.mustContain ?? "", timeoutMs: check?.timeoutMs ?? 5000, intervalMinutes: check?.intervalMinutes ?? 5, enabled: check?.enabled ?? true });
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  async function save() {
    const e = await post({ action: "save_check", serviceId: service.id, ...(check ? { id: check.id } : {}), ...f, mustContain: f.mustContain || null });
    if (e) setError(e); else onDone(check ? "Check saved." : "Check added. It runs within five minutes.");
  }
  return (
    <div className="mt-3 grid gap-3 rounded-lg border border-white/10 p-3 sm:grid-cols-3">
      <label className="text-xs text-zinc-400">Name<input value={f.name} onChange={(e) => set("name", e.target.value)} className={input} /></label>
      <label className="text-xs text-zinc-400 sm:col-span-2">Address<input value={f.url} onChange={(e) => set("url", e.target.value)} className={`${input} font-mono`} spellCheck={false} /></label>
      <label className="text-xs text-zinc-400">Method<select value={f.method} onChange={(e) => set("method", e.target.value)} className={input}><option>GET</option><option>HEAD</option></select></label>
      <label className="text-xs text-zinc-400">Expected status<span className="mt-1 flex items-center gap-1"><input type="number" value={f.expectStatusMin} onChange={(e) => set("expectStatusMin", Number(e.target.value))} className={input} />to<input type="number" value={f.expectStatusMax} onChange={(e) => set("expectStatusMax", Number(e.target.value))} className={input} /></span></label>
      <label className="text-xs text-zinc-400">Page must contain (optional)<input value={f.mustContain} onChange={(e) => set("mustContain", e.target.value)} className={input} /></label>
      <label className="text-xs text-zinc-400">Run every<select value={f.intervalMinutes} onChange={(e) => set("intervalMinutes", Number(e.target.value))} className={input}><option value={5}>5 minutes</option><option value={15}>15 minutes</option><option value={60}>hour</option></select></label>
      <label className="text-xs text-zinc-400">Timeout (ms)<input type="number" min={1000} max={10000} step={500} value={f.timeoutMs} onChange={(e) => set("timeoutMs", Number(e.target.value))} className={input} /></label>
      <label className="flex items-center gap-2 self-end text-xs text-zinc-300"><input type="checkbox" checked={f.enabled} onChange={(e) => set("enabled", e.target.checked)} />Runs</label>
      <div className="flex items-center gap-3 sm:col-span-3">
        <button type="button" onClick={() => void save()} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm">{check ? "Save check" : "Add check"}</button>
        <button type="button" onClick={() => onDone()} className="cockpit-btn cockpit-btn-sm">Cancel</button>
        {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      </div>
    </div>
  );
}

function ServiceCard({ s, data, onChanged }: { s: Service; data: Data; onChanged: (message?: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [checkForm, setCheckForm] = useState<Check | "new" | null>(null);
  const sig = s.signal;
  return (
    <li className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[15px] font-medium text-zinc-100">{s.name}</h3>
          <p className="text-xs text-zinc-400"><span className="font-mono">{s.repositoryFullName}</span> in {s.environmentName}{s.hostingAppId ? " · V19 Hosting traffic" : ""} · {ROLLBACK_MODE_LABEL[s.rollbackMode]}{s.rollbackMode !== "off" ? ` within ${s.windowMinutes} min` : ""}{s.rollbackBy ? ` (as ${s.rollbackBy})` : ""}</p>
        </div>
        <p className={`flex items-center gap-2 text-sm ${TONE[sig.verdict]}`}><span aria-hidden className={`h-2 w-2 rounded-full ${DOT[sig.verdict]}`} />{VERDICT_LABEL[sig.verdict]}</p>
      </div>
      <div className="mt-2 space-y-0.5 text-xs text-zinc-300">
        <p className="text-zinc-400">{sig.release ? <>Live release <span className="font-mono">{short(sig.release.commitSha)}</span> since {when(sig.release.liveSince)}</> : "No V19 deployment recorded for this repository and environment yet; judged on the last hour of checks."} · {sig.probes.runs} check {sig.probes.runs === 1 ? "run" : "runs"}, {sig.probes.failed} failed{sig.probes.p95Ms !== null ? `, p95 ${sig.probes.p95Ms} ms` : ""}{sig.traffic ? ` · ${sig.traffic.errors} server errors in ${sig.traffic.requests} requests${sig.traffic.p95Ms !== null ? `, p95 ${sig.traffic.p95Ms} ms` : ""}` : ""}</p>
        {sig.reasons.map((r) => <p key={r}>{r}</p>)}
      </div>

      <h4 className="mt-4 text-xs font-medium uppercase tracking-wide text-zinc-500">Checks</h4>
      {s.checks.length === 0 ? <p className="cockpit-empty-line mt-1">No checks yet. Add one so Watch has something to run.</p> : (
        <ul className="mt-1 divide-y divide-white/5 text-xs">
          {s.checks.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
              <span className="min-w-0 text-zinc-200">{c.name} <span className="font-mono text-zinc-500">{c.method} {c.url}</span></span>
              <span className="flex items-center gap-3 text-zinc-400">
                {!c.enabled ? "Paused" : c.lastRunAt === null ? "Not run yet" : <span className={c.lastOk ? "text-emerald-300" : "text-rose-300"}>{c.lastOk ? "Passed" : "Failed"} {when(c.lastRunAt)}</span>} · every {c.intervalMinutes === 60 ? "hour" : `${c.intervalMinutes} min`}
                {data.canManage && <><button type="button" onClick={() => setCheckForm(c)} className="underline">Edit</button><button type="button" onClick={async () => { if (confirm(`Remove the check ${c.name}?`)) onChanged((await post({ action: "delete_check", serviceId: s.id, id: c.id })) ?? "Check removed."); }} className="underline">Remove</button></>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {checkForm && <CheckForm service={s} check={checkForm === "new" ? null : checkForm} onDone={(m) => { setCheckForm(null); if (m) onChanged(m); }} />}

      {s.releases.length > 0 && <>
        <h4 className="mt-4 text-xs font-medium uppercase tracking-wide text-zinc-500">By release</h4>
        <table className="mt-1 w-full text-left text-xs">
          <thead className="text-zinc-500"><tr><th className="py-1 font-normal">Release</th><th className="font-normal">Live since</th><th className="font-normal">Check runs</th><th className="font-normal">Failed</th><th className="font-normal">p95</th></tr></thead>
          <tbody className="text-zinc-300">{s.releases.map((r) => <tr key={r.executionId} className="border-t border-white/5"><td className="py-1 font-mono">{short(r.commitSha)}</td><td>{when(r.liveSince)}</td><td>{r.runs}</td><td className={r.failed ? "text-rose-300" : ""}>{r.failed}</td><td>{r.p95Ms === null ? "–" : `${r.p95Ms} ms`}</td></tr>)}</tbody>
        </table>
      </>}

      {data.canManage && !editing && (
        <div className="mt-4 flex flex-wrap gap-2">
          {!checkForm && s.checks.length < 10 && <button type="button" onClick={() => setCheckForm("new")} className="cockpit-btn cockpit-btn-sm">Add check</button>}
          <button type="button" onClick={() => setEditing(true)} className="cockpit-btn cockpit-btn-sm">Settings</button>
          <button type="button" onClick={async () => { if (confirm(`Stop watching ${s.name}? Its checks and results are removed.`)) onChanged((await post({ action: "delete_service", id: s.id })) ?? "Stopped watching."); }} className="cockpit-btn cockpit-btn-sm">Stop watching</button>
        </div>
      )}
      {editing && <div className="mt-4"><ServiceForm data={data} service={s} prefillAppId={null} onDone={(m) => { setEditing(false); if (m) onChanged(m); }} /></div>}
    </li>
  );
}

function StatusPages({ data, onChanged }: { data: Data; onChanged: (message?: string) => void }) {
  const [form, setForm] = useState<{ id?: string; slug: string; title: string; serviceIds: string[]; published: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  async function save() {
    if (!form) return;
    const e = await post({ action: "save_status_page", ...form });
    if (e) setError(e); else { setForm(null); setError(null); onChanged("Status page saved."); }
  }
  return (
    <section className="mt-8">
      <h2 className="text-lg font-medium">Status pages</h2>
      <p className="mt-1 max-w-2xl text-[13px] leading-5 text-zinc-400">A public page for your customers, built with the same engine as V19&apos;s own status page: 90 days of daily bars, measured uptime and an honest &quot;not checked&quot; for hours without a check. It shows service names and status only; addresses, repositories and reasons stay private.</p>
      {data.statusPages.length > 0 && (
        <ul className="mt-3 space-y-2 text-sm">
          {data.statusPages.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 px-3 py-2">
              <span>{p.title} · {p.published ? <Link href={`/watch/${p.slug}`} className="underline" target="_blank">/watch/{p.slug}</Link> : <span className="text-zinc-400">not published</span>}</span>
              {p.published && <code className="text-xs text-zinc-500">![status]({origin}/watch/{p.slug}/badge.svg)</code>}
              {data.canManage && <span className="flex gap-3 text-xs"><button type="button" onClick={() => setForm({ id: p.id, slug: p.slug, title: p.title, serviceIds: p.serviceIds, published: p.published })} className="underline">Edit</button><button type="button" onClick={async () => { if (confirm(`Remove /watch/${p.slug}?`)) onChanged((await post({ action: "delete_status_page", id: p.id })) ?? "Status page removed."); }} className="underline">Remove</button></span>}
            </li>
          ))}
        </ul>
      )}
      {data.canManage && !form && data.services.length > 0 && <button type="button" onClick={() => setForm({ slug: "", title: "", serviceIds: data.services.map((s) => s.id), published: false })} className="cockpit-btn cockpit-btn-sm mt-3">New status page</button>}
      {form && (
        <div className="mt-3 grid gap-3 rounded-lg border border-white/10 p-3 sm:grid-cols-2">
          <label className="text-xs text-zinc-400">Title<input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className={input} placeholder="Acme status" /></label>
          <label className="text-xs text-zinc-400">Address<span className="mt-1 flex items-center gap-1 text-zinc-500">/watch/<input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase() })} className={`${input} mt-0 font-mono`} placeholder="acme" /></span></label>
          <fieldset className="text-xs text-zinc-400 sm:col-span-2"><legend>Services shown</legend>
            <div className="mt-1 flex flex-wrap gap-3">{data.services.map((s) => <label key={s.id} className="flex items-center gap-1.5 text-zinc-200"><input type="checkbox" checked={form.serviceIds.includes(s.id)} onChange={(e) => setForm({ ...form, serviceIds: e.target.checked ? [...form.serviceIds, s.id] : form.serviceIds.filter((x) => x !== s.id) })} />{s.name}</label>)}</div>
          </fieldset>
          <label className="flex items-center gap-2 text-xs text-zinc-300"><input type="checkbox" checked={form.published} onChange={(e) => setForm({ ...form, published: e.target.checked })} />Published (anyone with the address can see it)</label>
          <div className="flex items-center gap-3 sm:col-span-2">
            <button type="button" onClick={() => void save()} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm">Save page</button>
            <button type="button" onClick={() => { setForm(null); setError(null); }} className="cockpit-btn cockpit-btn-sm">Cancel</button>
            {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
          </div>
        </div>
      )}
    </section>
  );
}

/** V19 Watch: watched services with their release verdict, checks, per-release results, actions taken and status pages. */
export function WatchPanel({ prefillAppId }: { prefillAppId: string | null }) {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState<string>();
  const [adding, setAdding] = useState(Boolean(prefillAppId));
  const load = useCallback(async () => {
    const res = await fetch("/api/control/watch", { cache: "no-store" }).catch(() => null);
    const body = res ? ((await res.json().catch(() => null)) as { ok?: boolean; data?: Data } | null) : null;
    if (res?.ok && body?.ok && body.data) { setData(body.data); setFailed(false); } else setFailed(true);
  }, []);
  useEffect(() => { void load(); const t = setInterval(() => void load(), 30_000); return () => clearInterval(t); }, [load]);
  const changed = (m?: string) => { setMessage(m); void load(); };

  if (failed && !data) return <div role="alert" className="cockpit-notice mt-6"><p>Watch couldn&apos;t be read right now.</p><button type="button" onClick={() => void load()} className="cockpit-btn cockpit-btn-sm">Try again</button></div>;
  if (!data) return <p role="status" className="cockpit-loading mt-6" aria-live="polite">Loading Watch…</p>;
  return (
    <div className="mt-6">
      {message && <p role="status" className="mb-4 text-sm text-zinc-300">{message}</p>}
      <section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-medium">Services</h2>
          {data.canManage && !adding && data.environments.length > 0 && <button type="button" onClick={() => setAdding(true)} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm">Watch a service</button>}
        </div>
        {data.environments.length === 0 && <p className="mt-2 text-sm text-zinc-400">Add an environment in <Link href="/control/governance" className="underline">Governance</Link> first: Watch ties every check to the release live in an environment.</p>}
        {adding && <div className="mt-3 rounded-xl border border-white/10 p-4"><ServiceForm data={data} service={null} prefillAppId={prefillAppId} onDone={(m) => { setAdding(false); if (m) changed(m); }} /></div>}
        {data.services.length === 0 && !adding && data.environments.length > 0 && <p className="mt-2 text-sm text-zinc-400">Nothing watched yet. Watch a service to get a verdict for every release, beside the monitoring tools you connect in <Link href="/control/integrations" className="underline">Integrations</Link>.</p>}
        <ul className="mt-3 space-y-4">{data.services.map((s) => <ServiceCard key={s.id} s={s} data={data} onChanged={changed} />)}</ul>
      </section>

      {data.triggers.length > 0 && (
        <section className="mt-8">
          <h2 className="text-lg font-medium">Failing releases Watch acted on</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {data.triggers.map((t) => (
              <li key={t.id} className="rounded-lg border border-white/10 px-3 py-2">
                <p className="text-zinc-100">{t.serviceName} · {TRIGGER_OUTCOME_LABEL[t.outcome] ?? t.outcome}{t.detail ? ` (${t.detail.replace(/_/g, " ")})` : ""} · <span className="text-zinc-400">{when(t.createdAt)}</span></p>
                {t.reasons.map((r) => <p key={r} className="text-xs text-zinc-400">{r}</p>)}
              </li>
            ))}
          </ul>
        </section>
      )}

      <StatusPages data={data} onChanged={changed} />
      <p className="mt-8 text-xs leading-5 text-zinc-500">Failure kinds: {(Object.keys(FAILURE_LABEL) as CheckFailure[]).map((k) => FAILURE_LABEL[k]).join(", ")}. Checks come from V19&apos;s servers in the US. Read the verdict from pipelines with <span className="font-mono">GET /api/v1/watch/signal</span> (API key scope release_gate:read).</p>
    </div>
  );
}
