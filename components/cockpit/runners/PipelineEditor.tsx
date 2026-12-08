"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { SetupAssist } from "@/components/cockpit/SetupAssist";
import type { SetupValues } from "@/lib/setupAssist/setupAssist";
import { draftPipeline } from "@/lib/ci/ciPipelineDraft";

type StepDraft = { name: string; run: string; timeoutMinutes: string };
type Draft = { image: string; timeoutMinutes: string; packages: string; steps: StepDraft[] };
type Pipeline = { image: string; timeoutMinutes: number; env: Record<string, string>; secrets?: string[]; packages: string[]; steps: Array<{ name: string; run: string; timeoutMinutes: number }> };
type RepoData = { repository: string; defaultBranch: string; baseSha: string; fileSha: string | null; text: string | null; pipeline: Pipeline | null; invalid: string | null };
type ListData = { repositories: string[]; canPropose: boolean; images: string[] };
type Opened = { number: number; url: string; branch: string; changes: string[] };

const ERRORS: Record<string, string> = {
  repository_not_registered: "That repository isn't in this workspace any more.",
  github_not_connected: "V19's GitHub App doesn't reach this repository. Check the installation under Integrations.",
  github_unavailable: "GitHub didn't answer. Try again in a moment.",
  forbidden_role: "Your role can't propose changes. Ask someone who can apply changes.",
  pipeline_changed_since_read: "The test steps changed on GitHub since you opened them. Reload to see the new version, then make your change again.",
  pipeline_unchanged: "Nothing changed yet.",
  governance_enrolled: "This workspace's Governance mode doesn't allow V19 to write to GitHub from here.",
  action_outcome_unknown: "GitHub didn't confirm. Check the repository's pull requests before trying again, so you don't open two.",
  pull_request_failed: "GitHub refused the branch or pull request. Check the App can write to this repository.",
  pipeline_invalid_image: "Pick one of the Node.js images.",
  pipeline_no_steps: "Add at least one step.",
  pipeline_too_many_steps: "Use at most 20 steps.",
  pipeline_invalid_step: "Every step needs a name (one line) and a command.",
  pipeline_invalid_timeout: "Limits are whole minutes from 1 to 60.",
  pipeline_invalid_packages: "Packages are Debian package names, like jq or postgresql-client, at most 20.",
  pipeline_invalid_env: "One of the settings in the file isn't valid. Fix it on GitHub first.",
  pipeline_invalid_secrets: "secrets lists up to 20 V19 secret names. Fix it on GitHub first.",
};

const blankStep = (): StepDraft => ({ name: "", run: "", timeoutMinutes: "" });

function toDraft(p: Pipeline | null): Draft {
  if (!p) return { image: "node:24-bookworm", timeoutMinutes: "", packages: "", steps: [{ name: "Install", run: "npm ci", timeoutMinutes: "" }, { name: "Tests", run: "npm test", timeoutMinutes: "" }] };
  return {
    image: p.image,
    timeoutMinutes: p.timeoutMinutes === 40 ? "" : String(p.timeoutMinutes),
    packages: p.packages.join(" "),
    steps: p.steps.map((s) => ({ name: s.name, run: s.run, timeoutMinutes: s.timeoutMinutes === p.timeoutMinutes ? "" : String(s.timeoutMinutes) })),
  };
}

function toInput(d: Draft, env: Record<string, string>, secrets?: string[]) {
  return { image: d.image, timeoutMinutes: d.timeoutMinutes, packages: d.packages.split(/[\s,]+/).filter(Boolean), env, ...(secrets?.length ? { secrets } : {}), steps: d.steps };
}

/** Test steps editor: change a repository's .v19/ci.json and save it as a pull request (never straight to main). */
export function PipelineEditor() {
  const [list, setList] = useState<ListData | null>(null);
  const [repository, setRepository] = useState("");
  const [repo, setRepo] = useState<RepoData | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [viaAgent, setViaAgent] = useState(false);
  const [message, setMessage] = useState<string>();
  const [opened, setOpened] = useState<Opened | null>(null);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/control/runners/pipeline", { cache: "no-store" }).catch(() => null);
      const body = res ? await res.json().catch(() => null) as { ok?: boolean; data?: ListData } | null : null;
      if (res?.ok && body?.ok && body.data) { setList(body.data); if (body.data.repositories.length === 1) setRepository(body.data.repositories[0]!); }
    })();
  }, []);

  const load = useCallback(async (full: string) => {
    setLoading(true); setMessage(undefined); setOpened(null); setRepo(null); setDraft(null); setViaAgent(false);
    const res = await fetch(`/api/control/runners/pipeline?repository=${encodeURIComponent(full)}`, { cache: "no-store" }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; data?: RepoData; error?: string } | null : null;
    setLoading(false);
    if (res?.ok && body?.ok && body.data) { setRepo(body.data); setDraft(toDraft(body.data.pipeline)); }
    else setMessage(ERRORS[body?.error ?? ""] ?? "The test steps couldn't be read. Try again.");
  }, []);
  useEffect(() => { if (repository) void load(repository); }, [repository, load]);

  if (!list) return null;

  const env = repo?.pipeline?.env ?? {};
  const secrets = repo?.pipeline?.secrets;
  const check = draft ? draftPipeline(toInput(draft, env, secrets)) : null;
  const unchanged = !!(check?.ok && repo && check.text === repo.text);
  const setStep = (i: number, patch: Partial<StepDraft>) => draft && setDraft({ ...draft, steps: draft.steps.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
  const move = (i: number, by: -1 | 1) => {
    if (!draft) return;
    const steps = [...draft.steps]; const j = i + by;
    if (j < 0 || j >= steps.length) return;
    [steps[i], steps[j]] = [steps[j]!, steps[i]!];
    setDraft({ ...draft, steps });
  };
  const applyAgent = (v: SetupValues) => {
    if (!draft) return;
    const steps = [...draft.steps.filter((s) => s.name || s.run)];
    for (const row of Array.isArray(v.steps) ? v.steps : []) {
      if (typeof row !== "object" || row === null) continue;
      const step = { name: String(row.name ?? "").trim(), run: String(row.run ?? ""), timeoutMinutes: typeof row.timeoutMinutes === "number" ? String(row.timeoutMinutes) : "" };
      if (!step.name || !step.run) continue;
      const at = steps.findIndex((s) => s.name === step.name);
      if (at >= 0) steps[at] = step; else steps.push(step);
    }
    const packages = [...new Set([...draft.packages.split(/[\s,]+/).filter(Boolean), ...(Array.isArray(v.packages) ? v.packages.filter((p): p is string => typeof p === "string") : [])])];
    setDraft({ ...draft, image: typeof v.image === "string" ? v.image : draft.image, packages: packages.join(" "), steps: steps.slice(0, 20) });
    setViaAgent(true); setOpened(null);
  };

  async function propose() {
    if (!repo || !draft) return;
    setBusy(true); setMessage(undefined);
    const res = await fetch("/api/control/runners/pipeline", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repository: repo.repository, expectedFileSha: repo.fileSha, viaAgent, pipeline: toInput(draft, env, secrets) }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; data?: Opened; error?: string } | null : null;
    setBusy(false);
    if (res?.ok && body?.ok && body.data) setOpened(body.data);
    else setMessage(ERRORS[body?.error ?? ""] ?? "The pull request couldn't be opened. Try again.");
  }

  const [owner, name] = repo ? repo.repository.split("/") : ["", ""];
  return (
    <section aria-label="Test steps" className="mt-6 rounded-xl border border-white/10">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/8 px-4 py-3">
        <div>
          <h2 className="text-sm text-zinc-200">Test steps</h2>
          <p className="text-xs text-zinc-400">What the runner does for each commit, from the repository&apos;s <span className="font-mono">.v19/ci.json</span>. Saving opens a pull request, so the new steps are tested on that pull request and reviewed before they apply.</p>
        </div>
        {list.repositories.length > 0 && (
          <label className="text-xs text-zinc-400">Repository
            <select value={repository} onChange={(e) => setRepository(e.target.value)} className="mt-1 block rounded-md border border-white/10 bg-black px-2 py-1 text-sm text-zinc-100">
              <option value="">Choose…</option>
              {list.repositories.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
        )}
      </div>
      <div className="space-y-4 px-4 py-4">
        {list.repositories.length === 0 && <p className="text-sm text-zinc-400">Connect a GitHub repository under <Link href="/control/integrations" className="underline">Integrations</Link> first.</p>}
        {loading && <p role="status" className="cockpit-loading" aria-live="polite">Reading the test steps…</p>}
        {repo && draft && (
          <>
            <p className="text-xs text-zinc-400">
              {repo.fileSha ? <>Read from <span className="font-mono">{repo.defaultBranch}</span> at <span className="font-mono">{repo.baseSha.slice(0, 7)}</span>.</> : <>This repository has no test steps yet. These are a starting point; the first pull request switches the runner on for it.</>}
              {repo.invalid && <span className="text-rose-300"> The file on GitHub isn&apos;t valid ({ERRORS[repo.invalid] ?? repo.invalid}), so the runner skips it. Saving here replaces it with a valid one.</span>}
            </p>
            {list.canPropose && <SetupAssist task="ci_pipeline" onApply={applyAgent} />}
            <div className="grid gap-3 sm:grid-cols-[14rem_9rem_1fr]">
              <label className="text-xs text-zinc-400">Image
                <select disabled={!list.canPropose} value={draft.image} onChange={(e) => setDraft({ ...draft, image: e.target.value })} className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1 font-mono text-sm text-zinc-100">
                  {[...new Set([draft.image, ...list.images])].map((i) => <option key={i} value={i}>{i}</option>)}
                </select>
              </label>
              <label className="text-xs text-zinc-400">Whole run limit (min)
                <input disabled={!list.canPropose} inputMode="numeric" value={draft.timeoutMinutes} placeholder="40" onChange={(e) => setDraft({ ...draft, timeoutMinutes: e.target.value.replace(/\D/g, "") })} className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1 text-sm text-zinc-100" />
              </label>
              <label className="text-xs text-zinc-400">Debian packages to install first
                <input disabled={!list.canPropose} value={draft.packages} placeholder="jq postgresql-client" onChange={(e) => setDraft({ ...draft, packages: e.target.value.toLowerCase() })} className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1 font-mono text-sm text-zinc-100" />
              </label>
            </div>
            <ol className="space-y-2">
              {draft.steps.map((s, i) => (
                <li key={i} className="grid gap-2 rounded-lg border border-white/8 p-3 sm:grid-cols-[2rem_12rem_1fr_7rem_auto]">
                  <span className="pt-6 text-xs text-zinc-500">{i + 1}</span>
                  <label className="text-xs text-zinc-400">Name<input disabled={!list.canPropose} value={s.name} placeholder="Unit tests" onChange={(e) => setStep(i, { name: e.target.value })} className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1 text-sm text-zinc-100" /></label>
                  <label className="text-xs text-zinc-400">Command<textarea disabled={!list.canPropose} rows={Math.min(6, Math.max(1, s.run.split("\n").length))} value={s.run} placeholder="npm test" onChange={(e) => setStep(i, { run: e.target.value })} className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1 font-mono text-sm text-zinc-100" /></label>
                  <label className="text-xs text-zinc-400">Limit (min)<input disabled={!list.canPropose} inputMode="numeric" value={s.timeoutMinutes} placeholder="same" onChange={(e) => setStep(i, { timeoutMinutes: e.target.value.replace(/\D/g, "") })} className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1 text-sm text-zinc-100" /></label>
                  {list.canPropose && (
                    <div className="flex items-end gap-1">
                      <button type="button" aria-label={`Move step ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)} className="cockpit-btn cockpit-btn-sm disabled:opacity-40">↑</button>
                      <button type="button" aria-label={`Move step ${i + 1} down`} disabled={i === draft.steps.length - 1} onClick={() => move(i, 1)} className="cockpit-btn cockpit-btn-sm disabled:opacity-40">↓</button>
                      <button type="button" aria-label={`Remove step ${i + 1}`} onClick={() => setDraft({ ...draft, steps: draft.steps.filter((_, k) => k !== i) })} className="cockpit-btn cockpit-btn-sm">Remove</button>
                    </div>
                  )}
                </li>
              ))}
            </ol>
            {list.canPropose ? (
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" disabled={draft.steps.length >= 20} onClick={() => setDraft({ ...draft, steps: [...draft.steps, blankStep()] })} className="cockpit-btn cockpit-btn-sm disabled:opacity-40">Add a step</button>
                <button type="button" disabled={busy || !check?.ok || unchanged} onClick={() => void propose()} className="cockpit-btn cockpit-btn-primary disabled:opacity-50">{busy ? "Opening pull request…" : "Open pull request"}</button>
                {check && !check.ok && <span className="text-xs text-rose-300">{ERRORS[check.error] ?? check.error}</span>}
                {unchanged && <span className="text-xs text-zinc-400">No changes yet.</span>}
                {Object.keys(env).length > 0 && <span className="text-xs text-zinc-500">Settings in the file ({Object.keys(env).join(", ")}) are kept as they are.</span>}
                {secrets && secrets.length > 0 && <span className="text-xs text-zinc-500">V19 Secrets in the file ({secrets.join(", ")}) are kept; pushes to {repo?.defaultBranch ?? "the default branch"} receive them, pull requests don&apos;t.</span>}
              </div>
            ) : <p className="text-xs text-zinc-400">You can read the steps. Changing them needs a role that can apply changes.</p>}
            {opened && (
              <div role="status" className="rounded-lg border border-emerald-400/20 bg-emerald-400/5 p-3 text-sm text-zinc-100">
                <p>Pull request #{opened.number} is open from <span className="font-mono">{opened.branch}</span>. The runner tests it with the new steps.</p>
                <ul className="mt-1 list-disc pl-5 text-xs text-zinc-300">{opened.changes.map((c) => <li key={c}>{c}</li>)}</ul>
                <p className="mt-2 text-xs"><Link href={`/control/pulls/${owner}/${name}/${opened.number}`} className="underline">Review and merge it in V19</Link> · <a href={opened.url} target="_blank" rel="noreferrer" className="underline">See it on GitHub</a></p>
              </div>
            )}
          </>
        )}
        {message && <p role="alert" className="text-sm text-zinc-200">{message} {repository && <button type="button" onClick={() => void load(repository)} className="underline">Reload</button>}</p>}
      </div>
    </section>
  );
}
