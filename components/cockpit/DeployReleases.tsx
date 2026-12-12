"use client";
/**
 * Releases and lifecycles of deploy processes. New-era flow rules: what needs a person first (paused runs), one
 * plain next-step sentence per release, the plan of what runs where shown before anything runs, instant feedback on
 * every press, and a refresh while something is live that says so when it fails. Docs: docs/product/deploy-processes.md.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Reach } from "@/components/cockpit/Reach";
import { reachSeenFor } from "@/lib/reach/reachSeen";
import { nextStep, type LifecyclePhase, type PhaseProgress } from "@/lib/deployProcess/lifecycleKernel";
import { DRIFT_SENTENCE, runSentence, VERIFY_REASON_SENTENCE, type RunPart, type RunStatus, type VariableDrift } from "@/lib/deployProcess/releaseKernel";

interface Env { id: string; name: string; tier: string }
interface Lifecycle { slug: string; name: string; phases: LifecyclePhase[] }
interface Pause { runId: string; release: string; process: string; environmentId: string; pause: string; since: string }
interface Overview { lifecycles: Lifecycle[]; environments: Env[]; pauses: Pause[] | null; canEdit: boolean }
interface ProcessReleases {
  process: { slug: string; name: string; repositoryFullName: string | null; currentVersion: number };
  lifecycle: Lifecycle | null;
  releases: Array<{ version: string; commitSha: string; sourceRef: string; processVersion: number; createdAt: string; notes: string | null; environmentsReached: number }>;
  suggestedVersion: string; canEdit: boolean;
}
interface PartPlan { steps: Array<{ name: string; timeoutMinutes: number; run: string }>; stepSlugs: string[]; secrets: string[]; pauseAfter: { name: string; instructions: string; verifyMinutes?: number } | null }
interface EnvPlan { environmentId: string; environment: string; tier: string; may: { ok: true } | { ok: false; message: string }; compiled: { ok: boolean; problems: Array<{ stepSlug: string | null; message: string }>; notes: string[]; parts: PartPlan[]; skipped: Array<{ slug: string; reason: string }> } }
interface RunRow { id: string; environmentId: string; environment: string; status: RunStatus; part: number; parts: RunPart[]; startedByUserId: string; reason: string | null; createdAt: string }
interface ReleaseData {
  process: { slug: string; name: string };
  release: { version: string; commitSha: string; sourceRef: string; sourceKind: string; repositoryFullName: string; processVersion: number; digest: string; notes: string | null; createdAt: string; processChangedSince: boolean };
  progress: PhaseProgress[]; plans: EnvPlan[]; drift: Record<string, VariableDrift>; runs: RunRow[]; canEdit: boolean; userId: string;
}

const ERRORS: Record<string, string> = {
  workspace_admin_required: "Only owners and admins can do this.",
  lifecycle_invalid: "Fix the phases listed below.",
  lifecycle_name_invalid: "The short name is lower-case letters, digits and dashes, and the lifecycle needs a name.",
  version_invalid: "That version can't be used.",
  source_ref_not_found: "That tag or branch wasn't found in the repository.",
  github_unavailable: "GitHub isn't connected for this repository.",
  release_run_active: "This release is already deploying there.",
  earlier_phase_not_proven: "An earlier phase isn't proven yet.",
  process_not_runnable: "These steps can't run on the V19 Runner here yet.",
  deploy_process_needs_runner_target: "This environment has no V19 Runner target for the repository. Set one in desktop Settings → Environments.",
  release_commit_moved: "The release's branch has moved since the release was made, so V19 won't deploy it. Make releases from tags.",
  pause_not_yours: "You can't answer this pause.",
  note_required: "Say in a few words what you checked.",
  run_not_waiting: "Someone already answered this pause.",
  releases_not_installed: "Releases aren't switched on in this installation yet.",
};
const input = "mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100";
const key = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
const ago = (iso: string) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000)); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };

async function call(body: Record<string, unknown>) {
  const res = await fetch("/api/control/deploy-releases", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key() }, body: JSON.stringify(body) }).catch(() => null);
  const json = res ? await res.json().catch(() => null) as { ok?: boolean; data?: unknown; error?: string; message?: string; issues?: Array<{ message: string }>; problems?: Array<{ message: string }> } | null : null;
  const okay = !!(res?.ok && json?.ok);
  const text = okay ? "" : json?.message ?? ERRORS[json?.error ?? ""] ?? (json?.error ? `Refused: ${json.error.replace(/_/g, " ")}.` : "That didn't go through. Try again.");
  return { ok: okay, status: res?.status ?? 0, data: json?.data, text, details: (json?.issues ?? json?.problems ?? []).map((i) => i.message) };
}

async function read<T>(url: string): Promise<T | null> {
  const res = await fetch(url, { cache: "no-store" }).catch(() => null);
  const body = res ? await res.json().catch(() => null) as { ok?: boolean; data?: T } | null : null;
  return body?.ok && body.data ? body.data : null;
}

export function DeployReleases({ initialProcess, initialVersion }: { initialProcess: string | null; initialVersion: string | null }) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [failed, setFailed] = useState(false);
  const [processSlug, setProcessSlug] = useState(initialProcess);
  const [version, setVersion] = useState(initialVersion);
  const [processes, setProcesses] = useState<Array<{ slug: string; name: string }>>([]);
  const loadOverview = useCallback(async () => {
    const [o, p] = await Promise.all([read<Overview>("/api/control/deploy-releases"), read<{ processes: Array<{ slug: string; name: string }> }>("/api/control/deploy-processes")]);
    setFailed(!o);
    if (o) setOverview(o);
    if (p) setProcesses(p.processes);
  }, []);
  useEffect(() => { void loadOverview(); }, [loadOverview]);
  const go = (p: string | null, v: string | null) => {
    setProcessSlug(p); setVersion(v);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", "releases");
    if (p) url.searchParams.set("process", p); else url.searchParams.delete("process");
    if (v) url.searchParams.set("version", v); else url.searchParams.delete("version");
    window.history.replaceState(null, "", url);
  };
  const envName = (id: string) => overview?.environments.find((e) => e.id === id)?.name ?? "an environment";

  return (
    <div className="mt-6 space-y-8">
      {failed && <div role="alert" className="cockpit-notice"><p>Releases could not be read.</p><button type="button" onClick={() => void loadOverview()} className="cockpit-btn cockpit-btn-sm">Try again</button></div>}
      {overview?.pauses === null && <p className="text-xs text-zinc-500">V19 can't say right now whether a release is waiting for a person.</p>}
      {!!overview?.pauses?.length && (
        <section aria-labelledby="pauses-heading" className="rounded-xl border border-white/15 p-4">
          <h2 id="pauses-heading" className="text-sm font-medium text-zinc-100">Waiting for a person</h2>
          <ul className="mt-2 space-y-2">{overview.pauses.map((p) => (
            <li key={p.runId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-zinc-300">Release {p.release} of {p.process} in {envName(p.environmentId)} waits at &ldquo;{p.pause}&rdquo;, since {ago(p.since)}.</span>
              <button type="button" onClick={() => go(p.process, p.release)} className="cockpit-btn cockpit-btn-sm cockpit-btn-primary">Look and decide</button>
            </li>
          ))}</ul>
        </section>
      )}
      {processSlug && version
        ? <ReleaseView processSlug={processSlug} version={version} onBack={() => go(processSlug, null)} onChanged={loadOverview} />
        : (
          <>
            <section aria-labelledby="releases-heading">
              <h2 id="releases-heading" className="text-lg font-semibold text-zinc-100">Releases</h2>
              <p className="mt-1 max-w-2xl text-sm text-zinc-400">A release pins a process version, a commit and the lifecycle&apos;s phases, and never changes. It moves to the next phase only on proof: it succeeded, soaked, and V19 Watch says it is healthy where the phase asks for that.</p>
              <label className="mt-4 block max-w-sm text-xs text-zinc-400">Process
                <select value={processSlug ?? ""} onChange={(e) => go(e.target.value || null, null)} className={input}>
                  <option value="">Choose a deploy process</option>
                  {processes.map((p) => <option key={p.slug} value={p.slug}>{p.name}</option>)}
                </select>
              </label>
              {processSlug && overview && <ProcessReleasesView slug={processSlug} lifecycles={overview.lifecycles} onOpen={(v) => go(processSlug, v)} />}
            </section>
            {overview && <Lifecycles data={overview} onSaved={loadOverview} />}
          </>
        )}
    </div>
  );
}

function ProcessReleasesView({ slug, lifecycles, onOpen }: { slug: string; lifecycles: Lifecycle[]; onOpen: (version: string) => void }) {
  const [data, setData] = useState<ProcessReleases | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [draft, setDraft] = useState<{ version: string; sourceRef: string; sourceKind: "tag" | "branch"; notes: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { const d = await read<ProcessReleases>(`/api/control/deploy-releases?process=${encodeURIComponent(slug)}`); setData(d); if (!d) setMessage({ tone: "bad", text: "This process's releases could not be read." }); }, [slug]);
  useEffect(() => { setData(null); setDraft(null); setMessage(null); void load(); }, [load]);
  if (!data) return message ? <p role="alert" className="mt-3 text-sm text-red-300">{message.text}</p> : <p className="mt-3 text-sm text-zinc-500">Reading releases…</p>;

  async function setLifecycle(value: string) {
    setBusy(true);
    const r = await call({ action: "set_lifecycle", process: slug, lifecycle: value || null });
    setBusy(false);
    setMessage(r.ok ? { tone: "ok", text: value ? "New releases follow this lifecycle. Releases already made keep theirs." : "Lifecycle removed." } : { tone: "bad", text: r.text });
    if (r.ok) void load();
  }
  async function create() {
    if (!draft) return;
    setBusy(true);
    const r = await call({ action: "create_release", process: slug, ...draft });
    setBusy(false);
    if (r.ok) { setDraft(null); onOpen(draft.version); return; }
    setMessage({ tone: "bad", text: r.text });
  }
  const next = !data.process.repositoryFullName ? "Name the repository this process deploys (on the process) before making releases."
    : !data.lifecycle ? "Choose the lifecycle its releases follow."
    : !data.process.currentVersion ? "Save the process's steps first."
    : data.releases.length === 0 ? "Make the first release." : null;

  return (
    <div className="mt-4 space-y-4">
      {next && <p className="text-sm text-zinc-200">{next}</p>}
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-zinc-400">Lifecycle
          <select disabled={!data.canEdit || busy} value={data.lifecycle?.slug ?? ""} onChange={(e) => void setLifecycle(e.target.value)} className={input}>
            <option value="">None</option>
            {lifecycles.map((l) => <option key={l.slug} value={l.slug}>{l.name}</option>)}
          </select>
        </label>
        {data.lifecycle && <p className="pb-2 text-xs text-zinc-500">{data.lifecycle.phases.map((p) => p.name).join(" → ")}</p>}
        {data.canEdit && data.lifecycle && data.process.currentVersion > 0 && data.process.repositoryFullName && !draft && (
          <button type="button" onClick={() => setDraft({ version: data.suggestedVersion, sourceRef: "", sourceKind: "tag", notes: "" })} className="cockpit-btn cockpit-btn-primary">Make a release</button>
        )}
      </div>
      {draft && (
        <form onSubmit={(e) => { e.preventDefault(); void create(); }} aria-label="Make a release" className="grid gap-3 rounded-xl border border-white/10 p-4 text-xs sm:grid-cols-3">
          <label className="text-zinc-400">Version<input required value={draft.version} onChange={(e) => setDraft({ ...draft, version: e.target.value })} className={`${input} font-mono`} /></label>
          <label className="text-zinc-400">From
            <select value={draft.sourceKind} onChange={(e) => setDraft({ ...draft, sourceKind: e.target.value === "branch" ? "branch" : "tag" })} className={input}><option value="tag">Tag</option><option value="branch">Branch</option></select>
          </label>
          <label className="text-zinc-400">{draft.sourceKind === "tag" ? "Tag" : "Branch"} in {data.process.repositoryFullName}<input required value={draft.sourceRef} onChange={(e) => setDraft({ ...draft, sourceRef: e.target.value })} placeholder={draft.sourceKind === "tag" ? "v1.4.0" : "main"} className={`${input} font-mono`} /></label>
          <label className="text-zinc-400 sm:col-span-3">Notes (optional)<textarea value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} rows={2} className={input} /></label>
          {draft.sourceKind === "branch" && <p className="text-zinc-500 sm:col-span-3">A release pins the commit the branch points to now. Once the branch moves, V19 refuses to deploy the release, because the governed deploy reads the branch. A tag keeps it deployable.</p>}
          <div className="flex gap-2 sm:col-span-3"><button type="submit" disabled={busy} className="cockpit-btn cockpit-btn-primary">{busy ? "Making the release…" : "Make the release"}</button><button type="button" onClick={() => setDraft(null)} className="min-h-9 px-3 text-sm text-zinc-400">Cancel</button></div>
        </form>
      )}
      {message && <p role={message.tone === "bad" ? "alert" : "status"} className={`text-sm ${message.tone === "bad" ? "text-red-300" : "text-emerald-300"}`}>{message.text}</p>}
      {data.releases.length > 0 && (
        <ul className="space-y-2">{data.releases.map((r) => (
          <li key={r.version}>
            <button type="button" onClick={() => onOpen(r.version)} className="block w-full rounded-xl border border-white/8 p-3 text-left hover:border-white/20">
              <p className="text-sm text-zinc-100">Release {r.version} <span className="text-zinc-500">· reached {r.environmentsReached} environment{r.environmentsReached === 1 ? "" : "s"}</span></p>
              <p className="mt-1 font-mono text-xs text-zinc-500">{r.sourceRef} · {r.commitSha.slice(0, 10)} · process version {r.processVersion} · {ago(r.createdAt)}</p>
            </button>
          </li>
        ))}</ul>
      )}
    </div>
  );
}

const ENV_TONE: Record<string, string> = { proven: "border-emerald-400/40", soaking: "border-sky-400/40", watch_pending: "border-white/25", failed: "border-red-400/50", running: "border-sky-400/40", open: "border-white/20", locked: "border-white/8 opacity-70" };

function ReleaseView({ processSlug, version, onBack, onChanged }: { processSlug: string; version: string; onBack: () => void; onChanged: () => void }) {
  const [data, setData] = useState<ReleaseData | null>(null);
  const [stale, setStale] = useState(false);
  const [planFor, setPlanFor] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "bad"; text: string; details?: string[] } | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const load = useCallback(async () => {
    const d = await read<ReleaseData>(`/api/control/deploy-releases?process=${encodeURIComponent(processSlug)}&version=${encodeURIComponent(version)}`);
    if (d) { setData(d); setStale(false); setPlanFor((p) => p ?? d.plans.find((x) => x.may.ok)?.environmentId ?? d.plans[0]?.environmentId ?? null); } else setStale(true);
  }, [processSlug, version]);
  useEffect(() => { void load(); }, [load]);
  const live = !!data?.runs.some((r) => r.status === "running" || r.status === "waiting" || r.status === "verifying");
  useEffect(() => { if (!live) return; const t = setInterval(() => void load(), 5_000); return () => clearInterval(t); }, [live, load]);
  const plan = useMemo(() => data?.plans.find((p) => p.environmentId === planFor) ?? null, [data, planFor]);

  if (!data) return stale ? <div role="alert" className="cockpit-notice"><p>This release could not be read.</p><button type="button" onClick={() => void load()} className="cockpit-btn cockpit-btn-sm">Try again</button></div> : <p className="text-sm text-zinc-500">Reading the release…</p>;
  const r = data.release;

  async function deploy(environmentId: string, name: string) {
    setBusy(`deploy:${environmentId}`); setMessage(null);
    const res = await call({ action: "deploy", process: processSlug, version, environmentId });
    setBusy(null);
    if (res.ok) setMessage({ tone: "ok", text: `Release ${version} is starting in ${name}. Every gate ran first; the first part is on the V19 Runner.` });
    else if (res.status === 202) setMessage({ tone: "ok", text: `Release ${version} in ${name} waits for an approval first; nothing has run yet. Deploy again once it is approved.` });
    else setMessage({ tone: "bad", text: res.text, details: res.details });
    void load(); onChanged();
  }
  async function answer(run: RunRow, decision: "continue" | "abort") {
    setBusy(`pause:${run.id}`); setMessage(null);
    const res = await call({ action: "answer_pause", runId: run.id, decision, note: notes[run.id] ?? "", reachDigest: reachSeenFor(run.id) });
    setBusy(null);
    if (res.ok) setMessage({ tone: "ok", text: decision === "abort" ? `Stopped in ${run.environment}. Steps already run are not undone.` : `Continued in ${run.environment}.` });
    else setMessage({ tone: "bad", text: res.status === 202 ? "The next part waits for an approval first; the run stays at this pause until it is approved." : res.text });
    void load(); onChanged();
  }

  return (
    <div className="space-y-6">
      <button type="button" onClick={onBack} className="text-sm text-zinc-400 hover:text-zinc-200">← {data.process.name} releases</button>
      <div>
        <h2 className="text-xl font-semibold text-zinc-100">Release {r.version} of {data.process.name}</h2>
        <p className="mt-2 text-sm text-zinc-200">{nextStep(data.progress)}</p>
        {stale && <p className="mt-1 text-xs text-amber-300">Couldn&apos;t refresh just now; this is what V19 last read.</p>}
      </div>

      <ol aria-label="Lifecycle" className="grid gap-3 md:grid-cols-[repeat(auto-fit,minmax(14rem,1fr))]">{data.progress.map((phase) => (
        <li key={phase.index} className="rounded-xl border border-white/10 p-3">
          <p className="text-xs uppercase tracking-wide text-zinc-500">{phase.index + 1}. {phase.name}{phase.optional ? " · optional" : ""}</p>
          <p className="mt-1 text-xs text-zinc-400">{phase.sentence}</p>
          <ul className="mt-2 space-y-2">{phase.environments.map((e) => {
            const p = data.plans.find((x) => x.environmentId === e.environmentId);
            const name = p?.environment ?? "Removed environment";
            const canDeploy = p && p.may.ok && p.compiled.ok && (e.state === "open" || e.state === "proven" || e.state === "failed" || e.state === "soaking" || e.state === "watch_pending");
            return (
              <li key={e.environmentId} className={`rounded-lg border p-2 ${ENV_TONE[e.state] ?? "border-white/10"}`}>
                <p className="text-sm text-zinc-200">{e.sentence}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" onClick={() => setPlanFor(e.environmentId)} aria-pressed={planFor === e.environmentId} className="cockpit-btn cockpit-btn-sm">See the plan</button>
                  {canDeploy && <button type="button" disabled={!!busy} onClick={() => void deploy(e.environmentId, name)} className={`cockpit-btn cockpit-btn-sm ${e.state === "open" ? "cockpit-btn-primary" : ""}`}>{busy === `deploy:${e.environmentId}` ? "Starting…" : e.state === "open" ? `Deploy to ${name}` : "Deploy again"}</button>}
                </div>
              </li>
            );
          })}</ul>
        </li>
      ))}</ol>

      {message && (
        <div role={message.tone === "bad" ? "alert" : "status"} className={`text-sm ${message.tone === "bad" ? "text-red-300" : "text-emerald-300"}`}>
          <p>{message.text}</p>
          {!!message.details?.length && <ul className="mt-1 list-disc pl-5 text-xs">{message.details.map((d) => <li key={d}>{d}</li>)}</ul>}
        </div>
      )}

      {data.runs.length > 0 && (
        <section aria-labelledby="runs-heading">
          <h3 id="runs-heading" className="text-sm font-medium text-zinc-100">Runs</h3>
          <ul className="mt-2 space-y-2">{data.runs.map((run) => {
            const pause = run.status === "waiting" ? run.parts[run.part]?.pauseAfter : null;
            return (
              <li key={run.id} className={`rounded-xl border p-3 ${run.status === "waiting" ? "border-white/30" : run.status === "failed" ? "border-red-400/40" : "border-white/8"}`}>
                <p className="text-sm text-zinc-200">{runSentence(run, run.environment)} <span className="text-xs text-zinc-500">Started {ago(run.createdAt)}.</span></p>
                {run.reason && VERIFY_REASON_SENTENCE[run.reason] && <p className="mt-1 text-xs text-zinc-400">{VERIFY_REASON_SENTENCE[run.reason]}</p>}
                {run.status === "failed" && run.reason !== "verification_failed" && <p className="mt-1 text-xs text-zinc-400">Open cockpit Runners → Deploys to see which step failed and its log.</p>}
                {pause && (
                  <div className="mt-2 space-y-2">
                    {pause.instructions && <p className="whitespace-pre-wrap rounded-lg bg-black/30 p-2 text-sm text-zinc-300">{pause.instructions}</p>}
                    <Reach subject={{ run: run.id }} />
                    {run.startedByUserId === data.userId
                      ? <p className="text-xs text-zinc-400">You started this run; someone else decides at this step unless the step allows the person who deployed.</p>
                      : null}
                    <label className="block text-xs text-zinc-400">What you checked
                      <input value={notes[run.id] ?? ""} onChange={(e) => setNotes({ ...notes, [run.id]: e.target.value })} placeholder="Staging dashboards look normal" className={input} />
                    </label>
                    <div className="flex gap-2">
                      <button type="button" disabled={!!busy} onClick={() => void answer(run, "continue")} className="cockpit-btn cockpit-btn-sm cockpit-btn-primary">{busy === `pause:${run.id}` ? "Sending…" : "Continue"}</button>
                      <button type="button" disabled={!!busy} onClick={() => void answer(run, "abort")} className="cockpit-btn cockpit-btn-sm">Stop here</button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}</ul>
          {live && <p className="mt-2 text-xs text-zinc-500">Refreshing every 5 seconds while a run is live.</p>}
        </section>
      )}

      {plan && (
        <section aria-labelledby="plan-heading" className="rounded-xl border border-white/10 p-4">
          <h3 id="plan-heading" className="text-sm font-medium text-zinc-100">What runs in {plan.environment}</h3>
          {!plan.may.ok && <p className="mt-1 text-sm text-zinc-400">{plan.may.message}</p>}
          {data.drift[plan.environmentId] && <p className="mt-1 text-xs text-zinc-400">{DRIFT_SENTENCE[data.drift[plan.environmentId]!]}</p>}
          {!plan.compiled.ok && (
            <div className="mt-2"><p className="text-sm text-red-300">These steps can&apos;t run on the V19 Runner here yet:</p>
              <ul className="mt-1 list-disc pl-5 text-sm text-zinc-300">{plan.compiled.problems.map((p, i) => <li key={i}>{p.message}</li>)}</ul></div>
          )}
          {plan.compiled.notes.map((n) => <p key={n} className="mt-1 text-xs text-zinc-400">{n}</p>)}
          <ol className="mt-3 space-y-3">{plan.compiled.parts.map((part, i) => (
            <li key={i}>
              {plan.compiled.parts.length > 1 && <p className="text-xs text-zinc-500">Part {i + 1}: one V19 Runner job</p>}
              <div className="mt-1 flex flex-wrap gap-1">{part.steps.map((s) => (
                <details key={s.name} className="rounded-full border border-white/15 px-2 py-0.5 text-xs text-zinc-200 open:rounded-lg open:w-full">
                  <summary className="cursor-pointer">{s.name} · up to {s.timeoutMinutes} min</summary>
                  <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap font-mono text-xs text-zinc-400">{s.run}</pre>
                </details>
              ))}</div>
              {part.secrets.length > 0 && <p className="mt-1 text-xs text-zinc-500">Reads V19 Secrets: {part.secrets.join(", ")} (names only).</p>}
              {part.pauseAfter && (part.pauseAfter.verifyMinutes
                ? <p className="mt-2 text-sm text-zinc-300">Then V19 Watch must say healthy for {part.pauseAfter.verifyMinutes} minutes: {part.pauseAfter.name}.</p>
                : <p className="mt-2 text-sm text-amber-200">Then waits for a person: {part.pauseAfter.name}.</p>)}
            </li>
          ))}</ol>
          {plan.compiled.skipped.length > 0 && <p className="mt-2 text-xs text-zinc-500">Not run here: {plan.compiled.skipped.map((s) => s.slug).join(", ")}.</p>}
        </section>
      )}

      <section aria-labelledby="evidence-heading" className="rounded-xl border border-white/8 p-4 text-sm">
        <h3 id="evidence-heading" className="text-sm font-medium text-zinc-100">What this release pins</h3>
        <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-[10rem_1fr]">
          <dt className="text-zinc-500">Commit</dt><dd className="font-mono text-zinc-300">{r.commitSha} ({r.sourceKind} {r.sourceRef}, {r.repositoryFullName})</dd>
          <dt className="text-zinc-500">Process version</dt><dd className="text-zinc-300">{r.processVersion}{r.processChangedSince ? " · the process has changed since; this release keeps its own steps" : ""}</dd>
          <dt className="text-zinc-500">Fingerprint</dt><dd className="font-mono text-zinc-300">{r.digest.slice(0, 16)}</dd>
          <dt className="text-zinc-500">Made</dt><dd className="text-zinc-300">{ago(r.createdAt)}</dd>
          {r.notes && <><dt className="text-zinc-500">Notes</dt><dd className="whitespace-pre-wrap text-zinc-300">{r.notes}</dd></>}
        </dl>
      </section>
    </div>
  );
}

const blankPhase = (): LifecyclePhase => ({ name: "", environmentIds: [], minimum: "all", soakMinutes: 0, watchHealthy: false, optional: false });

function Lifecycles({ data, onSaved }: { data: Overview; onSaved: () => void }) {
  const [draft, setDraft] = useState<{ slug: string; name: string; phases: LifecyclePhase[]; existing: boolean } | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "bad"; text: string; details?: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const envName = (id: string) => data.environments.find((e) => e.id === id)?.name ?? "Removed environment";
  const setPhase = (i: number, patch: Partial<LifecyclePhase>) => draft && setDraft({ ...draft, phases: draft.phases.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  async function save() {
    if (!draft) return;
    setBusy(true);
    const r = await call({ action: "save_lifecycle", slug: draft.slug.trim(), name: draft.name.trim(), phases: draft.phases });
    setBusy(false);
    if (r.ok) { setMessage({ tone: "ok", text: `Lifecycle ${draft.name} saved. Releases already made keep the phases they were made with.` }); setDraft(null); onSaved(); }
    else setMessage({ tone: "bad", text: r.text, details: r.details });
  }
  return (
    <section aria-labelledby="lifecycles-heading">
      <h2 id="lifecycles-heading" className="text-lg font-semibold text-zinc-100">Lifecycles</h2>
      <p className="mt-1 max-w-2xl text-sm text-zinc-400">The order a release moves through environments, and the proof each phase needs before the next one opens. &ldquo;Deployed there before&rdquo; is not proof on its own.</p>
      {data.lifecycles.length === 0 && !draft && <p className="cockpit-empty-line mt-3">No lifecycles yet.</p>}
      <ul className="mt-3 space-y-2">{data.lifecycles.map((l) => (
        <li key={l.slug} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 p-3">
          <div>
            <p className="text-sm text-zinc-100">{l.name}</p>
            <p className="mt-1 text-xs text-zinc-500">{l.phases.map((p) => `${p.name}${p.soakMinutes ? ` (soak ${p.soakMinutes} min${p.watchHealthy ? ", Watch healthy" : ""})` : p.watchHealthy ? " (Watch healthy)" : ""}${p.optional ? " (optional)" : ""}`).join(" → ")}</p>
          </div>
          {data.canEdit && !draft && <button type="button" onClick={() => setDraft({ slug: l.slug, name: l.name, phases: l.phases, existing: true })} className="cockpit-btn cockpit-btn-sm">Edit</button>}
        </li>
      ))}</ul>
      {data.canEdit && !draft && <button type="button" onClick={() => { setMessage(null); setDraft({ slug: "", name: "", phases: [blankPhase()], existing: false }); }} className="cockpit-btn mt-3">New lifecycle</button>}
      {draft && (
        <form onSubmit={(e) => { e.preventDefault(); void save(); }} aria-label="Lifecycle" className="mt-3 space-y-3 rounded-xl border border-white/10 p-4 text-xs">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-zinc-400">Name<input required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Standard" className={input} /></label>
            <label className="text-zinc-400">Short name<input required disabled={draft.existing} value={draft.slug} onChange={(e) => setDraft({ ...draft, slug: e.target.value.toLowerCase() })} placeholder="standard" className={`${input} font-mono`} /></label>
          </div>
          <ol className="space-y-3">{draft.phases.map((p, i) => (
            <li key={i} className="rounded-lg border border-white/10 p-3">
              <div className="grid gap-3 sm:grid-cols-4">
                <label className="text-zinc-400 sm:col-span-2">Phase {i + 1}<input required value={p.name} onChange={(e) => setPhase(i, { name: e.target.value })} placeholder={["Test", "Staging", "Production"][i] ?? "Phase"} className={input} /></label>
                <label className="text-zinc-400">Needs<select value={p.minimum} onChange={(e) => setPhase(i, { minimum: e.target.value === "one" ? "one" : "all" })} className={input}><option value="all">every environment</option><option value="one">any one</option></select></label>
                <label className="text-zinc-400">Soak (minutes)<input type="number" min={0} max={10080} value={p.soakMinutes} onChange={(e) => setPhase(i, { soakMinutes: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} className={input} /></label>
              </div>
              <fieldset className="mt-2"><legend className="text-zinc-400">Environments</legend>
                <div className="mt-1 flex flex-wrap gap-2">{data.environments.map((e) => (
                  <label key={e.id} className="flex items-center gap-1 rounded-full border border-white/10 px-2 py-1 text-zinc-300">
                    <input type="checkbox" checked={p.environmentIds.includes(e.id)} onChange={(ev) => setPhase(i, { environmentIds: ev.target.checked ? [...p.environmentIds, e.id] : p.environmentIds.filter((x) => x !== e.id) })} />{e.name}
                  </label>
                ))}</div>
              </fieldset>
              <div className="mt-2 flex flex-wrap gap-4 text-zinc-300">
                <label className="flex items-center gap-1"><input type="checkbox" checked={p.watchHealthy} onChange={(e) => setPhase(i, { watchHealthy: e.target.checked })} />V19 Watch must say healthy</label>
                <label className="flex items-center gap-1"><input type="checkbox" checked={p.optional} onChange={(e) => setPhase(i, { optional: e.target.checked })} />Optional (never holds the next phase)</label>
                {draft.phases.length > 1 && <button type="button" onClick={() => setDraft({ ...draft, phases: draft.phases.filter((_, j) => j !== i) })} className="text-zinc-400 underline">Remove phase</button>}
              </div>
              {p.environmentIds.length > 0 && <p className="mt-1 text-zinc-500">{p.environmentIds.map(envName).join(", ")}</p>}
            </li>
          ))}</ol>
          <div className="flex flex-wrap gap-2">
            {draft.phases.length < 10 && <button type="button" onClick={() => setDraft({ ...draft, phases: [...draft.phases, blankPhase()] })} className="cockpit-btn cockpit-btn-sm">Add a phase</button>}
            <button type="submit" disabled={busy} className="cockpit-btn cockpit-btn-sm cockpit-btn-primary">{busy ? "Saving…" : "Save lifecycle"}</button>
            <button type="button" onClick={() => setDraft(null)} className="min-h-9 px-3 text-sm text-zinc-400">Cancel</button>
          </div>
        </form>
      )}
      {message && (
        <div role={message.tone === "bad" ? "alert" : "status"} className={`mt-2 text-sm ${message.tone === "bad" ? "text-red-300" : "text-emerald-300"}`}>
          <p>{message.text}</p>
          {!!message.details?.length && <ul className="mt-1 list-disc pl-5 text-xs">{message.details.map((d) => <li key={d}>{d}</li>)}</ul>}
        </div>
      )}
    </section>
  );
}
