"use client";
import Link from "next/link";

import { useState } from "react";

type Source = "harness" | "octopus" | "github_actions" | "gitlab_ci" | "jenkins";
const LABEL: Record<Source, string> = { harness: "Harness", octopus: "Octopus Deploy", github_actions: "GitHub Actions", gitlab_ci: "GitLab CI", jenkins: "Jenkins" };
interface Env { slug: string; name: string; tier: string; requiresApproval: boolean; approvalsRequired?: number }
interface Step { name: string; sourceType: string; v19: string; environments: string[] }
interface Plan { source: Source; name: string; environments: Env[]; steps: Step[]; unsupported: string[] }
interface Applied { plan: Plan; created: string[]; existing: string[]; failed: string[]; approvalsSet: string[]; approvalsFailed?: string[]; approvalsNotApplied?: string[]; graceUntil: string | null }

const HELP: Record<Source, string> = {
  jenkins: "Paste a declarative Jenkinsfile. Stages named like \"Deploy to staging\" become V19 environments, and input steps mark approvals. V19 reads the file; it never runs it.",
  gitlab_ci: "Paste your .gitlab-ci.yml. Each job with an environment becomes a V19 environment; jobs with when: manual are marked as needing approval.",
  github_actions: "Paste a GitHub Actions workflow file (.github/workflows/*.yml). Each job with an environment becomes a V19 environment. Required reviewers live in GitHub settings, so add approvals in V19 yourself.",
  harness: "Paste a Harness pipeline's YAML (Pipeline Studio → YAML view).",
  octopus: "Paste an Octopus deployment process: the .octopus/deployment_process.ocl file from a Config-as-Code repository, or the JSON from /api/projects/{id}/deploymentprocesses (add an \"Environments\" list of { Id, Name } to keep environment names).",
};
const V19: Record<string, string> = {
  kubernetes: "Kubernetes rollout template", aws_ecs: "AWS ECS deploy template", serverless: "Serverless deploy template",
  script: "Workflow script step", approval: "Approval before deploy", manual: "Needs a manual step in V19",
};
const ERRORS: Record<string, string> = {
  import_empty: "Paste a pipeline or deployment process first.",
  import_too_large: "That file is too large (512 KB maximum).",
  import_unreadable: "V19 couldn't read that as a pipeline for the selected tool. Check the format and the source.",
  workspace_owner_required: "Only a workspace owner or admin can import.",
};

export function ImportPanel() {
  const [source, setSource] = useState<Source>("harness");
  const [text, setText] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [applied, setApplied] = useState<Applied | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function send(mode: "preview" | "apply") {
    setBusy(true); setError("");
    const res = await fetch("/api/control/import", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ source, text, mode }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    setBusy(false);
    if (!body?.ok) { setError(ERRORS[body?.error] ?? "Import is unavailable right now. Try again."); return; }
    if (mode === "preview") { setPlan(body.data.plan); setApplied(null); } else { setApplied(body.data); setPlan(body.data.plan); }
  }

  return (
    <div className="mt-6 space-y-6">
      <fieldset className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
        <legend className="sr-only">Import from</legend>
        {(["harness", "octopus", "github_actions", "gitlab_ci", "jenkins"] as const).map((s) => (
          <label key={s} className="flex items-center gap-2 text-zinc-300">
            <input type="radio" name="import-source" checked={source === s} onChange={() => { setSource(s); setPlan(null); setApplied(null); }} className="accent-zinc-200" />
            {LABEL[s]}
          </label>
        ))}
      </fieldset>
      <div>
        <label htmlFor="import-text" className="block text-xs text-zinc-400">{HELP[source]}</label>
        <textarea id="import-text" value={text} onChange={(e) => { setText(e.target.value); setPlan(null); setApplied(null); }} rows={12} spellCheck={false}
          className="mt-2 w-full rounded-lg border border-white/10 bg-transparent p-3 font-mono text-xs text-zinc-100" />
        <p className="mt-1 text-[11px] text-zinc-500">Remove secrets before pasting. V19 reads the file in memory and stores only the plan below, never the file.</p>
      </div>
      <div className="flex gap-3">
        <button type="button" disabled={busy || !text.trim()} onClick={() => void send("preview")} className="rounded-md border border-white/15 px-3 py-2 text-xs text-zinc-100 disabled:opacity-50">Preview import</button>
        {plan && !applied && <button type="button" disabled={busy} onClick={() => void send("apply")} className="rounded-md bg-zinc-100 px-3 py-2 text-xs text-zinc-900 disabled:opacity-50">Create {plan.environments.length} environment{plan.environments.length === 1 ? "" : "s"}</button>}
      </div>
      {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
      {applied && (
        <p role="status" className="rounded-lg border border-white/8 p-4 text-xs leading-5 text-zinc-200">
          Imported {applied.plan.name}. Created {applied.created.length}, already existed {applied.existing.length}{applied.failed.length ? `, could not create ${applied.failed.join(", ")}` : ""}.
          {applied.graceUntil ? ` Production services are free until ${applied.graceUntil.slice(0, 10)}.` : ""}
          {[1, 2, 3, 4, 5].map((n) => {
            const slugs = applied.approvalsSet.filter((slug) => Math.min(5, applied.plan.environments.find((e) => e.slug === slug)?.approvalsRequired ?? 1) === n);
            return slugs.length > 0 && ` ${slugs.join(", ")} now ${slugs.length === 1 ? "needs" : "need"} ${n > 1 ? `${n} approvals from different people` : "1 approval"} before a release.`;
          })}
          {(applied.approvalsFailed ?? []).length > 0 && <strong className="text-red-300"> Could not save the approval rule for {applied.approvalsFailed!.join(", ")}; they have no approval yet. Set it under <Link href="/control/governance" className="underline underline-offset-2">Governance</Link> before releasing.</strong>}
          {(applied.approvalsNotApplied ?? []).length > 0 && <strong className="text-amber-300"> {applied.approvalsNotApplied!.join(", ")} already existed with fewer approvals than the source required. V19 didn&apos;t change them: raise their rules under <Link href="/control/governance" className="underline underline-offset-2">Governance</Link> before releasing.</strong>}
          {(() => {
            const missing = applied.plan.environments.filter((e) => e.requiresApproval && !applied.approvalsSet.includes(e.slug) && !(applied.approvalsFailed ?? []).includes(e.slug)).map((e) => e.name);
            return missing.length > 0 && <> Check the approval rules for {missing.join(", ")} under <Link href="/control/governance" className="underline underline-offset-2">Governance</Link>; existing environments keep their rules.</>;
          })()}
        </p>
      )}
      {plan && (
        <section aria-labelledby="plan-heading" className="rounded-xl border border-white/8 p-5">
          <h2 id="plan-heading" className="text-sm font-medium">{plan.name}</h2>
          <h3 className="mt-4 text-xs uppercase tracking-[0.14em] text-zinc-500">Environments</h3>
          <ul className="mt-2 space-y-1 text-xs text-zinc-300">
            {plan.environments.map((e) => <li key={e.slug}>{e.name} <span className="text-zinc-500">({e.slug}, {e.tier}){e.requiresApproval ? ` · ${(e.approvalsRequired ?? 1) > 1 ? `${e.approvalsRequired} approvals` : "approval"} required` : ""}</span></li>)}
            {plan.environments.length === 0 && <li className="text-zinc-500">No environments found.</li>}
          </ul>
          <h3 className="mt-4 text-xs uppercase tracking-[0.14em] text-zinc-500">Steps</h3>
          <ul className="mt-2 space-y-1 text-xs text-zinc-300">
            {plan.steps.map((s, i) => <li key={`${s.name}-${i}`}>{s.name} <span className="text-zinc-500">({s.sourceType}) → {V19[s.v19] ?? s.v19}</span></li>)}
          </ul>
          {plan.unsupported.length > 0 && (<>
            <h3 className="mt-4 text-xs uppercase tracking-[0.14em] text-zinc-500">Set up by hand</h3>
            <ul className="mt-2 space-y-1 text-xs text-amber-200">{plan.unsupported.map((u) => <li key={u}>{u}</li>)}</ul>
          </>)}
        </section>
      )}
    </div>
  );
}
