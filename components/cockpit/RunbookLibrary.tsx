"use client";
import { useCallback, useEffect, useState } from "react";
import { APPROVAL_LABEL, RUNBOOK_TEMPLATES, RUNBOOK_TRIGGERS, STEP_APPROVALS, TRIGGER_LABEL, approvalSummary, type RunbookSpec, type RunbookTrigger, type StepApproval } from "@/lib/releaseops/runbookLibrary";

interface Stored extends RunbookSpec { version: number; updatedAt: string }
interface Run { id: string; runbookKey: string; runbookTitle: string; environment: string; reason: string; requestedBy: string; requiredApprovals: number; approvals: number; approverIds?: string[]; status: string; conclusion: string | null; workflowUrl: string | null; createdAt: string }
const RUN_ERRORS: Record<string, string> = {
  runbook_runner_role_required: "Only owners, admins and operators can run runbooks.",
  not_enough_approvers: "This run needs more approvers than this workspace has besides you (owners and admins, or the environment's approver group). Add an admin or a group member, or lower the step's approval. Nothing was started.",
  runbook_environment_not_allowed: "This runbook isn't allowed to run in that environment.",
  runbook_not_executable: "This runbook has no workflow to run.",
  reason_required: "Say why you're running it (at least 10 characters).",
  self_approval_forbidden: "You asked for this run; someone else must approve it.",
  already_approved_by_you: "You already approved this run.",
  workflow_file_missing: "The runbook's workflow file isn't on its branch.",
  runbook_workflow_inputs_missing: "The runbook's workflow doesn't declare the inputs V19 sends (runbook, environment, v19_runbook_run and reason) under workflow_dispatch. Add them to the workflow, or point the runbook at a workflow made for runbooks.",
  runbook_changed_since_request: "The runbook changed after this run was requested. Ask again.",
  outside_change_window: "The environment's change window is closed.",
  deployment_freeze_active: "Deployments to this environment are frozen.",
  not_in_approver_group: "Only members of this environment's approver group can decide.",
  approver_rule_changed: "Who may approve changed after this run was requested. Ask again.",
  approver_no_longer_eligible: "An approver left the approver group or the workspace. Ask again.",
  change_ticket_required: "This environment needs an approved change ticket. Enter it, then run again.",
  change_ticket_not_approved: "That change ticket isn't approved.",
  change_ticket_not_recorded: "V19 hasn't received that change ticket from your change system yet.",
};
type Draft = RunbookSpec & { expectedVersion?: number };
const EMPTY: Draft = { key: "", title: "", trigger: "manual", enabled: true, steps: [{ title: "", detail: "", approval: "none" }] };
const ERRORS: Record<string, string> = {
  workspace_admin_required: "Only workspace owners and admins can change runbooks.",
  runbook_exists: "A runbook with this key already exists. Edit it instead.",
  runbook_changed: "Someone changed this runbook after you loaded it. The list has been reloaded.",
  runbook_limit_reached: "This workspace has reached its runbook limit.",
};
const APPROVAL_TONE: Record<StepApproval, string> = { none: "text-zinc-500", one_admin: "text-amber-300", two_admins: "text-rose-300" };

export function RunbookLibrary() {
  const [data, setData] = useState<{ canEdit: boolean; runbooks: Stored[] } | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [status, setStatus] = useState<{ kind: "busy" } | { kind: "error"; message: string; issues?: string[] } | { kind: "saved"; key: string } | null>(null);
  const [runs, setRuns] = useState<{ runs: Run[]; userId: string; canDecide: boolean; canRun?: boolean } | null>(null);
  const [runForm, setRunForm] = useState<{ key: string; environment: string; reason: string; changeTicket?: string } | null>(null);
  const [runMessage, setRunMessage] = useState<string>();
  const loadRuns = useCallback(async () => {
    try {
      const res = await fetch("/api/control/runbooks/runs", { cache: "no-store" });
      const body = await res.json().catch(() => null) as { ok?: boolean; data?: { runs: Run[]; userId: string; canDecide: boolean; canRun?: boolean } } | null;
      if (body?.ok && Array.isArray(body.data?.runs)) setRuns(body.data!);
    } catch { /* the list stays as it was */ }
  }, []);
  useEffect(() => { void loadRuns(); }, [loadRuns]);
  async function startRun() {
    if (!runForm) return;
    const res = await fetch("/api/control/runbooks/runs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(runForm) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string; data?: { status: string } } | null : null;
    if (res?.ok && body?.ok) { setRunForm(null); setRunMessage(body.data?.status === "awaiting_approval" ? "Run requested. It starts when the approvals its steps need are given." : "Run started."); await loadRuns(); return; }
    setRunMessage(RUN_ERRORS[body?.error ?? ""] ?? "The run could not be started. Try again.");
  }
  async function decideRun(id: string, decision: "approve" | "reject") {
    const res = await fetch(`/api/control/runbooks/runs/${encodeURIComponent(id)}/decide`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string; data?: { status?: string; error?: string } } | null : null;
    setRunMessage(res?.ok && body?.ok ? (body.data?.status === "dispatch_failed" ? `Your decision was recorded, but the run couldn't start: ${RUN_ERRORS[body.data.error ?? ""] ?? body.data.error ?? "unknown reason"}.` : undefined) : RUN_ERRORS[body?.error ?? ""] ?? "The decision could not be saved. Try again.");
    await loadRuns();
  }
  async function refreshRun(id: string) {
    await fetch(`/api/control/runbooks/runs/${encodeURIComponent(id)}`, { cache: "no-store" }).catch(() => null);
    await loadRuns();
  }

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/control/runbooks", { cache: "no-store" });
      const body = await res.json().catch(() => null) as { ok?: boolean; data?: { canEdit: boolean; runbooks: Stored[] } } | null;
      if (body?.ok && body.data) { setData(body.data); setLoadError(false); } else setLoadError(true);
    } catch { setLoadError(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function save() {
    if (!draft) return;
    setStatus({ kind: "busy" });
    const { expectedVersion, ...runbook } = draft;
    try {
      const res = await fetch("/api/control/runbooks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runbook, ...(expectedVersion ? { expectedVersion } : {}) }) });
      const body = await res.json().catch(() => null) as { ok?: boolean; error?: string; issues?: string[] } | null;
      if (res.ok && body?.ok) { setStatus({ kind: "saved", key: runbook.key }); setDraft(null); await load(); return; }
      if (body?.error === "runbook_changed") await load();
      setStatus({ kind: "error", message: ERRORS[body?.error ?? ""] ?? (body?.error === "runbook_invalid" ? "The runbook has problems:" : "The runbook could not be saved. Try again."), issues: body?.issues });
    } catch { setStatus({ kind: "error", message: "The runbook could not be reached. Try again." }); }
  }

  const setStep = (i: number, patch: Partial<Draft["steps"][number]>) => setDraft((d) => d && { ...d, steps: d.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const existing = new Set((data?.runbooks ?? []).map((r) => r.key));

  return (
    <section aria-labelledby="runbooks-heading" className="mt-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="runbooks-heading" className="text-base font-medium">Library</h2>
        <div className="flex flex-wrap gap-2 text-sm">
          <a href="/api/control/runbooks/export" className="inline-flex min-h-9 items-center rounded-full border border-white/15 px-4 text-zinc-200 hover:bg-white/5">Download runbooks file</a>
          {data?.canEdit && !draft && <button type="button" onClick={() => { setDraft({ ...EMPTY, steps: [...EMPTY.steps] }); setStatus(null); }} className="inline-flex min-h-9 items-center rounded-full bg-[#f3f3f3] px-4 text-black hover:bg-white">New runbook</button>}
        </div>
      </div>
      {loadError && <p role="status" className="mt-3 text-sm text-zinc-400">Runbooks could not be read.</p>}
      {status?.kind === "saved" && <p role="status" className="mt-3 text-sm text-emerald-300">Saved {status.key}.</p>}
      {data && data.runbooks.length === 0 && !draft && <p className="mt-3 text-sm text-zinc-400">No runbooks yet.{data.canEdit ? " Start from a template below or write your own." : ""}</p>}

      {data?.canEdit && !draft && RUNBOOK_TEMPLATES.some((t) => !existing.has(t.key)) && (
        <div className="mt-4">
          <p className="text-xs text-zinc-500">Start from a template (nothing is saved until you choose Save)</p>
          <ul className="mt-2 flex flex-wrap gap-2">{RUNBOOK_TEMPLATES.filter((t) => !existing.has(t.key)).map((t) => (
            <li key={t.key}><button type="button" onClick={() => { setDraft(structuredClone(t)); setStatus(null); }} className="rounded-full border border-white/10 px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/5">{t.title}</button></li>))}</ul>
        </div>)}

      {draft && (
        <form onSubmit={(e) => { e.preventDefault(); void save(); }} aria-label={draft.expectedVersion ? `Edit ${draft.key}` : "New runbook"} className="mt-4 space-y-4 rounded-xl border border-white/10 p-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-xs text-zinc-400">Title<input required maxLength={120} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className="mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100" /></label>
            <label className="text-xs text-zinc-400">Key<input required disabled={Boolean(draft.expectedVersion)} pattern="[a-z0-9][a-z0-9-]{0,62}" value={draft.key} onChange={(e) => setDraft({ ...draft, key: e.target.value })} className="mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm text-zinc-100 disabled:opacity-60" /></label>
            <label className="text-xs text-zinc-400">When<select value={draft.trigger} onChange={(e) => setDraft({ ...draft, trigger: e.target.value as RunbookTrigger })} className="mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100">{RUNBOOK_TRIGGERS.map((t) => <option key={t} value={t}>{TRIGGER_LABEL[t]}</option>)}</select></label>
          </div>
          <fieldset className="rounded-lg border border-white/8 p-3">
            <legend className="px-1 text-xs text-zinc-400">Run it (optional): a GitHub Actions workflow that does these steps</legend>
            <div className="grid gap-3 sm:grid-cols-4">
              <label className="text-xs text-zinc-400">Repository<input value={draft.execution?.repository ?? ""} placeholder="acme/ops" onChange={(e) => setDraft({ ...draft, execution: e.target.value ? { ref: "main", workflowFile: "", environments: [], ...draft.execution, repository: e.target.value } : undefined })} className="mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm text-zinc-100" /></label>
              <label className="text-xs text-zinc-400">Workflow file<input disabled={!draft.execution} value={draft.execution?.workflowFile ?? ""} placeholder="failover.yml" onChange={(e) => draft.execution && setDraft({ ...draft, execution: { ...draft.execution, workflowFile: e.target.value } })} className="mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm text-zinc-100 disabled:opacity-50" /></label>
              <label className="text-xs text-zinc-400">Branch<input disabled={!draft.execution} value={draft.execution?.ref ?? "main"} onChange={(e) => draft.execution && setDraft({ ...draft, execution: { ...draft.execution, ref: e.target.value } })} className="mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm text-zinc-100 disabled:opacity-50" /></label>
              <label className="text-xs text-zinc-400">Environments (slugs, comma separated)<input disabled={!draft.execution} value={(draft.execution?.environments ?? []).join(", ")} placeholder="production-dr" onChange={(e) => draft.execution && setDraft({ ...draft, execution: { ...draft.execution, environments: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) } })} className="mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm text-zinc-100 disabled:opacity-50" /></label>
            </div>
            <p className="mt-2 text-[11px] text-zinc-500">The workflow must declare the inputs runbook, environment, v19_runbook_run and reason. It runs with your own credentials; V19 only starts it after the approvals the steps need, and follows the run.</p>
          </fieldset>
          <ol className="space-y-3">{draft.steps.map((s, i) => (
            <li key={i} className="rounded-lg border border-white/8 p-3">
              <div className="flex flex-wrap items-end gap-3">
                <label className="min-w-0 flex-1 text-xs text-zinc-400">Step {i + 1}<input required maxLength={160} value={s.title} onChange={(e) => setStep(i, { title: e.target.value })} className="mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100" /></label>
                <label className="text-xs text-zinc-400">Approval<select value={s.approval} onChange={(e) => setStep(i, { approval: e.target.value as StepApproval })} className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100">{STEP_APPROVALS.map((a) => <option key={a} value={a}>{APPROVAL_LABEL[a]}</option>)}</select></label>
                <button type="button" disabled={draft.steps.length === 1} onClick={() => setDraft({ ...draft, steps: draft.steps.filter((_, j) => j !== i) })} aria-label={`Remove step ${i + 1}`} className="min-h-9 rounded-lg border border-white/10 px-3 text-xs text-zinc-300 disabled:opacity-40">Remove</button>
              </div>
              <label className="mt-2 block text-xs text-zinc-400">What to do<textarea maxLength={2000} rows={2} value={s.detail} onChange={(e) => setStep(i, { detail: e.target.value })} className="mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100" /></label>
            </li>))}
          </ol>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" disabled={draft.steps.length >= 30} onClick={() => setDraft({ ...draft, steps: [...draft.steps, { title: "", detail: "", approval: "none" }] })} className="min-h-9 rounded-full border border-white/15 px-4 text-sm text-zinc-200 disabled:opacity-40">Add step</button>
            <label className="flex items-center gap-2 text-sm text-zinc-300"><input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} />Enabled</label>
            <span className="flex-1" />
            <button type="button" onClick={() => { setDraft(null); setStatus(null); }} className="min-h-9 rounded-full px-4 text-sm text-zinc-300">Cancel</button>
            <button type="submit" disabled={status?.kind === "busy"} className="min-h-9 rounded-full bg-[#f3f3f3] px-4 text-sm text-black disabled:opacity-50">Save</button>
          </div>
          {status?.kind === "error" && <div role="alert" className="text-sm text-rose-300">{status.message}{status.issues && <ul className="mt-1 list-disc pl-5 text-xs">{status.issues.map((x) => <li key={x}>{x}</li>)}</ul>}</div>}
        </form>)}

      {data && data.runbooks.length > 0 && (
        <ul className="mt-4 space-y-3">{data.runbooks.map((r) => {
          const a = approvalSummary(r);
          return (
            <li key={r.key} className={`rounded-xl border p-4 ${r.enabled ? "border-white/8" : "border-white/5 opacity-60"}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div><p className="text-sm text-zinc-100">{r.title}{!r.enabled && <span className="ml-2 text-xs text-zinc-500">disabled</span>}</p><p className="font-mono text-[11px] text-zinc-500">{r.key} · version {r.version} · {TRIGGER_LABEL[r.trigger as RunbookTrigger] ?? r.trigger}</p></div>
                <div className="flex items-center gap-3 text-xs"><span className="text-zinc-400">{r.steps.length} steps · {a.gated ? `${a.gated} need${a.gated === 1 ? "s" : ""} approval` : "no approvals"}</span>
                  {r.execution && r.enabled && runs?.canRun && <button type="button" onClick={() => { setRunForm({ key: r.key, environment: r.execution!.environments[0] ?? "", reason: "" }); setRunMessage(undefined); }} className="rounded-full border border-white/10 px-3 py-1 text-zinc-200">Run</button>}
                  {data.canEdit && !draft && <button type="button" onClick={() => { setDraft({ key: r.key, title: r.title, trigger: r.trigger, enabled: r.enabled, steps: r.steps.map((s) => ({ ...s })), ...(r.execution ? { execution: { ...r.execution, environments: [...r.execution.environments] } } : {}), expectedVersion: r.version }); setStatus(null); }} className="rounded-full border border-white/10 px-3 py-1 text-zinc-200">Edit</button>}</div>
              </div>
              {r.execution && <p className="mt-2 font-mono text-[11px] text-zinc-500">runs {r.execution.repository}/.github/workflows/{r.execution.workflowFile}@{r.execution.ref} in {r.execution.environments.join(", ")}</p>}
              {runForm?.key === r.key && (
                <div className="mt-3 flex flex-wrap items-end gap-2 rounded-lg border border-white/10 p-3 text-xs">
                  <label className="text-zinc-400">Environment<select value={runForm.environment} onChange={(e) => setRunForm({ ...runForm, environment: e.target.value })} className="mt-1 block rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-sm text-zinc-100">{r.execution!.environments.map((e) => <option key={e} value={e}>{e}</option>)}</select></label>
                  <label className="min-w-0 flex-1 text-zinc-400">Why<input value={runForm.reason} onChange={(e) => setRunForm({ ...runForm, reason: e.target.value })} placeholder="Primary region is down (INC-42)" className="mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-sm text-zinc-100" /></label>
                  <label className="text-zinc-400">Change ticket (if required)<input value={runForm.changeTicket ?? ""} onChange={(e) => setRunForm({ ...runForm, changeTicket: e.target.value })} placeholder="CHG0012345" className="mt-1 block w-36 rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-sm text-zinc-100" /></label>
                  <button type="button" disabled={runForm.reason.trim().length < 10} onClick={() => void startRun()} className="min-h-8 rounded-full bg-[#f3f3f3] px-3 text-black disabled:opacity-50">{a.gated ? "Request run" : "Run now"}</button>
                  <button type="button" onClick={() => setRunForm(null)} className="min-h-8 px-2 text-zinc-400">Cancel</button>
                </div>)}
              <ol className="mt-3 space-y-1.5 text-sm">{r.steps.map((s, i) => (
                <li key={i} className="flex gap-3"><span className="w-5 shrink-0 text-right tabular-nums text-zinc-500">{i + 1}</span><span className="min-w-0 flex-1"><span className="text-zinc-200">{s.title}</span>{s.detail && <span className="block text-xs text-zinc-400">{s.detail}</span>}</span><span className={`shrink-0 text-xs ${APPROVAL_TONE[s.approval]}`}>{s.approval === "none" ? "" : APPROVAL_LABEL[s.approval]}</span></li>))}
              </ol>
            </li>);
        })}</ul>)}

      {runMessage && <p role="status" className="mt-3 text-sm text-zinc-300">{runMessage}</p>}
      {runs && runs.runs.length > 0 && (
        <div className="mt-8">
          <h3 className="text-sm font-medium">Recent runs</h3>
          <ul className="mt-3 divide-y divide-white/[0.07] border-y border-white/[0.07]">{runs.runs.map((run) => (
            <li key={run.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
              <div className="min-w-0">
                <p className="text-sm text-zinc-100">{run.runbookTitle} <span className="text-zinc-500">in {run.environment}</span></p>
                <p className="mt-0.5 text-zinc-400">&ldquo;{run.reason}&rdquo; · {run.status === "completed" ? `finished: ${run.conclusion ?? "unknown"}` : run.status.replaceAll("_", " ")}{run.requiredApprovals ? ` · ${run.approvals} of ${run.requiredApprovals} approvals` : ""} · {run.createdAt.slice(0, 16).replace("T", " ")} UTC</p>
              </div>
              <span className="flex items-center gap-2">
                {run.workflowUrl && <a href={run.workflowUrl} target="_blank" rel="noreferrer" className="text-zinc-300 underline underline-offset-2">Workflow run</a>}
                {run.workflowUrl && run.status !== "completed" && <button type="button" onClick={() => void refreshRun(run.id)} className="rounded-full border border-white/10 px-2.5 py-1 text-zinc-200">Refresh</button>}
                {run.status === "awaiting_approval" && runs.canDecide && run.requestedBy !== runs.userId && run.approverIds?.includes(runs.userId ?? "") && <span className="text-zinc-400">You approved · waiting for {run.requiredApprovals - run.approvals} more</span>}
                {run.status === "awaiting_approval" && runs.canDecide && run.requestedBy !== runs.userId && !run.approverIds?.includes(runs.userId ?? "") && <>
                  <button type="button" onClick={() => void decideRun(run.id, "approve")} className="rounded-full bg-zinc-100 px-2.5 py-1 text-zinc-950">Approve</button>
                  <button type="button" onClick={() => void decideRun(run.id, "reject")} className="rounded-full border border-white/12 px-2.5 py-1 text-zinc-200">Reject</button>
                </>}
              </span>
            </li>))}
          </ul>
        </div>)}
    </section>
  );
}
