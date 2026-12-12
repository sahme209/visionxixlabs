"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  blankStep, conditionSentence, newStepId, readDefinition, renameStep, scopeSentence, slugFromName,
  type EnvironmentFacts, type EnvironmentImpact, type Issue, type Plan, type ProcessDefinition, type ProcessStep, type StepKind,
} from "@/lib/deployProcess/processKernel";
import { substitutionSentence, SUBSTITUTION_FORMATS, type FileSubstitution } from "@/lib/deployProcess/fileSubstitution";
import { variableScopeLabel, type ProcessVariable } from "@/lib/deployProcess/processVariables";
import { expandTemplate, templateUpdates, TEMPLATE_CATEGORIES, type StepTemplate } from "@/lib/deployProcess/stepTemplates";

interface ProcessRow { slug: string; name: string; description: string | null; repositoryFullName: string | null; version: number; steps: number; manualSteps: number; savedAt: string | null; waitingForApproval: boolean }
interface ListData { processes: ProcessRow[]; templates: StepTemplate[]; canEdit: boolean }
interface VersionRow { version: number; note: string | null; createdAt: string; approved: boolean; changes: Array<{ slug: string; name: string; change: string; fields: string[] }> }
interface ChangeRow { id: string; status: string; note: string | null; requestedBy: string; createdAt: string; blockedDetail: string | null; concerns: Array<{ environmentSlug: string; concerns: string[] }> | null; changes: VersionRow["changes"] }
interface OneData { process: { slug: string; name: string; description: string | null; repositoryFullName: string | null; version: number }; definition: ProcessDefinition; environments: EnvironmentFacts[]; versions: VersionRow[]; changes: ChangeRow[]; templates: StepTemplate[]; canEdit: boolean; userId: string }
interface Preview { issues: Issue[]; plans: Plan[]; impact: EnvironmentImpact[]; needsApproval: string[] }

const ERRORS: Record<string, string> = {
  process_exists: "A process with that short name already exists.",
  slug_invalid: "The short name is lower-case letters, digits and dashes.",
  name_invalid: "Give the process a name of up to 80 characters.",
  repository_invalid: "The repository is owner/name.",
  workspace_admin_required: "Only owners and admins can change deploy processes.",
  version_moved: "Someone saved a newer version while you were editing. Reload to see it; your edits are kept until you do.",
  change_waiting: "A change to this process is waiting for approval. Withdraw it, or wait for the decision.",
  process_invalid: "Fix the problems listed before saving.",
};
const KIND_LABEL: Record<StepKind, string> = { script: "Script", manual_intervention: "Manual intervention", health_check: "Health check", wait: "Wait", substitute_files: "Fill config files", verify: "Verify with V19 Watch" };
const input = "mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100";
const randomPart = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2));
const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

async function post(body: Record<string, unknown>) {
  const res = await fetch("/api/control/deploy-processes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const json = res ? await res.json().catch(() => null) as { ok?: boolean; data?: unknown; error?: string; issues?: Issue[]; detail?: string } | null : null;
  return { ok: !!(res?.ok && json?.ok), data: json?.data, error: json?.error, issues: json?.issues, detail: json?.detail };
}

export function DeployProcessEditor({ initialSlug }: { initialSlug: string | null }) {
  const [slug, setSlug] = useState<string | null>(initialSlug);
  const open = (s: string | null) => { setSlug(s); const url = new URL(window.location.href); if (s) url.searchParams.set("process", s); else url.searchParams.delete("process"); window.history.replaceState(null, "", url); };
  return slug ? <ProcessView slug={slug} onBack={() => open(null)} /> : <ProcessList onOpen={open} />;
}

function ProcessList({ onOpen }: { onOpen: (slug: string) => void }) {
  const [data, setData] = useState<ListData | null>(null);
  const [error, setError] = useState<string>();
  const [draft, setDraft] = useState<{ name: string; slug: string; repositoryFullName: string } | null>(null);
  const load = useCallback(async () => {
    const res = await fetch("/api/control/deploy-processes", { cache: "no-store" }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; data?: ListData } | null : null;
    if (body?.ok && body.data) { setData(body.data); setError(undefined); } else setError("Deploy processes could not be read.");
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function create() {
    if (!draft) return;
    const r = await post({ action: "create", name: draft.name.trim(), slug: draft.slug.trim(), repositoryFullName: draft.repositoryFullName.trim() || null });
    if (r.ok) { onOpen(draft.slug.trim()); return; }
    setError(ERRORS[r.error ?? ""] ?? "The process could not be created. Try again.");
  }
  return (
    <div className="mt-6">
      <div className="flex flex-wrap items-center gap-3">
        {data?.canEdit && !draft && <button type="button" onClick={() => setDraft({ name: "", slug: "", repositoryFullName: "" })} className="cockpit-btn cockpit-btn-primary">New deploy process</button>}
        {data && <p className="text-xs text-zinc-500">{data.templates.length} step templates available ({data.templates.filter((t) => !t.builtIn).length} your own).</p>}
      </div>
      {draft && (
        <form onSubmit={(e) => { e.preventDefault(); void create(); }} aria-label="New deploy process" className="mt-4 grid gap-3 rounded-xl border border-white/10 p-4 text-xs sm:grid-cols-3">
          <label className="text-zinc-400">Name<input required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value, slug: draft.slug || "" })} onBlur={() => !draft.slug && setDraft({ ...draft, slug: slugFromName(draft.name, new Set()) })} placeholder="Payments API" className={input} /></label>
          <label className="text-zinc-400">Short name<input required value={draft.slug} onChange={(e) => setDraft({ ...draft, slug: e.target.value.toLowerCase() })} placeholder="payments-api" className={`${input} font-mono`} /></label>
          <label className="text-zinc-400">Repository (optional)<input value={draft.repositoryFullName} onChange={(e) => setDraft({ ...draft, repositoryFullName: e.target.value })} placeholder="acme/payments" className={`${input} font-mono`} /></label>
          <div className="flex gap-2 sm:col-span-3"><button type="submit" className="cockpit-btn cockpit-btn-primary">Create</button><button type="button" onClick={() => setDraft(null)} className="min-h-9 px-3 text-sm text-zinc-400">Cancel</button></div>
        </form>
      )}
      {error && <div role="alert" className="cockpit-notice mt-3"><p>{error}</p>{!data && <button type="button" onClick={() => void load()} className="cockpit-btn cockpit-btn-sm">Try again</button>}</div>}
      {data && data.processes.length === 0 && !draft && <p className="cockpit-empty-line mt-4">No deploy processes yet. A process lists the steps a deploy runs, in order, and where each one runs.</p>}
      {data && data.processes.length > 0 && (
        <ul className="mt-6 space-y-3">{data.processes.map((p) => (
          <li key={p.slug}>
            <button type="button" onClick={() => onOpen(p.slug)} className="block w-full rounded-xl border border-white/8 p-4 text-left hover:border-white/20">
              <p className="text-sm text-zinc-100">{p.name}{p.waitingForApproval && <span className="ml-2 rounded-full border border-white/15 px-2 py-0.5 text-xs text-zinc-300">change waiting for approval</span>}</p>
              <p className="mt-1 font-mono text-[12px] text-zinc-500">{p.slug}{p.repositoryFullName ? ` · ${p.repositoryFullName}` : ""} · {p.version ? `version ${p.version}` : "not saved yet"} · {p.steps} step{p.steps === 1 ? "" : "s"}{p.manualSteps ? ` · ${p.manualSteps} manual` : ""}</p>
            </button>
          </li>
        ))}</ul>
      )}
    </div>
  );
}

function ProcessView({ slug, onBack }: { slug: string; onBack: () => void }) {
  const [data, setData] = useState<OneData | null>(null);
  const [def, setDef] = useState<ProcessDefinition>({ steps: [] });
  const [dirty, setDirty] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [planEnv, setPlanEnv] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [adding, setAdding] = useState<StepTemplate | null>(null);
  const [picker, setPicker] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/control/deploy-processes?slug=${encodeURIComponent(slug)}`, { cache: "no-store" }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; data?: OneData } | null : null;
    if (body?.ok && body.data) { setData(body.data); setDef(readDefinition(body.data.definition)); setDirty(false); setPlanEnv((p) => p ?? body.data!.environments.find((e) => e.tier === "prod")?.slug ?? body.data!.environments[0]?.slug ?? null); }
    else setMessage({ tone: "bad", text: "This process could not be read." });
  }, [slug]);
  useEffect(() => { void load(); }, [load]);

  // Check and plan on every edit, a moment after typing stops.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!data) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => { const r = await post({ action: "preview", slug, definition: def }); if (r.ok) setPreview(r.data as Preview); }, 400);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [def, data, slug]);

  const update = (next: Partial<ProcessDefinition>) => { setDef((d) => ({ ...d, ...next })); setDirty(true); setMessage(null); };
  const updateStep = (id: string, patch: Partial<ProcessStep>) => update({ steps: def.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) });
  const taken = useMemo(() => new Set(def.steps.map((s) => s.slug)), [def]);
  const waiting = data?.changes.find((c) => c.status === "awaiting_approval") ?? null;
  const updates = useMemo(() => (data ? templateUpdates(def.steps, data.templates) : []), [def, data]);
  const issues = preview?.issues ?? [];
  const errors = issues.filter((i) => i.level === "error");

  function addBlank(kind: StepKind) {
    const name = KIND_LABEL[kind];
    const step = blankStep(kind, newStepId(randomPart), slugFromName(name, taken), uniqueName(name, def.steps));
    if (kind === "script") step.script = { shell: "bash", body: "set -euo pipefail\n" };
    update({ steps: [...def.steps, step] }); setSelected(step.id); setPicker(false);
  }
  function addFromTemplate(t: StepTemplate, values: Record<string, string>) {
    const ex = expandTemplate(t, values);
    if (!ex.ok) return ex.errors;
    const name = uniqueName(t.name, def.steps);
    const step: ProcessStep = { ...blankStep(t.kind, newStepId(randomPart), slugFromName(name, taken), name), ...ex.step.fields, ...(Object.keys(ex.step.env).length ? { env: ex.step.env } : {}), template: { id: t.id, version: t.version, parameters: values } };
    update({ steps: [...def.steps, step] }); setSelected(step.id); setAdding(null); setPicker(false);
    return null;
  }
  function move(id: string, by: -1 | 1) {
    const i = def.steps.findIndex((s) => s.id === id); const j = i + by;
    if (i < 0 || j < 0 || j >= def.steps.length) return;
    const steps = [...def.steps]; [steps[i], steps[j]] = [steps[j]!, steps[i]!];
    if (steps[0]!.startTrigger === "with_previous") steps[0] = { ...steps[0]!, startTrigger: "after_previous" };
    update({ steps });
  }
  async function save() {
    if (!data) return;
    const r = await post({ action: "save", slug, expectedVersion: data.process.version, definition: def, note: note.trim() || null });
    if (!r.ok) { setMessage({ tone: "bad", text: r.detail ?? ERRORS[r.error ?? ""] ?? "The process could not be saved. Try again." }); return; }
    const d = r.data as { outcome: string; version?: number; environments?: string[] };
    setNote("");
    setMessage({ tone: "ok", text: d.outcome === "saved" ? `Saved as version ${d.version}. No production environment's steps changed, so it applies now.` : d.outcome === "unchanged" ? "Nothing changed." : `Waiting for approval in ${d.environments?.join(", ")}: this changes what runs there. It becomes the current version once approved.` });
    await load();
  }
  async function act(body: Record<string, unknown>, done: string) {
    const r = await post(body);
    setMessage(r.ok ? { tone: "ok", text: done } : { tone: "bad", text: r.detail ?? ERRORS[r.error ?? ""] ?? "That didn't work. Try again." });
    if (r.ok) await load();
  }

  if (!data) return <div className="mt-6"><button type="button" onClick={onBack} className="cockpit-link text-sm">← All processes</button>{message && <p role="alert" className="cockpit-notice mt-3">{message.text}</p>}</div>;
  const sel = def.steps.find((s) => s.id === selected) ?? null;
  const plan = preview?.plans.find((p) => p.environment.slug === planEnv) ?? null;
  const impactHere = preview?.impact.find((i) => i.environment.slug === planEnv) ?? null;

  return (
    <div className="mt-6 space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={onBack} className="cockpit-link text-sm">← All processes</button>
        <h2 className="text-xl font-semibold text-zinc-100">{data.process.name}</h2>
        <span className="font-mono text-xs text-zinc-500">{data.process.slug} · {data.process.version ? `version ${data.process.version}` : "not saved yet"}{dirty ? " · unsaved changes" : ""}</span>
      </div>

      {waiting && (
        <div className="rounded-xl border border-white/15 p-4 text-sm">
          <p className="text-zinc-100">A new version is waiting for approval</p>
          <p className="mt-1 text-xs text-zinc-400">{waiting.changes.length ? waiting.changes.map((c) => `${c.name} ${c.change}`).join(" · ") : "Step settings changed"}{waiting.blockedDetail ? ` · ${waiting.blockedDetail}` : ""}</p>
          {(waiting.concerns ?? []).filter((c) => c.concerns.length).map((c) => <p key={c.environmentSlug} className="mt-1 text-xs text-zinc-300">{c.environmentSlug}: {c.concerns.join("; ")}</p>)}
          <p className="mt-2 text-xs text-zinc-500">Approvers decide it in Governance → Approvals like any production change. <a className="cockpit-link" href="/control/governance">Open approvals</a></p>
          {(data.canEdit || waiting.requestedBy === data.userId) && <button type="button" onClick={() => void act({ action: "withdraw", changeId: waiting.id }, "Withdrawn.")} className="cockpit-btn cockpit-btn-sm mt-2">Withdraw</button>}
        </div>
      )}

      {updates.length > 0 && <p className="text-xs text-zinc-400">Newer template versions: {updates.map((u) => `${u.stepName} (${u.templateName} ${u.from} → ${u.to})`).join(", ")}. Open the step to take the new version; it is saved like any other change.</p>}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <section aria-label="Steps">
          <ol className="space-y-2">
            {def.steps.map((s, i) => {
              const parallel = s.startTrigger === "with_previous";
              const mine = issues.filter((x) => x.stepSlug === s.slug);
              return (
                <li key={s.id} className={parallel ? "ml-6 border-l border-white/10 pl-3" : ""}>
                  <button type="button" onClick={() => setSelected(s.id)} aria-current={selected === s.id} className={`block w-full rounded-xl border p-3 text-left ${selected === s.id ? "border-white/40" : "border-white/8 hover:border-white/20"}`}>
                    <p className="text-sm text-zinc-100"><span className="mr-2 font-mono text-xs text-zinc-500">{i + 1}</span>{s.name}{s.required && <span className="ml-2 text-xs text-zinc-400">required</span>}{parallel && <span className="ml-2 text-xs text-zinc-400">in parallel</span>}</p>
                    <p className="mt-1 text-xs text-zinc-500">{KIND_LABEL[s.kind]}{s.template ? ` · ${s.template.id} v${s.template.version}` : ""} · {scopeSentence(s.scope)}{s.runWhen !== "success" ? ` · ${conditionSentence(s)}` : ""}{s.roles.length ? ` · on ${s.roles.join(", ")}${s.windowSize ? `, ${s.windowSize} at a time` : ""}` : ""}{s.outputs.length ? ` · sets ${s.outputs.join(", ")}` : ""}{s.kind === "substitute_files" && s.files ? ` · ${substitutionSentence(s.files)}` : ""}</p>
                    {mine.map((x) => <p key={x.code + x.message} className={`mt-1 text-xs ${x.level === "error" ? "text-red-300" : "text-zinc-300"}`}>{x.level === "error" ? "Problem: " : "Note: "}{x.message}</p>)}
                  </button>
                </li>
              );
            })}
          </ol>
          {def.steps.length === 0 && <p className="cockpit-empty-line">No steps yet.</p>}
          {data.canEdit && !waiting && (
            <div className="mt-3">
              <button type="button" onClick={() => setPicker(!picker)} aria-expanded={picker} className="cockpit-btn cockpit-btn-sm">Add a step</button>
              {picker && <TemplatePicker templates={data.templates} onBlank={addBlank} onTemplate={(t) => { if (t.parameters.length) setAdding(t); else addFromTemplate(t, {}); }} />}
              {adding && <TemplateParams template={adding} onCancel={() => setAdding(null)} onAdd={(v) => addFromTemplate(adding, v)} />}
            </div>
          )}
          {issues.filter((x) => !x.stepSlug).map((x) => <p key={x.code} className="mt-2 text-xs text-red-300">{x.message}</p>)}
        </section>

        <section aria-label="Step settings">
          {!sel && <ProcessVariables variables={def.variables ?? []} steps={def.steps.map((s) => s.slug)} readOnly={!data.canEdit || !!waiting} onChange={(variables) => update({ variables })} />}
          {sel ? <StepForm key={sel.id} step={sel} index={def.steps.indexOf(sel)} readOnly={!data.canEdit || !!waiting} templates={data.templates}
            onChange={(patch) => updateStep(sel.id, patch)}
            onRename={(to) => { const next = renameStep(def, sel.slug, to); update(next); }}
            onMove={(by) => move(sel.id, by)}
            onRemove={() => { update({ steps: def.steps.filter((s) => s.id !== sel.id) }); setSelected(null); }}
            onDuplicate={() => { const copy: ProcessStep = { ...structuredClone(sel), id: newStepId(randomPart), slug: slugFromName(sel.slug, taken), name: uniqueName(sel.name, def.steps) }; const at = def.steps.indexOf(sel) + 1; update({ steps: [...def.steps.slice(0, at), copy, ...def.steps.slice(at)] }); setSelected(copy.id); }} />
            : <p className="text-sm text-zinc-500">Choose a step to see and change its settings.</p>}
        </section>
      </div>

      <section aria-label="Plan per environment" className="rounded-xl border border-white/8 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-medium text-zinc-100">What runs where</h3>
          {data.environments.map((e) => {
            const changed = preview?.impact.find((i) => i.environment.slug === e.slug)?.changed;
            return <button key={e.slug} type="button" onClick={() => setPlanEnv(e.slug)} aria-pressed={planEnv === e.slug} className={`rounded-full border px-3 py-1 text-xs ${planEnv === e.slug ? "border-white/50 text-zinc-100" : "border-white/10 text-zinc-400"}`}>{e.name}{changed && dirty ? " •" : ""}</button>;
          })}
        </div>
        {data.environments.length === 0 && <p className="mt-2 text-xs text-zinc-500">Add environments in Governance to see each one's plan.</p>}
        {plan && (
          <div className="mt-3 text-sm">
            <ol className="space-y-1">{plan.stages.map((st, i) => (
              <li key={i} className="text-zinc-200"><span className="mr-2 font-mono text-xs text-zinc-500">{i + 1}</span>{st.map((p) => p.name + (p.manual ? " (waits for a person)" : "")).join("  ‖  ")}</li>
            ))}</ol>
            {plan.skipped.length > 0 && <p className="mt-2 text-xs text-zinc-500">Not run here: {plan.skipped.map((s) => s.name).join(", ")}</p>}
            {dirty && impactHere && (impactHere.changed
              ? <p className="mt-2 text-xs text-zinc-300">Your edits change this environment's steps{impactHere.concerns.length ? `: ${impactHere.concerns.join("; ")}` : ""}.</p>
              : <p className="mt-2 text-xs text-zinc-500">Your edits don't change what runs here.</p>)}
          </div>
        )}
      </section>

      {data.canEdit && !waiting && (
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-64 flex-1 text-xs text-zinc-400">What changed and why (kept with the version)<input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className={input} /></label>
          <button type="button" disabled={!dirty || errors.length > 0} onClick={() => void save()} className="cockpit-btn cockpit-btn-primary disabled:opacity-40">{preview?.needsApproval.length && dirty ? `Save and ask ${preview.needsApproval.join(", ")} to approve` : "Save new version"}</button>
          {dirty && <button type="button" onClick={() => { setDef(data.definition); setDirty(false); }} className="min-h-9 px-3 text-sm text-zinc-400">Discard edits</button>}
        </div>
      )}
      {message && <p role={message.tone === "bad" ? "alert" : "status"} className={message.tone === "bad" ? "cockpit-notice" : "text-sm text-zinc-300"}>{message.text}</p>}

      <section aria-label="Versions">
        <h3 className="text-sm font-medium text-zinc-100">Versions</h3>
        {data.versions.length === 0 && <p className="mt-2 text-xs text-zinc-500">Not saved yet.</p>}
        <ul className="mt-2 space-y-2">{data.versions.map((v) => (
          <li key={v.version} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/8 px-3 py-2 text-xs">
            <span className="text-zinc-300">Version {v.version}{v.version === data.process.version ? " (current)" : ""} · {new Date(v.createdAt).toLocaleString()}{v.approved ? " · approved for production" : ""}{v.note ? ` · ${v.note}` : ""}<span className="block text-zinc-500">{v.changes.length ? v.changes.map((c) => `${c.name} ${c.change}${c.fields.length ? ` (${c.fields.join(", ")})` : ""}`).join(" · ") : "No step changes"}</span></span>
            {data.canEdit && !waiting && v.version !== data.process.version && <button type="button" onClick={() => void act({ action: "restore", slug, expectedVersion: data.process.version, version: v.version }, `Version ${v.version} restored as a new version (or sent for approval if production changes).`)} className="cockpit-btn cockpit-btn-sm">Restore</button>}
          </li>
        ))}</ul>
      </section>
    </div>
  );
}

function uniqueName(base: string, steps: readonly ProcessStep[]): string {
  const names = new Set(steps.map((s) => s.name.toLowerCase()));
  let name = base, n = 2;
  while (names.has(name.toLowerCase())) name = `${base} ${n++}`;
  return name;
}

function TemplatePicker({ templates, onBlank, onTemplate }: { templates: StepTemplate[]; onBlank: (k: StepKind) => void; onTemplate: (t: StepTemplate) => void }) {
  const newest = [...new Map(templates.sort((a, b) => a.version - b.version).map((t) => [t.id, t])).values()];
  return (
    <div className="mt-2 rounded-xl border border-white/10 p-3 text-xs">
      <p className="text-zinc-400">Start empty</p>
      <div className="mt-1 flex flex-wrap gap-2">{(["script", "manual_intervention", "health_check", "wait", "substitute_files", "verify"] as const).map((k) => <button key={k} type="button" onClick={() => onBlank(k)} className="cockpit-btn cockpit-btn-sm">{KIND_LABEL[k]}</button>)}</div>
      {TEMPLATE_CATEGORIES.map((c) => {
        const here = newest.filter((t) => t.category === c);
        if (!here.length) return null;
        return <div key={c} className="mt-3"><p className="text-zinc-400">{c}</p><ul className="mt-1 grid gap-1 sm:grid-cols-2">{here.map((t) => <li key={t.id}><button type="button" onClick={() => onTemplate(t)} className="block w-full rounded-lg border border-white/8 px-2 py-1.5 text-left hover:border-white/20"><span className="text-zinc-200">{t.name}</span>{!t.builtIn && <span className="ml-1 text-zinc-500">(yours)</span>}<span className="block text-zinc-500">{t.description}</span></button></li>)}</ul></div>;
      })}
    </div>
  );
}

function TemplateParams({ template, onAdd, onCancel }: { template: StepTemplate; onAdd: (v: Record<string, string>) => string[] | null; onCancel: () => void }) {
  const [values, setValues] = useState<Record<string, string>>(Object.fromEntries(template.parameters.map((p) => [p.name, p.default ?? ""])));
  const [errors, setErrors] = useState<string[]>([]);
  return (
    <form onSubmit={(e) => { e.preventDefault(); const clean = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim())); setErrors(onAdd(clean) ?? []); }} className="mt-2 space-y-2 rounded-xl border border-white/10 p-3 text-xs" aria-label={`${template.name} settings`}>
      <p className="text-zinc-200">{template.name}</p>
      {template.parameters.map((p) => (
        <label key={p.name} className="block text-zinc-400">{p.label}{p.required ? "" : " (optional)"}{p.type === "secret" ? " — a V19 secret, secret://NAME" : ""}
          {p.type === "multiline" ? <textarea value={values[p.name] ?? ""} onChange={(e) => setValues({ ...values, [p.name]: e.target.value })} rows={3} className={input} /> : <input value={values[p.name] ?? ""} onChange={(e) => setValues({ ...values, [p.name]: e.target.value })} placeholder={p.type === "secret" ? "secret://NAME" : p.help ?? ""} className={`${input} font-mono`} />}
        </label>
      ))}
      {errors.length > 0 && <ul role="alert" className="list-disc pl-5 text-red-300">{errors.map((e) => <li key={e}>{e}</li>)}</ul>}
      <div className="flex gap-2"><button type="submit" className="cockpit-btn cockpit-btn-primary cockpit-btn-sm">Add step</button><button type="button" onClick={onCancel} className="px-3 text-zinc-400">Cancel</button></div>
    </form>
  );
}

function StepForm({ step, index, readOnly, templates, onChange, onRename, onMove, onRemove, onDuplicate }: { step: ProcessStep; index: number; readOnly: boolean; templates: StepTemplate[]; onChange: (p: Partial<ProcessStep>) => void; onRename: (to: string) => void; onMove: (by: -1 | 1) => void; onRemove: () => void; onDuplicate: () => void }) {
  const [slugDraft, setSlugDraft] = useState(step.slug);
  const [selectors, setSelectors] = useState(step.scope.selectors.join(", "));
  const template = step.template ? templates.filter((t) => t.id === step.template!.id).sort((a, b) => b.version - a.version)[0] ?? null : null;
  const [params, setParams] = useState<Record<string, string>>(step.template?.parameters ?? {});
  const [paramErrors, setParamErrors] = useState<string[]>([]);
  function applyTemplate(t: StepTemplate) {
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v.trim()));
    const ex = expandTemplate(t, clean);
    if (!ex.ok) { setParamErrors(ex.errors); return; }
    setParamErrors([]);
    onChange({ ...ex.step.fields, env: Object.keys(ex.step.env).length ? ex.step.env : undefined, template: { id: t.id, version: t.version, parameters: clean } });
  }
  return (
    <fieldset disabled={readOnly} className="space-y-3 rounded-xl border border-white/10 p-4 text-xs">
      <legend className="px-1 text-sm text-zinc-100">Step {index + 1}: {KIND_LABEL[step.kind]}</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-zinc-400">Name<input value={step.name} onChange={(e) => onChange({ name: e.target.value })} className={input} /></label>
        <label className="text-zinc-400">Short name (other steps read its outputs by it)<input value={slugDraft} onChange={(e) => setSlugDraft(e.target.value.toLowerCase())} onBlur={() => { if (slugDraft !== step.slug && /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(slugDraft)) onRename(slugDraft); else setSlugDraft(step.slug); }} className={`${input} font-mono`} /></label>
      </div>
      {step.kind === "script" && step.script && !step.template && (
        <>
          <label className="block text-zinc-400">Shell<select value={step.script.shell} onChange={(e) => onChange({ script: { ...step.script!, shell: e.target.value as "bash" | "pwsh" } })} className={input}><option value="bash">Bash</option><option value="pwsh">PowerShell</option></select></label>
          <label className="block text-zinc-400">Script. Set an output with <code>echo &quot;##v19[set-output name=VERSION]1.4.2&quot;</code>; read one with <code>#{"{"}steps.short-name.outputs.VERSION{"}"}</code>.<textarea value={step.script.body} onChange={(e) => onChange({ script: { ...step.script!, body: e.target.value } })} rows={10} spellCheck={false} className={`${input} font-mono`} /></label>
        </>
      )}
      {step.template && (
        <div className="rounded-lg border border-white/8 p-3">
          <p className="text-zinc-300">From template {step.template.id}, version {step.template.version}{template && template.version > step.template.version ? ` (version ${template.version} is available)` : ""}</p>
          {template?.parameters.map((p) => (
            <label key={p.name} className="mt-2 block text-zinc-400">{p.label}{p.type === "secret" ? " (secret://NAME)" : ""}<input value={params[p.name] ?? ""} onChange={(e) => setParams({ ...params, [p.name]: e.target.value })} className={`${input} font-mono`} /></label>
          ))}
          {paramErrors.length > 0 && <ul role="alert" className="mt-2 list-disc pl-5 text-red-300">{paramErrors.map((e) => <li key={e}>{e}</li>)}</ul>}
          {template && <button type="button" onClick={() => applyTemplate(template)} className="cockpit-btn cockpit-btn-sm mt-2">{template.version > step.template.version ? `Use version ${template.version} with these values` : "Apply these values"}</button>}
          {step.script && <details className="mt-2"><summary className="cursor-pointer text-zinc-400">Script it runs</summary><pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap font-mono text-xs text-zinc-400">{step.script.body}</pre></details>}
        </div>
      )}
      {step.kind === "manual_intervention" && step.manual && (
        <>
          <label className="block text-zinc-400">Instructions for the person who answers<textarea value={step.manual.instructions} onChange={(e) => onChange({ manual: { ...step.manual!, instructions: e.target.value } })} rows={4} className={input} /></label>
          <label className="flex items-center gap-2 text-zinc-400"><input type="checkbox" checked={step.manual.allowDeployer} onChange={(e) => onChange({ manual: { ...step.manual!, allowDeployer: e.target.checked } })} />The person who started the deploy may answer it (off: someone else must)</label>
        </>
      )}
      {step.kind === "health_check" && step.healthCheck && (
        <div className="grid gap-3 sm:grid-cols-4">
          <label className="text-zinc-400 sm:col-span-4">Address<input value={step.healthCheck.url} onChange={(e) => onChange({ healthCheck: { ...step.healthCheck!, url: e.target.value } })} className={`${input} font-mono`} /></label>
          <label className="text-zinc-400">Expected status<input type="number" value={step.healthCheck.expectStatus} onChange={(e) => onChange({ healthCheck: { ...step.healthCheck!, expectStatus: Number(e.target.value) } })} className={input} /></label>
          <label className="text-zinc-400">Attempts<input type="number" value={step.healthCheck.attempts} onChange={(e) => onChange({ healthCheck: { ...step.healthCheck!, attempts: Number(e.target.value) } })} className={input} /></label>
          <label className="text-zinc-400">Seconds between<input type="number" value={step.healthCheck.intervalSeconds} onChange={(e) => onChange({ healthCheck: { ...step.healthCheck!, intervalSeconds: Number(e.target.value) } })} className={input} /></label>
        </div>
      )}
      {step.kind === "substitute_files" && step.files && <FilesForm files={step.files} onChange={(files) => onChange({ files })} />}
      {step.kind === "verify" && (
        <>
          <label className="block text-zinc-400">Minutes V19 Watch must say healthy (5–120)<input type="number" value={step.verify?.minutes ?? 15} onChange={(e) => onChange({ verify: { minutes: Number(e.target.value) } })} className={input} /></label>
          <p className="text-zinc-500">Reads V19 Watch for this release in the environment: its address, metric and log checks. Failing stops the release at once; healthy for the whole time goes on to the next step; anything else when the time is up waits for an owner or admin. Steps already run are not undone.</p>
        </>
      )}
      {step.kind === "wait" && <label className="block text-zinc-400">Seconds<input type="number" value={step.waitSeconds ?? 60} onChange={(e) => onChange({ waitSeconds: Number(e.target.value) })} className={input} /></label>}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-zinc-400">Starts<select value={step.startTrigger} onChange={(e) => onChange({ startTrigger: e.target.value as ProcessStep["startTrigger"] })} className={input}><option value="after_previous">After the step before finishes</option><option value="with_previous">In parallel with the step before</option></select></label>
        <label className="text-zinc-400">Runs<select value={step.runWhen} onChange={(e) => onChange({ runWhen: e.target.value as ProcessStep["runWhen"], ...(e.target.value === "expression" && !step.expression ? { expression: 'vars.Region == "eu"' } : {}) })} className={input}><option value="success">When everything before succeeded</option><option value="failure">Only after a failure (clean-up, alerts)</option><option value="always">Always</option><option value="expression">When a condition is true</option></select></label>
        {step.runWhen === "expression" && <label className="text-zinc-400 sm:col-span-2">Condition (vars.X, steps.short-name.outputs.X, environment.tier, deployment.failed; ==, !=, &amp;&amp;, ||, !)<input value={step.expression ?? ""} onChange={(e) => onChange({ expression: e.target.value })} className={`${input} font-mono`} /></label>}
        <label className="text-zinc-400">Environments<select value={step.scope.mode} onChange={(e) => onChange({ scope: { ...step.scope, mode: e.target.value as ProcessStep["scope"]["mode"] } })} className={input}><option value="all">Every environment</option><option value="only">Only these</option><option value="skip">Every environment except these</option></select></label>
        {step.scope.mode !== "all" && <label className="text-zinc-400">Which (env:staging, tier:prod, region:eu)<input value={selectors} onChange={(e) => setSelectors(e.target.value)} onBlur={() => onChange({ scope: { ...step.scope, selectors: list(selectors) } })} className={`${input} font-mono`} /></label>}
        <label className="text-zinc-400">If it fails<select value={step.onFailure} onChange={(e) => onChange({ onFailure: e.target.value as ProcessStep["onFailure"] })} className={input}><option value="stop">Stop the deploy</option><option value="ask">Ask a person: retry, skip or stop</option>{!step.required && <option value="continue">Carry on</option>}</select></label>
        <label className="text-zinc-400">Time limit (minutes)<input type="number" value={step.timeoutMinutes} onChange={(e) => onChange({ timeoutMinutes: Number(e.target.value) })} className={input} /></label>
        {step.kind !== "manual_intervention" && <>
          <label className="text-zinc-400">Target roles (empty: runs once)<input defaultValue={step.roles.join(", ")} onBlur={(e) => onChange({ roles: list(e.target.value) })} className={`${input} font-mono`} /></label>
          {step.roles.length > 0 && <label className="text-zinc-400">Rolling: targets at a time (empty: all at once)<input type="number" value={step.windowSize ?? ""} onChange={(e) => onChange({ windowSize: e.target.value ? Number(e.target.value) : undefined })} className={input} /></label>}
          <label className="text-zinc-400">Outputs it sets<input defaultValue={step.outputs.join(", ")} onBlur={(e) => onChange({ outputs: list(e.target.value) })} placeholder="VERSION, IMAGE_TAG" className={`${input} font-mono`} /></label>
        </>}
      </div>
      <label className="flex items-center gap-2 text-zinc-400"><input type="checkbox" checked={step.required} onChange={(e) => onChange({ required: e.target.checked, ...(e.target.checked && step.onFailure === "continue" ? { onFailure: "stop" as const } : {}) })} />Required: a deploy can&apos;t skip it</label>
      {!readOnly && <div className="flex flex-wrap gap-2 pt-1">
        <button type="button" onClick={() => onMove(-1)} className="cockpit-btn cockpit-btn-sm">Move up</button>
        <button type="button" onClick={() => onMove(1)} className="cockpit-btn cockpit-btn-sm">Move down</button>
        <button type="button" onClick={onDuplicate} className="cockpit-btn cockpit-btn-sm">Duplicate</button>
        <button type="button" onClick={onRemove} className="cockpit-btn cockpit-btn-sm">Remove</button>
      </div>}
    </fieldset>
  );
}

function FilesForm({ files, onChange }: { files: FileSubstitution; onChange: (f: FileSubstitution) => void }) {
  const [paths, setPaths] = useState(files.paths.join("\n"));
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-zinc-400 sm:col-span-2">Files, one per line (from the repository root; * within a folder, ** across folders)<textarea rows={3} value={paths} onChange={(e) => setPaths(e.target.value)} onBlur={() => onChange({ ...files, paths: paths.split("\n").map((x) => x.trim()).filter(Boolean) })} placeholder={"config/appsettings.json\ndeploy/**/*.yaml"} className={`${input} font-mono`} /></label>
      <label className="text-zinc-400">How<select value={files.format} onChange={(e) => onChange({ ...files, format: e.target.value as FileSubstitution["format"] })} className={input}>
        {SUBSTITUTION_FORMATS.map((f) => <option key={f} value={f}>{f === "tokens" ? "Replace #{NAME} tokens (any text file)" : f === "json" ? "JSON settings named like variables (Db.Host → DB__HOST)" : ".env lines named like variables"}</option>)}
      </select></label>
      <label className="text-zinc-400">Secrets the files may read as #{"{"}secret.name{"}"}<input defaultValue={files.secrets.join(", ")} onBlur={(e) => onChange({ ...files, secrets: list(e.target.value) })} placeholder="db-password" className={`${input} font-mono`} /></label>
      <label className="flex items-center gap-2 text-zinc-400 sm:col-span-2"><input type="checkbox" checked={files.strict} onChange={(e) => onChange({ ...files, strict: e.target.checked })} />Fail the step if a token or file is left unfilled (named in the log, never its value)</label>
    </div>
  );
}

function ProcessVariables({ variables, steps, readOnly, onChange }: { variables: ProcessVariable[]; steps: string[]; readOnly: boolean; onChange: (v: ProcessVariable[]) => void }) {
  const [draft, setDraft] = useState<{ name: string; value: string; selectors: string; steps: string } | null>(null);
  const add = () => {
    if (!draft) return;
    onChange([...variables, { name: draft.name.trim().toUpperCase(), value: draft.value, scope: { selectors: list(draft.selectors), steps: list(draft.steps) } }]);
    setDraft(null);
  };
  return (
    <div className="mb-4 rounded-xl border border-white/8 p-4 text-xs">
      <h3 className="text-sm font-medium text-zinc-100">Process variables</h3>
      <p className="mt-1 text-zinc-500">Values this process sets for its steps. The most specific one wins: a step beats an environment, env: beats tier:, tier: beats a tag. Two that tie with different values stop the plan until you narrow one. They win over the workspace&apos;s variables. Credentials go in V19 Secrets.</p>
      {variables.length === 0 && <p className="cockpit-empty-line mt-2">No process variables. Steps still get the environment&apos;s own variables.</p>}
      {variables.length > 0 && (
        <ul className="mt-3 space-y-1">{variables.map((v, i) => (
          <li key={`${v.name}-${i}`} className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-zinc-100">{v.name}</span>
            <span className="font-mono text-zinc-300">= {v.value.length > 60 ? `${v.value.slice(0, 60)}…` : v.value}</span>
            <span className="text-zinc-500">{variableScopeLabel(v)}</span>
            {!readOnly && <button type="button" onClick={() => onChange(variables.filter((_, j) => j !== i))} className="cockpit-btn cockpit-btn-sm">Remove</button>}
          </li>
        ))}</ul>
      )}
      {!readOnly && !draft && <button type="button" onClick={() => setDraft({ name: "", value: "", selectors: "", steps: "" })} className="cockpit-btn cockpit-btn-sm mt-3">Add a variable</button>}
      {draft && (
        <form onSubmit={(e) => { e.preventDefault(); add(); }} aria-label="New process variable" className="mt-3 grid gap-2 sm:grid-cols-2">
          <label className="text-zinc-400">Name<input required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="DATABASE_HOST" className={`${input} font-mono`} /></label>
          <label className="text-zinc-400">Value<input value={draft.value} onChange={(e) => setDraft({ ...draft, value: e.target.value })} placeholder="db.internal" className={`${input} font-mono`} /></label>
          <label className="text-zinc-400">Environments (empty: every one)<input value={draft.selectors} onChange={(e) => setDraft({ ...draft, selectors: e.target.value })} placeholder="env:production, region:eu" className={`${input} font-mono`} /></label>
          <label className="text-zinc-400">Steps (empty: every one)<input value={draft.steps} onChange={(e) => setDraft({ ...draft, steps: e.target.value })} placeholder={steps.slice(0, 2).join(", ") || "migrate"} className={`${input} font-mono`} /></label>
          <div className="flex gap-2 sm:col-span-2"><button type="submit" className="cockpit-btn cockpit-btn-primary">Add</button><button type="button" onClick={() => setDraft(null)} className="min-h-9 px-3 text-sm text-zinc-400">Cancel</button></div>
        </form>
      )}
    </div>
  );
}
