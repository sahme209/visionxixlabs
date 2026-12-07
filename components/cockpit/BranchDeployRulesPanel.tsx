"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ADD_BRANCH_RULE } from "./RuleCover";
import { SetupAssist } from "@/components/cockpit/SetupAssist";
import type { SetupValues } from "@/lib/setupAssist/setupAssist";

type Rule = {
  id: string; repositoryId: string; environmentId: string; branchPattern: string; enabled: boolean; priority: number;
  requireReleaseTag: boolean; requireCodeowners: boolean; requirePrLink: boolean; requireChangeTicket: boolean;
  requireTestsPassing: boolean; requireSignedCommits?: boolean; requireIndependentApprover?: boolean; requireHumanReviewForAgentChanges?: boolean; requirePromotionFromEnvironmentId: string | null; requiredCheckNames?: string[];
};
type Board = { canManage: boolean; policies: Rule[]; repositories: { id: string; displayName: string }[]; environments: { id: string; name: string; tier: string }[] };
type Draft = { repositoryId: string; environmentId: string; branchPattern: string; requirePrLink: boolean; requireTestsPassing: boolean; requireReleaseTag: boolean; requireCodeowners: boolean; requireChangeTicket: boolean; requireSignedCommits: boolean; requireIndependentApprover: boolean; requireHumanReviewForAgentChanges: boolean; requirePromotionFromEnvironmentId: string; requiredCheckNames: string };

const ERRORS: Record<string, string> = {
  workspace_admin_required: "Only owners and admins can change branch deploy rules.",
  invalid_payload: "Choose a repository, an environment and a branch pattern.",
  environment_not_found: "That environment no longer exists. Refresh and try again.",
  repository_not_found: "That repository no longer exists. Refresh and try again.",
  production_policy_controls_required: "A production rule must require a merged pull request, passing tests and promotion from an earlier environment.",
  promotion_environment_same_as_target: "Promote from a different environment than the target.",
  promotion_environment_not_found: "The environment to promote from no longer exists.",
  branch_pattern_required: "Enter a branch pattern, such as main or release/*.",
  governance_configuration_mutation_unavailable: "Configuration changes are paused while Governance is enrolled.",
  not_found: "That rule was already removed.",
  cross_origin_refused: "Open the cockpit from its own address and try again.",
};
const PROD_REQUIRED = new Set<string>(["requirePrLink", "requireTestsPassing"]);
const errorText = (code?: string) => ERRORS[code ?? ""] ?? "The change could not be saved. Try again.";

const CONTROLS: [keyof Rule & keyof Draft, string][] = [
  ["requirePrLink", "Merged pull request"],
  ["requireTestsPassing", "Tests passing"],
  ["requireReleaseTag", "Release tag"],
  ["requireCodeowners", "Code owner review"],
  ["requireChangeTicket", "Change ticket"],
  ["requireSignedCommits", "Signed commits"],
  ["requireIndependentApprover", "Approver who didn't write the change"],
  ["requireHumanReviewForAgentChanges", "AI agent changes: approver who didn't direct or write them"],
];
const emptyDraft = (): Draft => ({ repositoryId: "", environmentId: "", branchPattern: "", requirePrLink: true, requireTestsPassing: true, requireReleaseTag: false, requireCodeowners: false, requireChangeTicket: false, requireSignedCommits: false, requireIndependentApprover: false, requireHumanReviewForAgentChanges: false, requirePromotionFromEnvironmentId: "", requiredCheckNames: "" });

/** The Agent's validated values onto the draft; anything it left out keeps the form's value. */
function applyRule(d: Draft, v: SetupValues): Draft {
  const next = { ...d };
  for (const key of ["repositoryId", "environmentId", "branchPattern", "requirePromotionFromEnvironmentId", "requiredCheckNames"] as const) if (typeof v[key] === "string") next[key] = v[key] as string;
  for (const [key] of CONTROLS) if (typeof v[key] === "boolean") (next as Record<string, unknown>)[key] = v[key];
  return next;
}

/** Which branches may deploy to which environment, and what each deploy must show first. Same rules as the desktop app. */
export function BranchDeployRulesPanel() {
  const router = useRouter();
  const [board, setBoard] = useState<Board | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/control/branch-policies", { cache: "no-store" }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; data?: Board } | null : null;
    if (res?.ok && body?.ok && body.data) { setBoard(body.data); setLoadFailed(false); } else setLoadFailed(true);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const repoName = (id: string) => board?.repositories.find((r) => r.id === id)?.displayName ?? "Unknown repository";
  const env = (id: string | null) => board?.environments.find((e) => e.id === id);
  const targetIsProd = env(draft?.environmentId ?? null)?.tier === "prod";

  // The Cover picture asks for a new rule for one repository and environment: open the form already
  // pointed at that pair, bring it into view and put the cursor in the one field still to fill.
  const pattern = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onAdd = (event: Event) => {
      const want = (event as CustomEvent<{ repositoryId?: string; environmentId?: string }>).detail;
      if (!board?.canManage || !want?.repositoryId || !want.environmentId) return;
      if (!board.repositories.some((r) => r.id === want.repositoryId) || !board.environments.some((e) => e.id === want.environmentId)) return;
      setDraft({ ...emptyDraft(), repositoryId: want.repositoryId, environmentId: want.environmentId });
      setMessage(undefined);
      requestAnimationFrame(() => { pattern.current?.scrollIntoView({ block: "center" }); pattern.current?.focus(); });
    };
    window.addEventListener(ADD_BRANCH_RULE, onAdd);
    return () => window.removeEventListener(ADD_BRANCH_RULE, onAdd);
  }, [board]);

  async function save() {
    if (!draft) return;
    setBusy(true);
    const res = await fetch("/api/control/branch-policies", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      ...draft,
      ...(targetIsProd ? { requirePrLink: true, requireTestsPassing: true } : {}),
      requirePromotionFromEnvironmentId: draft.requirePromotionFromEnvironmentId || undefined,
      requiredCheckNames: draft.requiredCheckNames.split(",").map((s) => s.trim()).filter(Boolean),
    }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
    setBusy(false);
    if (res?.ok && body?.ok) { setDraft(null); setMessage(undefined); await load(); router.refresh(); return; }
    setMessage(errorText(body?.error));
  }
  async function remove(rule: Rule) {
    setBusy(true);
    const res = await fetch(`/api/control/branch-policies?id=${encodeURIComponent(rule.id)}`, { method: "DELETE" }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
    setBusy(false);
    if (res?.ok && body?.ok) { setMessage(undefined); await load(); router.refresh(); return; }
    setMessage(errorText(body?.error));
  }

  if (loadFailed) return <div role="alert" className="cockpit-notice mt-3"><p>Branch deploy rules could not be read.</p><button type="button" onClick={() => void load()} className="cockpit-btn cockpit-btn-sm">Try again</button></div>;
  if (!board) return <p role="status" className="cockpit-loading mt-3" aria-live="polite">Loading branch deploy rules…</p>;

  // Production deploys of a repository are refused until it has an enabled rule for that production environment.
  const gaps = board.environments.filter((e) => e.tier === "prod").flatMap((e) => board.repositories
    .filter((r) => !board.policies.some((p) => p.enabled && p.environmentId === e.id && p.repositoryId === r.id))
    .map((r) => `${r.displayName} → ${e.name}`));

  return (
    <div className="mt-4 space-y-3">
      {board.policies.length === 0 && <p className="cockpit-empty">{gaps.length > 0 ? "No branch deploy rules yet. Other environments accept any branch until they have one." : "No branch deploy rules yet. Production deploys are refused until a repository has a rule for that environment; other environments accept any branch."}</p>}
      {gaps.length > 0 && <div role="note" className="rounded-lg border border-white/10 bg-white/4 p-3 text-xs text-amber-200">
        <p><span aria-hidden="true" className="mr-2 inline-block h-2 w-2 rounded-full bg-amber-400" />Production deploys are refused for {gaps.length === 1 ? "this repository" : `these ${gaps.length} repositories`} until a rule is added:</p>
        <ul className="mt-1 list-disc pl-8 font-mono text-[12px] text-amber-100/90">{gaps.slice(0, 5).map((g) => <li key={g}>{g}</li>)}{gaps.length > 5 && <li className="font-sans">and {gaps.length - 5} more</li>}</ul>
      </div>}
      {board.policies.map((rule) => {
        const target = env(rule.environmentId);
        const from = env(rule.requirePromotionFromEnvironmentId);
        const needs = CONTROLS.filter(([k]) => rule[k] === true).map(([, label]) => label);
        if (from) needs.push(`Promoted from ${from.name}`);
        if (rule.requiredCheckNames?.length) needs.push(`Checks: ${rule.requiredCheckNames.join(", ")}`);
        return (
          <div key={rule.id} className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-white/8 p-3">
            <div className="min-w-0">
              <p className="text-sm"><span className="font-mono text-zinc-300">{repoName(rule.repositoryId)}</span> · <span className="font-mono">{rule.branchPattern}</span> → {target?.name ?? "Unknown environment"}
                {target?.tier === "prod" && <span className="ml-2 rounded-full bg-red-500/10 px-2 py-0.5 text-[12px] text-red-300">production</span>}
                {!rule.enabled && <span className="ml-2 rounded-full bg-white/5 px-2 py-0.5 text-[12px] text-zinc-400">off</span>}</p>
              <p className="mt-1 text-xs text-zinc-400">{needs.length ? `Needs: ${needs.join(" · ")}` : "No extra checks"}</p>
            </div>
            {board.canManage && <button type="button" disabled={busy} onClick={() => void remove(rule)} aria-label={`Remove rule ${rule.branchPattern} to ${target?.name ?? "environment"}`} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">Remove</button>}
          </div>
        );
      })}
      {!board.canManage && <p className="text-xs text-zinc-500">Owners and admins add and remove rules, here or in the desktop app under Settings → Environments.</p>}
      {board.canManage && !draft && <button type="button" onClick={() => { setDraft({ ...emptyDraft(), repositoryId: board.repositories.length === 1 ? board.repositories[0].id : "" }); setMessage(undefined); }} className="cockpit-btn">Add a rule</button>}
      {board.canManage && draft && (
        <form onSubmit={(e) => { e.preventDefault(); void save(); }} aria-label="New branch deploy rule" className="space-y-3 rounded-lg border border-white/10 bg-[#111111] p-4">
          <SetupAssist task="branch_deploy_rule" onApply={(v) => setDraft((d) => d && applyRule(d, v))} options={{
            repositoryId: board.repositories.map((r) => ({ value: r.id, label: r.displayName })),
            environmentId: board.environments.map((e) => ({ value: e.id, label: `${e.name} (${e.tier})` })),
            requirePromotionFromEnvironmentId: board.environments.map((e) => ({ value: e.id, label: `${e.name} (${e.tier})` })),
          }} />
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-xs text-zinc-400">Repository
              <select required value={draft.repositoryId} onChange={(e) => setDraft({ ...draft, repositoryId: e.target.value })} className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100">
                <option value="">Choose…</option>{board.repositories.map((r) => <option key={r.id} value={r.id}>{r.displayName}</option>)}
              </select></label>
            <label className="text-xs text-zinc-400">Branch pattern
              <input ref={pattern} required value={draft.branchPattern} onChange={(e) => setDraft({ ...draft, branchPattern: e.target.value })} placeholder="main or release/*" className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 font-mono text-sm text-zinc-100" /></label>
            <label className="text-xs text-zinc-400">Deploys to
              <select required value={draft.environmentId} onChange={(e) => setDraft({ ...draft, environmentId: e.target.value })} className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100">
                <option value="">Choose…</option>{board.environments.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.tier})</option>)}
              </select></label>
          </div>
          <fieldset className="flex flex-wrap gap-x-4 gap-y-2"><legend className="mb-1 text-xs text-zinc-400">Each deploy must show</legend>
            {CONTROLS.map(([key, label]) => {
              const locked = targetIsProd && PROD_REQUIRED.has(key);
              return <label key={key} className="flex items-center gap-1.5 text-xs text-zinc-200"><input type="checkbox" checked={locked || (draft[key] as boolean)} disabled={locked} aria-describedby={locked ? "branch-rule-prod-note" : undefined} onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })} />{label}{locked && <span className="text-zinc-500">(required for production)</span>}</label>;
            })}
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs text-zinc-400">Promoted from
              <select required={targetIsProd} value={draft.requirePromotionFromEnvironmentId} onChange={(e) => setDraft({ ...draft, requirePromotionFromEnvironmentId: e.target.value })} className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100">
                <option value="">{targetIsProd ? "Choose an earlier environment…" : "No earlier environment"}</option>{board.environments.filter((e) => e.id !== draft.environmentId).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select></label>
            <label className="text-xs text-zinc-400">Required checks (comma separated)
              <input value={draft.requiredCheckNames} onChange={(e) => setDraft({ ...draft, requiredCheckNames: e.target.value })} placeholder="build, test" className="mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100" /></label>
          </div>
          {targetIsProd && <p id="branch-rule-prod-note" className="text-xs text-amber-300">Production rules always require a merged pull request, passing tests and promotion from an earlier environment.</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className="cockpit-btn cockpit-btn-primary disabled:opacity-50">Add rule</button>
            <button type="button" onClick={() => { setDraft(null); setMessage(undefined); }} className="cockpit-btn">Cancel</button>
          </div>
        </form>
      )}
      {message && <p role="alert" className="text-xs text-amber-300">{message}</p>}
    </div>
  );
}
