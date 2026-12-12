"use client";

import { PageIncidents, type PageIncidentsData } from "./PageIncidents";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { MetricChecks, type MetricCheck } from "./MetricChecks";
import { Heartbeats, type Heartbeat } from "./Heartbeats";
import { FAILURE_LABEL, nextAction, releaseRowVerdict, ROLLBACK_MODE_LABEL, TRIGGER_OUTCOME_LABEL, urgencyRank, VERDICT_LABEL, type CheckFailure, type RollbackMode, type TriggerOutcome, type WatchVerdict } from "@/lib/watch/watchKernel";
import { durationWords } from "@/lib/watch/watchOutages";
import { MuteControl, WatchAlerts, type AlertsView, type Outage } from "./WatchAlerts";

type Check = { id: string; name: string; url: string; method: string; expectStatusMin: number; expectStatusMax: number; mustContain: string | null; timeoutMs: number; intervalMinutes: number; enabled: boolean; lastRunAt: string | null; lastOk: boolean | null; recent: Array<{ at: string; ok: boolean; latencyMs: number | null; failure: string | null; statusCode: number | null }>; downSince: string | null; uptime30d: { runs: number; failed: number; percent: number | null } | null;
  rules?: { maxLatencyMs: number | null; mustNotContain: string | null; jsonPath: string | null; jsonExpect: string | null; certMinDays: number | null } | null; rulesSummary?: string | null; headerNames?: string[]; certDaysLeft?: number | null; rulesKnown?: boolean };
type ReleaseRow = { executionId: string; commitSha: string | null; liveSince: string | null; runs: number; failed: number; p95Ms: number | null };
type Service = {
  id: string; name: string; environmentId: string; environmentName: string; repositoryFullName: string; hostingAppId: string | null; rollbackMode: RollbackMode; windowMinutes: number; rollbackBy: string | null; alertsMutedUntil: string | null;
  signal: { verdict: WatchVerdict; reasons: string[]; release: { executionId: string; commitSha: string | null; liveSince: string } | null; probes: { runs: number; failed: number; p95Ms: number | null }; traffic: { requests: number; errors: number; p95Ms: number | null } | null };
  previous: { commitSha: string | null; liveSince: string } | null; currentOutcome: TriggerOutcome | null;
  checks: Check[]; releases: ReleaseRow[]; metricChecks: MetricCheck[] | null;
};
type Trigger = { id: string; serviceName: string; executionId: string; action: string; outcome: TriggerOutcome; detail: string | null; reasons: string[]; createdAt: string };
type Page = { id: string; slug: string; title: string; serviceIds: string[]; published: boolean };
type Data = { canManage: boolean; services: Service[]; statusPages: Page[]; triggers: Trigger[]; environments: Array<{ id: string; name: string; slug: string }>; hostingApps: Array<{ id: string; name: string; repositoryFullName: string }>; alerts: AlertsView | null; outages: Outage[] | null; pageIncidents?: PageIncidentsData; heartbeats?: Heartbeat[] | null; readAt: string };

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

const CHECK_SAVE_ERROR: Record<string, string> = {
  headers_invalid: "Headers need a name and a value (up to 5, no Host, Content-Length or Connection, no line breaks).",
  max_latency_invalid: "The response-time limit must be 100 to 10,000 ms and below the timeout.",
  must_not_contain_invalid: "Text that must not appear: up to 100 characters, and not on a HEAD check.",
  json_invalid: "JSON value: a path like status or checks.db.status, and the value it must have. Not on a HEAD check.",
  cert_days_invalid: "Certificate days left must be 1 to 90.",
  rules_not_saved: "The extra checks couldn't be saved just now. Nothing was changed; try again.",
};

/** The deeper rules, folded away until wanted. Header values are write-only: a saved check shows header names only. */
function MoreChecks({ check, r, setR }: { check: Check | null; r: RulesForm; setR: (next: RulesForm) => void }) {
  const set = <K extends keyof RulesForm>(k: K, v: RulesForm[K]) => setR({ ...r, [k]: v });
  const saved = check?.headerNames ?? [];
  return (
    <details className="sm:col-span-3" open={Boolean(check?.rulesSummary)}>
      <summary className="cursor-pointer text-xs text-zinc-300">More checks: headers, response time, JSON, certificate</summary>
      <div className="mt-2 grid gap-3 sm:grid-cols-3">
        <label className="text-xs text-zinc-400">Must answer within (ms)<input type="number" min={100} max={10000} step={50} value={r.maxLatencyMs} onChange={(e) => set("maxLatencyMs", e.target.value)} className={input} placeholder="No limit" /></label>
        <label className="text-xs text-zinc-400">Page must not contain<input value={r.mustNotContain} onChange={(e) => set("mustNotContain", e.target.value)} className={input} placeholder="for example maintenance" /></label>
        <label className="text-xs text-zinc-400">Certificate must have at least<span className="mt-1 flex items-center gap-1"><input type="number" min={1} max={90} value={r.certMinDays} onChange={(e) => set("certMinDays", e.target.value)} className={input} placeholder="—" />days left</span></label>
        <label className="text-xs text-zinc-400">JSON value at<input value={r.jsonPath} onChange={(e) => set("jsonPath", e.target.value)} className={`${input} font-mono`} placeholder="status" spellCheck={false} /></label>
        <label className="text-xs text-zinc-400">must be<input value={r.jsonExpect} onChange={(e) => set("jsonExpect", e.target.value)} className={`${input} font-mono`} placeholder="ok" spellCheck={false} /></label>
        <div className="text-xs text-zinc-400 sm:col-span-3">
          <p>Request headers (up to 5, for example a token your health page needs). Values are stored sealed and never shown again.</p>
          {saved.length > 0 && !r.replaceHeaders && <p className="mt-1 text-zinc-300">Sends {saved.join(", ")}. <button type="button" onClick={() => setR({ ...r, replaceHeaders: true, headers: [{ name: "", value: "" }] })} className="underline">Replace headers</button></p>}
          {(saved.length === 0 || r.replaceHeaders) && (
            <div className="mt-1 grid gap-1">
              {r.headers.map((h, i) => (
                <span key={i} className="flex items-center gap-1">
                  <input aria-label={`Header ${i + 1} name`} value={h.name} onChange={(e) => setR({ ...r, headers: r.headers.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} className={`${input} font-mono`} placeholder="Authorization" spellCheck={false} />
                  <input aria-label={`Header ${i + 1} value`} type="password" value={h.value} onChange={(e) => setR({ ...r, headers: r.headers.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })} className={`${input} font-mono`} placeholder="Value" autoComplete="off" />
                  <button type="button" onClick={() => setR({ ...r, headers: r.headers.filter((_, j) => j !== i) })} className="underline">Remove</button>
                </span>
              ))}
              {r.headers.length < 5 && <button type="button" onClick={() => setR({ ...r, headers: [...r.headers, { name: "", value: "" }] })} className="justify-self-start underline">Add a header</button>}
            </div>
          )}
        </div>
      </div>
    </details>
  );
}

type RulesForm = { maxLatencyMs: string; mustNotContain: string; jsonPath: string; jsonExpect: string; certMinDays: string; headers: Array<{ name: string; value: string }>; replaceHeaders: boolean };
const str = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));

function CheckForm({ service, check, onDone }: { service: Service; check: Check | null; onDone: (message?: string) => void }) {
  const [r, setR] = useState<RulesForm>({ maxLatencyMs: str(check?.rules?.maxLatencyMs), mustNotContain: check?.rules?.mustNotContain ?? "", jsonPath: check?.rules?.jsonPath ?? "", jsonExpect: check?.rules?.jsonExpect ?? "", certMinDays: str(check?.rules?.certMinDays), headers: [], replaceHeaders: false });
  const [f, setF] = useState({ name: check?.name ?? "Home page", url: check?.url ?? "https://", method: check?.method ?? "GET", expectStatusMin: check?.expectStatusMin ?? 200, expectStatusMax: check?.expectStatusMax ?? 399, mustContain: check?.mustContain ?? "", timeoutMs: check?.timeoutMs ?? 5000, intervalMinutes: check?.intervalMinutes ?? 5, enabled: check?.enabled ?? true });
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  async function save() {
    const headers = r.headers.filter((h) => h.name.trim() || h.value.trim());
    // Headers are sent only when typed (or when replacing), so saving the form never wipes headers it can't show.
    const sendHeaders = !check?.headerNames?.length || r.replaceHeaders;
    const e = await post({ action: "save_check", serviceId: service.id, ...(check ? { id: check.id } : {}), ...f, mustContain: f.mustContain || null,
      maxLatencyMs: r.maxLatencyMs || null, mustNotContain: r.mustNotContain || null, jsonPath: r.jsonPath || null, jsonExpect: r.jsonExpect || null, certMinDays: r.certMinDays || null,
      ...(sendHeaders ? { headers } : {}) });
    if (e) setError(CHECK_SAVE_ERROR[e] ?? e); else onDone(check ? "Check saved." : "Check added. It runs within five minutes.");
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
      <MoreChecks check={check} r={r} setR={setR} />
      <div className="flex items-center gap-3 sm:col-span-3">
        <button type="button" onClick={() => void save()} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm">{check ? "Save check" : "Add check"}</button>
        <button type="button" onClick={() => onDone()} className="cockpit-btn cockpit-btn-sm">Cancel</button>
        {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      </div>
    </div>
  );
}

const ago = (iso: string | null, now: number) => {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : when(iso);
};
const RUN_FAILURE: Record<string, string> = { ran_recently: "It ran less than 30 seconds ago. Give it a moment.", not_found: "That check is gone. The board refreshes now.", rules_unreadable: "Its extra checks couldn't be read just now, so it didn't run. Try again." };
const ROLLBACK_ERROR: Record<string, string> = {
  no_release: "There's no V19 deployment of this repository in the environment to roll back.",
  no_earlier_release: "There's no earlier good release to go back to.",
  already_rolling_back: "A rollback for this release has already started.",
  not_found: "That service is gone. The board refreshes now.",
  forbidden_role: "Your role can't roll back.",
};

/** The last day of runs for one check as a strip: height is response time, a failed run is a full red mark. */
function RunStrip({ runs }: { runs: Check["recent"] }) {
  if (!runs.length) return <span className="text-zinc-500">No runs in the last day</span>;
  const top = Math.max(...runs.map((r) => r.latencyMs ?? 0), 1);
  return (
    <span className="inline-flex h-5 items-end gap-[2px]" role="img" aria-label={`Last ${runs.length} runs: ${runs.filter((r) => !r.ok).length} failed`}>
      {runs.map((r, i) => (
        <span key={i} title={`${when(r.at)} · ${r.ok ? `passed${r.latencyMs !== null ? ` in ${r.latencyMs} ms` : ""}` : FAILURE_LABEL[r.failure as CheckFailure] ?? "failed"}${r.statusCode ? ` · HTTP ${r.statusCode}` : ""}`}
          className={`w-[4px] rounded-[1px] ${r.ok ? "bg-emerald-400/70" : "bg-rose-400"}`}
          style={{ height: r.ok ? `${Math.max(20, Math.round(((r.latencyMs ?? 0) / top) * 100))}%` : "100%" }} />
      ))}
    </span>
  );
}

const certWords = (days: number) => (days < 0 ? "certificate expired" : days === 0 ? "certificate expires today" : `certificate expires in ${days} ${days === 1 ? "day" : "days"}`);

function CheckRow({ c, s, data, onEdit, onChanged, now }: { c: Check; s: Service; data: Data; onEdit: () => void; onChanged: (message?: string) => void; now: number }) {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{ text: string; ok: boolean } | null>(null);
  async function runNow() {
    setRunning(true); setResult(null);
    const res = await fetch("/api/control/watch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "run_check", id: c.id }) }).catch(() => null);
    const body = res ? ((await res.json().catch(() => null)) as { ok?: boolean; error?: string; result?: { ok: boolean; latencyMs: number | null; failure: string | null; statusCode: number | null } } | null) : null;
    setRunning(false);
    if (res?.ok && body?.ok && body.result) {
      const r = body.result;
      setResult({ ok: r.ok, text: r.ok ? `Passed${r.latencyMs !== null ? ` in ${r.latencyMs} ms` : ""}${r.statusCode ? ` (HTTP ${r.statusCode})` : ""}` : `Failed: ${FAILURE_LABEL[r.failure as CheckFailure] ?? "no answer"}${r.statusCode ? ` (HTTP ${r.statusCode})` : ""}` });
      onChanged();
    } else setResult({ ok: false, text: RUN_FAILURE[body?.error ?? ""] ?? "It couldn't run right now. Try again." });
  }
  return (
    <li className="grid gap-1 py-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
      <span className="min-w-0">
        <span className="flex items-center gap-2 text-zinc-100"><span aria-hidden className={`h-1.5 w-1.5 rounded-full ${!c.enabled ? "bg-zinc-600" : c.lastOk === null ? "bg-zinc-500" : c.lastOk ? "bg-emerald-400" : "bg-rose-400"}`} />{c.name}<span className="truncate font-mono text-zinc-500">{c.method} {c.url}</span></span>
        <span className="mt-0.5 block text-zinc-400">{!c.enabled ? "Paused" : c.lastRunAt === null ? "Runs within five minutes" : `${c.lastOk ? "Passed" : "Failed"} ${ago(c.lastRunAt, now)}`} · every {c.intervalMinutes === 60 ? "hour" : `${c.intervalMinutes} min`}{c.uptime30d?.percent != null ? ` · ${c.uptime30d.percent}% of ${c.uptime30d.runs} runs passed in 30 days` : ""}
          {c.enabled && c.downSince && <span className="ml-2 text-rose-300">Down for {durationWords(now - new Date(c.downSince).getTime())}</span>}
          {result && <span role="status" className={result.ok ? "ml-2 text-emerald-300" : "ml-2 text-rose-300"}>{result.text}</span>}</span>
        {(c.rulesSummary || c.certDaysLeft != null) && <span className="mt-0.5 block text-zinc-400">{c.rulesSummary ? `Also checks: ${c.rulesSummary}` : ""}{c.rulesSummary && c.certDaysLeft != null ? " · " : ""}{c.certDaysLeft != null && <span className={c.rules?.certMinDays != null && c.certDaysLeft < c.rules.certMinDays ? "text-rose-300" : ""}>{certWords(c.certDaysLeft)}</span>}</span>}
        {c.rulesKnown === false && <span className="mt-0.5 block text-zinc-400">Its extra checks couldn&apos;t be read just now.</span>}
      </span>
      <span className="flex flex-wrap items-center gap-3 text-zinc-400">
        <RunStrip runs={c.recent} />
        {data.canManage && c.enabled && <button type="button" disabled={running} onClick={() => void runNow()} className="cockpit-btn cockpit-btn-sm disabled:opacity-60">{running ? "Running…" : "Run now"}</button>}
        {data.canManage && <><button type="button" onClick={onEdit} className="underline">Edit</button><button type="button" onClick={async () => { if (confirm(`Remove the check ${c.name}?`)) onChanged((await post({ action: "delete_check", serviceId: s.id, id: c.id })) ?? "Check removed."); }} className="underline">Remove</button></>}
      </span>
    </li>
  );
}

/** Newest release first; the live one leads. Each tile carries its own verdict from its check runs. */
function ReleaseRibbon({ s, now }: { s: Service; now: number }) {
  const liveId = s.signal.release?.executionId ?? null;
  const tiles = s.releases.length ? s.releases : [];
  if (!tiles.length) return null;
  return (
    <ol className="mt-3 flex gap-2 overflow-x-auto pb-1" aria-label="Releases, newest first">
      {tiles.map((r) => {
        const live = r.executionId === liveId;
        const v = live ? s.signal.verdict : releaseRowVerdict(r);
        return (
          <li key={r.executionId} className={`min-w-[150px] rounded-md border px-3 py-2 text-xs ${live ? "border-white/25 bg-white/[0.04]" : "border-white/10"}`}>
            <span className="flex items-center justify-between gap-2"><span className="font-mono text-zinc-100">{short(r.commitSha)}</span>{live && <span className="rounded-full bg-white/10 px-1.5 text-[11px] uppercase tracking-wide text-zinc-200">Live</span>}</span>
            <span className={`mt-1 flex items-center gap-1.5 ${TONE[v]}`}><span aria-hidden className={`h-1.5 w-1.5 rounded-full ${DOT[v]}`} />{VERDICT_LABEL[v]}</span>
            <span className="mt-1 block text-zinc-400">{r.failed}/{r.runs} failed{r.p95Ms !== null ? ` · p95 ${r.p95Ms} ms` : ""}</span>
            <span className="block text-zinc-500">{ago(typeof r.liveSince === "string" ? r.liveSince : null, now)}</span>
          </li>
        );
      })}
    </ol>
  );
}

function NextStep({ s, data, onAddCheck, onChanged }: { s: Service; data: Data; onAddCheck: () => void; onChanged: (message?: string) => void }) {
  const action = nextAction({ verdict: s.signal.verdict, checks: s.checks.length, enabledChecks: s.checks.filter((c) => c.enabled).length, hasPrevious: Boolean(s.previous), previousCommit: s.previous?.commitSha ?? null, currentOutcome: s.currentOutcome, canManage: data.canManage });
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { if (!confirming) return; const t = setTimeout(() => setConfirming(false), 8000); return () => clearTimeout(t); }, [confirming]);
  if (action.kind === "none") return null;
  async function rollBack() {
    setBusy(true); setNote(null);
    const res = await fetch("/api/control/watch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "roll_back", serviceId: s.id }) }).catch(() => null);
    const body = res ? ((await res.json().catch(() => null)) as { ok?: boolean; error?: string; outcome?: TriggerOutcome; detail?: string | null } | null) : null;
    setBusy(false); setConfirming(false);
    if (res?.ok && body?.ok && body.outcome) onChanged(`${s.name}: ${TRIGGER_OUTCOME_LABEL[body.outcome]}${body.detail && body.outcome === "rollback_refused" ? ` (${body.detail.replace(/_/g, " ")})` : ""}.`);
    else setNote(ROLLBACK_ERROR[body?.error ?? ""] ?? "The rollback couldn't start. Try again.");
  }
  const urgent = action.kind === "roll_back";
  return (
    <div className={`mt-3 flex flex-wrap items-center gap-3 rounded-md border px-3 py-2 text-xs ${urgent ? "border-rose-400/30 bg-rose-400/[0.04]" : "border-white/10"}`}>
      <span className="min-w-0 flex-1 text-zinc-300"><span className="font-medium text-zinc-100">{action.label}.</span> {action.detail}</span>
      {action.kind === "roll_back" && (confirming
        ? <><button type="button" disabled={busy} onClick={() => void rollBack()} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm disabled:opacity-60">{busy ? "Starting…" : "Yes, roll back"}</button><button type="button" disabled={busy} onClick={() => setConfirming(false)} className="cockpit-btn cockpit-btn-sm">Not now</button></>
        : <button type="button" onClick={() => setConfirming(true)} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm">{action.label}</button>)}
      {action.kind === "add_check" && <button type="button" onClick={onAddCheck} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm">Add check</button>}
      {note && <p role="alert" className="w-full text-rose-300">{note}</p>}
    </div>
  );
}

function ServiceCard({ s, data, onChanged, now }: { s: Service; data: Data; onChanged: (message?: string) => void; now: number }) {
  const [editing, setEditing] = useState(false);
  const [checkForm, setCheckForm] = useState<Check | "new" | null>(null);
  const sig = s.signal;
  return (
    <li id={`watch-${s.id}`} className={`rounded-xl border bg-white/[0.02] p-4 ${sig.verdict === "failing" ? "border-rose-400/30" : "border-white/10"}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[15px] font-medium text-zinc-100">{s.name}</h3>
          <p className="text-xs text-zinc-400"><span className="font-mono">{s.repositoryFullName}</span> in {s.environmentName}{s.hostingAppId ? " · with V19 Hosting traffic" : ""} · {ROLLBACK_MODE_LABEL[s.rollbackMode]}{s.rollbackMode !== "off" ? ` within ${s.windowMinutes} min` : ""}{s.rollbackBy ? ` (as ${s.rollbackBy})` : ""}</p>
        </div>
        <p className={`flex items-center gap-2 rounded-full border border-white/10 px-2.5 py-0.5 text-sm ${TONE[sig.verdict]}`}><span aria-hidden className={`h-2 w-2 rounded-full ${DOT[sig.verdict]}`} />{VERDICT_LABEL[sig.verdict]}</p>
      </div>
      <p className="mt-2 text-xs text-zinc-400">{sig.release ? <>Live release <span className="font-mono text-zinc-200">{short(sig.release.commitSha)}</span>, went live {ago(sig.release.liveSince, now)}</> : "No V19 deployment of this repository here yet, so Watch judges the last hour of checks."} · {sig.probes.runs} check {sig.probes.runs === 1 ? "run" : "runs"}, {sig.probes.failed} failed{sig.probes.p95Ms !== null ? `, p95 ${sig.probes.p95Ms} ms` : ""}{sig.traffic ? ` · ${sig.traffic.errors} server errors in ${sig.traffic.requests} requests` : ""}</p>
      {sig.reasons.length > 0 && <ul className="mt-1 space-y-0.5 text-xs text-zinc-300">{sig.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
      <NextStep s={s} data={data} onAddCheck={() => setCheckForm("new")} onChanged={onChanged} />
      <ReleaseRibbon s={s} now={now} />

      {s.checks.length > 0 && <ul className="mt-3 divide-y divide-white/5 text-xs">{s.checks.map((c) => <CheckRow key={c.id} c={c} s={s} data={data} now={now} onEdit={() => setCheckForm(c)} onChanged={onChanged} />)}</ul>}
      {checkForm && <CheckForm service={s} check={checkForm === "new" ? null : checkForm} onDone={(m) => { setCheckForm(null); if (m) onChanged(m); }} />}
      <MetricChecks serviceId={s.id} checks={s.metricChecks} hostingLinked={!!s.hostingAppId} canManage={data.canManage && !editing} onChanged={onChanged} />
      <Heartbeats serviceId={s.id} heartbeats={data.heartbeats === undefined ? [] : data.heartbeats} canManage={data.canManage && !editing} onChanged={onChanged} />

      {data.canManage && !editing && (
        <div className="mt-3 flex flex-wrap gap-3 text-xs text-zinc-400">
          {!checkForm && s.checks.length > 0 && s.checks.length < 10 && <button type="button" onClick={() => setCheckForm("new")} className="underline">Add check</button>}
          <button type="button" onClick={() => setEditing(true)} className="underline">Settings</button>
          {s.checks.length > 0 && <MuteControl serviceId={s.id} mutedUntil={s.alertsMutedUntil} onChanged={onChanged} />}
          <button type="button" onClick={async () => { if (confirm(`Stop watching ${s.name}? Its checks and results are removed.`)) onChanged((await post({ action: "delete_service", id: s.id })) ?? "Stopped watching."); }} className="underline">Stop watching</button>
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
            <PageIncidents page={p} services={data.services} data={data.pageIncidents === undefined ? { incidents: [], subscribers: {} } : data.pageIncidents} canManage={data.canManage} onChanged={onChanged} />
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

const PULSE: Array<{ verdict: WatchVerdict; word: string }> = [
  { verdict: "failing", word: "failing" }, { verdict: "degraded", word: "degraded" }, { verdict: "unknown", word: "waiting for data" }, { verdict: "healthy", word: "healthy" },
];

/** V19 Watch as a live board: urgent services first with their next step in place, each release as a tile, every check with its last day of runs. */
export function WatchPanel({ prefillAppId }: { prefillAppId: string | null }) {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState<string>();
  const [adding, setAdding] = useState(Boolean(prefillAppId));
  const [now, setNow] = useState(() => Date.now());
  const load = useCallback(async () => {
    const res = await fetch("/api/control/watch", { cache: "no-store" }).catch(() => null);
    const body = res ? ((await res.json().catch(() => null)) as { ok?: boolean; data?: Data } | null) : null;
    if (res?.ok && body?.ok && body.data) { setData(body.data); setFailed(false); } else setFailed(true);
    setNow(Date.now());
  }, []);
  useEffect(() => {
    void load();
    const poll = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 30_000);
    const tick = setInterval(() => setNow(Date.now()), 5_000);
    const back = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", back);
    return () => { clearInterval(poll); clearInterval(tick); document.removeEventListener("visibilitychange", back); };
  }, [load]);
  const changed = (m?: string) => { if (m) setMessage(m); void load(); };
  const services = useMemo(() => (data ? [...data.services].sort((a, b) => urgencyRank(a.signal.verdict) - urgencyRank(b.signal.verdict)) : []), [data]);

  if (failed && !data) return <div role="alert" className="cockpit-notice mt-6"><p>Watch couldn&apos;t be read right now.</p><button type="button" onClick={() => void load()} className="cockpit-btn cockpit-btn-sm">Try again</button></div>;
  if (!data) return <p role="status" className="cockpit-loading mt-6" aria-live="polite">Loading Watch…</p>;
  const counts = PULSE.map((p) => ({ ...p, n: data.services.filter((s) => s.signal.verdict === p.verdict).length })).filter((p) => p.n > 0);
  const readSeconds = Math.max(0, Math.round((now - new Date(data.readAt).getTime()) / 1000));
  const stale = failed || readSeconds > 90;
  return (
    <div className="mt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm" aria-live="polite">
          {counts.length === 0 ? <span className="text-zinc-400">Nothing watched yet</span> : counts.map((p) => <a key={p.verdict} href={`#watch-${services.find((s) => s.signal.verdict === p.verdict)?.id ?? ""}`} className={`flex items-center gap-1.5 ${TONE[p.verdict]}`}><span aria-hidden className={`h-2 w-2 rounded-full ${DOT[p.verdict]}`} />{p.n} {p.word}</a>)}
        </p>
        <span className="flex items-center gap-3 text-xs text-zinc-500">
          <span className="flex items-center gap-1.5"><span aria-hidden className={`h-1.5 w-1.5 rounded-full ${stale ? "bg-zinc-500" : "bg-emerald-400"}`} />{stale ? `Couldn't refresh · last read ${ago(data.readAt, now)}` : `Live · read ${readSeconds < 10 ? "just now" : `${readSeconds} s ago`}`}</span>
          {stale && <button type="button" onClick={() => void load()} className="underline">Refresh</button>}
          {data.canManage && !adding && data.environments.length > 0 && <button type="button" onClick={() => setAdding(true)} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm">Watch a service</button>}
        </span>
      </div>
      {message && <p role="status" className="mt-3 text-sm text-zinc-200">{message}</p>}

      {data.environments.length === 0 && <p className="mt-4 text-sm text-zinc-400">Add an environment in <Link href="/control/governance" className="underline">Governance</Link> first: Watch ties every check to the release live in an environment.</p>}
      {adding && <div className="mt-4 rounded-xl border border-white/10 p-4"><ServiceForm data={data} service={null} prefillAppId={prefillAppId} onDone={(m) => { setAdding(false); if (m) changed(m); }} /></div>}
      {data.services.length === 0 && !adding && data.environments.length > 0 && <p className="mt-4 text-sm text-zinc-400">Watch a service to get a verdict for every release, beside the monitoring tools you connect in <Link href="/control/integrations" className="underline">Integrations</Link>.</p>}
      <ul className="mt-4 space-y-4">{services.map((s) => <ServiceCard key={s.id} s={s} data={data} onChanged={changed} now={now} />)}</ul>

      {data.triggers.length > 0 && (
        <section className="mt-8">
          <h2 className="text-lg font-medium">What Watch did</h2>
          <ol className="mt-3 border-l border-white/10 pl-4 text-sm">
            {data.triggers.map((t) => (
              <li key={t.id} className="relative pb-3">
                <span aria-hidden className={`absolute -left-[21px] top-1.5 h-2 w-2 rounded-full ${t.outcome === "rollback_started" ? "bg-emerald-400" : t.outcome === "notified" || t.outcome === "rollback_waiting_approval" ? "bg-zinc-300" : "bg-rose-400"}`} />
                <p className="text-zinc-100">{t.serviceName}: {TRIGGER_OUTCOME_LABEL[t.outcome] ?? t.outcome}{t.action === "manual_rollback" ? " (by hand)" : ""}{t.detail && t.outcome !== "rollback_started" ? ` · ${t.detail.replace(/_/g, " ")}` : ""} <span className="text-xs text-zinc-500">{ago(t.createdAt, now)}</span></p>
                {t.detail && t.outcome === "rollback_started" && <p className="mt-0.5 text-xs text-zinc-400">{t.detail}</p>}
                {t.reasons.map((r) => <p key={r} className="text-xs text-zinc-400">{r}</p>)}
              </li>
            ))}
          </ol>
        </section>
      )}

      <WatchAlerts alerts={data.alerts} outages={data.outages} canManage={data.canManage} now={now} onChanged={changed} />
      <StatusPages data={data} onChanged={changed} />
      <p className="mt-8 text-xs leading-5 text-zinc-500">Failure kinds: {(Object.keys(FAILURE_LABEL) as CheckFailure[]).map((k) => FAILURE_LABEL[k]).join(", ")}. Checks come from V19&apos;s servers in the US. Read the verdict from pipelines with <span className="font-mono">GET /api/v1/watch/signal</span> (API key scope <span className="font-mono">release_gate:read</span>).</p>
    </div>
  );
}
