import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowUp, Circle, Pencil, Play, Trash2, X } from "lucide-react";
import { APP_CONTROL_MAX_STEPS, playbookValueNames, type AppControlStep, type AppPlaybook } from "../../../lib/axiom/agentRuntime/appControl";
import { APP_CONTROL_EXCLUDE_ATTR, describeAppStep } from "../lib/appControlRunner";
import { desktopClient } from "../lib/desktopClient";
import { plainError } from "../lib/errorMessages";

type Recorder = { recording: boolean; steps: AppControlStep[]; full: boolean; start: () => void; stop: () => void; reset: () => void };

/** Playbooks in the Agent's Details panel: what the Agent has been taught, with Run and Remove. */
export function AgentPlaybooksSection({ recorder, revision, onRun, onChanged }: { recorder: Recorder; revision: number; onRun: (playbook: AppPlaybook) => void; onChanged: () => void }) {
  const [playbooks, setPlaybooks] = useState<AppPlaybook[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  // The server this app talks to doesn't offer playbooks yet (an older release).
  const [unavailable, setUnavailable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let current = true;
    void desktopClient.listAgentPlaybooks().then(result => {
      if (!current) return;
      setLoadFailed(false);
      if (result.ok) { setPlaybooks(result.data.playbooks); setError(null); setUnavailable(false); }
      else if (result.error === "HTTP 404") { setPlaybooks([]); setError(null); setUnavailable(true); }
      else { setPlaybooks(null); setLoadFailed(true); setError(plainError(result.error, "Playbooks couldn't be loaded. Nothing was lost.")); }
    });
    return () => { current = false; };
  }, [revision, attempt]);

  async function remove(playbook: AppPlaybook) {
    setRemoving(playbook.id);
    const result = await desktopClient.deleteAgentPlaybook(playbook.id);
    setRemoving(null);
    if (result.ok) onChanged();
    else setError(plainError(result.error, "The playbook couldn't be removed. Try again shortly."));
  }

  return (
    <section aria-labelledby="agent-playbooks-heading" className="rounded-lg border border-white/10 p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id="agent-playbooks-heading" className="text-xs font-medium text-zinc-200">Playbooks</h3>
        <button data-help-id="agent.playbooks.teach" type="button" disabled={recorder.recording || unavailable} onClick={recorder.start} className="btn-secondary text-xs">Teach a task</button>
      </div>
      <p className="mt-1 text-[11px] leading-4 text-zinc-500">Do a task in the app once and save it. When App control is on, the Agent can repeat it for you.</p>
      {error && <p role="alert" className="mt-2 text-[11px] text-zinc-200">{error}{loadFailed && <> <button data-help-id="agent.playbooks.retry" type="button" onClick={() => { setError(null); setLoadFailed(false); setAttempt(value => value + 1); }} className="underline underline-offset-2 hover:text-white">Try again</button></>}</p>}
      {unavailable ? <p role="status" className="mt-2 text-[11px] leading-4 text-zinc-400">Playbooks aren't on your V19 server yet. They turn on by themselves with the next server update; nothing to set up.</p>
        : playbooks === null ? (error ? null : <p className="mt-2 text-[11px] text-zinc-500">Loading playbooks…</p>)
        : playbooks.length === 0 ? <p className="mt-2 text-[11px] text-zinc-500">No playbooks yet.</p>
        : <ul className="mt-2 space-y-2">
          {playbooks.map(playbook => { const values = playbookValueNames(playbook.plan); return <li key={playbook.id} className="rounded-md bg-white/[0.03] px-2.5 py-2">
            {editing === playbook.id ? <PlaybookEditor playbook={playbook} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); onChanged(); }} /> : <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-xs text-zinc-100">{playbook.name}</p>
                <p className="text-[11px] text-zinc-500">{playbook.description ? `${playbook.description} · ` : ""}{playbook.plan.steps.length} step{playbook.plan.steps.length === 1 ? "" : "s"}</p>
                {values.length > 0 && <p className="text-[11px] text-zinc-500">Asks for {values.join(", ")}</p>}
              </div>
              <div className="flex shrink-0 gap-1">
                <button data-help-id="agent.playbooks.run" type="button" aria-label={`Run ${playbook.name}`} onClick={() => onRun(playbook)} className="rounded-md p-1 text-zinc-300 hover:bg-white/6 hover:text-white"><Play size={13} aria-hidden /></button>
                <button data-help-id="agent.playbooks.edit" type="button" aria-label={`Edit ${playbook.name}`} disabled={editing !== null} onClick={() => setEditing(playbook.id)} className="rounded-md p-1 text-zinc-400 hover:bg-white/6 hover:text-white disabled:opacity-50"><Pencil size={13} aria-hidden /></button>
                <button data-help-id="agent.playbooks.forget" type="button" aria-label={`Remove ${playbook.name}`} disabled={removing === playbook.id} onClick={() => void remove(playbook)} className="rounded-md p-1 text-zinc-400 hover:bg-white/6 hover:text-white disabled:opacity-50"><Trash2 size={13} aria-hidden /></button>
              </div>
            </div>}
          </li>; })}
        </ul>}
    </section>
  );
}

/** The field name a recorded typing or choosing step was given, read back from its note. */
function fieldLabel(step: AppControlStep): string | null {
  if (step.action !== "type" && step.action !== "select") return null;
  return step.note?.match(/(?:into|in) “([^”]+)”$/)?.[1] ?? null;
}

/** Inline editor for one playbook: rename it, reorder or remove steps, change typed text. */
function PlaybookEditor({ playbook, onCancel, onSaved }: { playbook: AppPlaybook; onCancel: () => void; onSaved: () => void }) {
  const [name, setName] = useState(playbook.name);
  const [description, setDescription] = useState(playbook.description);
  const [steps, setSteps] = useState<AppControlStep[]>(playbook.plan.steps);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const values = playbookValueNames({ summary: name, steps });

  function move(index: number, by: -1 | 1) {
    setSteps(current => { const next = [...current]; const [step] = next.splice(index, 1); next.splice(index + by, 0, step); return next; });
  }
  function editText(index: number, text: string) {
    setSteps(current => current.map((step, at) => {
      if (at !== index || (step.action !== "type" && step.action !== "select")) return step;
      // The recorded note quotes the old text ("Type “2.14” into “Title”"); rebuild it around the new text.
      const label = fieldLabel(step);
      const { note: _old, ...rest } = step;
      const next = step.action === "type" ? { ...rest, text } as AppControlStep : { ...rest, value: text } as AppControlStep;
      return label ? { ...next, note: describeAppStep(next, new Map([[step.target, label]])).slice(0, 160) } : next;
    }));
  }

  async function save() {
    if (!name.trim()) { setError("Give the playbook a name."); return; }
    if (steps.length === 0) { setError("Keep at least one step, or remove the playbook instead."); return; }
    setSaving(true);
    const result = await desktopClient.updateAgentPlaybook(playbook.id, { name: name.trim(), description: description.trim(), steps });
    setSaving(false);
    if (!result.ok) { setError(plainError(result.error, "The changes couldn't be saved. Try again shortly.")); return; }
    onSaved();
  }

  const field = "mt-1 block h-7 w-full rounded-md border border-white/10 bg-[#0f0e0d] px-2 text-xs text-zinc-100";
  const stepField = "mt-1 ml-5 block h-7 w-[calc(100%-1.25rem)] rounded-md border border-white/10 bg-[#0f0e0d] px-2 text-xs text-zinc-100";
  return (
    <form aria-label={`Edit ${playbook.name}`} onSubmit={event => { event.preventDefault(); void save(); }} onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); onCancel(); } }}>
      <label className="block text-[11px] text-zinc-400">Name
        <input data-help-id="agent.playbooks.edit-name" autoFocus value={name} maxLength={60} onChange={event => setName(event.target.value)} className={field} />
      </label>
      <label className="mt-2 block text-[11px] text-zinc-400">When to use it (optional)
        <input data-help-id="agent.playbooks.edit-description" value={description} maxLength={200} onChange={event => setDescription(event.target.value)} className={field} />
      </label>
      <p className="mt-2 text-[11px] text-zinc-400">Steps</p>
      <ol className="mt-1 space-y-1">
        {steps.map((step, index) => {
          const editable = step.action === "type" || step.action === "select";
          const fieldName = fieldLabel(step) ?? (editable ? step.target : "");
          const label = editable ? `${step.action === "type" ? "Type into" : "Choose in"} “${fieldName}”` : describeAppStep(step);
          return <li key={index} className="rounded-md border border-white/6 px-2 py-1.5">
            <div className="flex items-center gap-1.5">
              <span className="w-4 shrink-0 text-[11px] text-zinc-500">{index + 1}.</span>
              <span className="min-w-0 flex-1 truncate text-xs text-zinc-300" title={label}>{label}</span>
              <button type="button" aria-label={`Move step ${index + 1} up`} disabled={index === 0} onClick={() => move(index, -1)} className="rounded p-0.5 text-zinc-400 hover:bg-white/6 hover:text-white disabled:opacity-30"><ArrowUp size={12} aria-hidden /></button>
              <button type="button" aria-label={`Move step ${index + 1} down`} disabled={index === steps.length - 1} onClick={() => move(index, 1)} className="rounded p-0.5 text-zinc-400 hover:bg-white/6 hover:text-white disabled:opacity-30"><ArrowDown size={12} aria-hidden /></button>
              <button type="button" aria-label={`Remove step ${index + 1}`} onClick={() => setSteps(current => current.filter((_, at) => at !== index))} className="rounded p-0.5 text-zinc-400 hover:bg-white/6 hover:text-white"><X size={12} aria-hidden /></button>
            </div>
            {editable && <input aria-label={`Text for step ${index + 1}`} value={step.action === "type" ? step.text : step.value} maxLength={2000} onChange={event => editText(index, event.target.value)} className={stepField} />}
          </li>;
        })}
      </ol>
      <p className="mt-2 text-[11px] leading-4 text-zinc-500">Put a name in braces, like {"{Release name}"}, where a value changes each time. The Agent fills it from your request or asks you before it runs.{values.length > 0 ? ` This playbook asks for ${values.join(", ")}.` : ""}</p>
      {error && <p role="alert" className="mt-2 text-[11px] text-amber-300">{error}</p>}
      <div className="mt-2 flex justify-end gap-2">
        <button type="button" className="btn-secondary text-xs" onClick={onCancel}>Cancel</button>
        <button data-help-id="agent.playbooks.edit-save" type="submit" className="btn-primary text-xs" disabled={saving}>{saving ? "Saving…" : "Save changes"}</button>
      </div>
    </form>
  );
}

/** The recording bar and the save card. Rendered over whichever screen the person is on. */
export function AgentTeachLayer({ recorder, onSaved }: { recorder: Recorder; onSaved: () => void }) {
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const reviewing = !recorder.recording && recorder.steps.length > 0;

  function discard() {
    recorder.reset(); setName(""); setDescription(""); setError(null);
  }

  async function save() {
    if (!name.trim()) { setError("Give the playbook a name."); return; }
    setSaving(true);
    const result = await desktopClient.saveAgentPlaybook({ name: name.trim(), description: description.trim(), steps: recorder.steps });
    setSaving(false);
    if (!result.ok) { setError(plainError(result.error, "The playbook couldn't be saved. Your recording is kept; try again.")); return; }
    discard();
    onSaved();
  }

  if (!recorder.recording && !reviewing) return null;
  const count = recorder.steps.length;
  return createPortal(
    <div className="app-control-layer" {...{ [APP_CONTROL_EXCLUDE_ATTR]: "" }}>
      {recorder.recording ? (
        <div role="status" aria-live="polite" className="app-control-bar">
          <Circle size={10} aria-hidden fill="currentColor" className="app-control-pulse shrink-0 text-red-400" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium text-zinc-100">Teaching V19 · {count} of {APP_CONTROL_MAX_STEPS} steps</p>
            <p className="truncate text-[11px] text-zinc-400">{recorder.full ? "That's the most one playbook can hold. Finish to save it." : count ? describeAppStep(recorder.steps[count - 1]) : "Do the task in the app. Approvals, keys and passwords are never recorded."}</p>
          </div>
          <button type="button" className="btn-secondary text-xs" onClick={discard}>Cancel</button>
          <button type="button" className="app-control-stop" disabled={count === 0} onClick={recorder.stop}>Finish</button>
        </div>
      ) : (
        <div role="dialog" aria-modal="false" aria-labelledby="agent-teach-save-title" className="app-control-card">
          <p className="app-control-eyebrow">Save what you taught</p>
          <h2 id="agent-teach-save-title" className="text-sm font-medium text-zinc-100">{count} step{count === 1 ? "" : "s"} recorded</h2>
          <ol className="mt-2 max-h-40 space-y-1 overflow-y-auto text-xs text-zinc-300">
            {recorder.steps.map((step, index) => <li key={index} className="flex gap-2"><span className="text-zinc-500">{index + 1}.</span><span>{describeAppStep(step)}</span></li>)}
          </ol>
          <label className="mt-3 block text-xs text-zinc-400">Name
            <input autoFocus value={name} maxLength={60} onChange={event => setName(event.target.value)} placeholder="Start a staging deploy" className="mt-1 block h-8 w-full rounded-md border border-white/10 bg-[#0f0e0d] px-2 text-xs text-zinc-100" />
          </label>
          <label className="mt-2 block text-xs text-zinc-400">When to use it (optional)
            <input value={description} maxLength={200} onChange={event => setDescription(event.target.value)} placeholder="Opens Deployments and fills in a staging deploy of main" className="mt-1 block h-8 w-full rounded-md border border-white/10 bg-[#0f0e0d] px-2 text-xs text-zinc-100" />
          </label>
          <p className="mt-2 text-[11px] leading-4 text-zinc-500">Text you typed is saved with the playbook, so leave secrets out. Everyone in this workspace can run it when App control is on. To have it ask for a value each time, edit it after saving.</p>
          {error && <p role="alert" className="mt-2 text-[11px] text-amber-300">{error}</p>}
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={discard}>Discard</button>
            <button type="button" className="btn-primary" disabled={saving} onClick={() => void save()}>{saving ? "Saving…" : "Save playbook"}</button>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
