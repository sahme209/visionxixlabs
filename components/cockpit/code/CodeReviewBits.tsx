"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CheckCheck, CircleDot, CircleCheck, FilePen, Flag, RotateCcw, Tag, Users } from "lucide-react";
import type { CodeIssueFormField } from "@/lib/integrations/forgejo/forgejoCodeClient";
import { fieldKey, initialAnswers, issueFormBody, missingAnswers, type IssueFormAnswer } from "@/lib/integrations/forgejo/issueTemplates";

/**
 * Interactive parts of V19 Code review conversations and issues. They talk
 * to /api/dashboard/forgejo-code/*; the server token never reaches the
 * browser.
 */

type Busy = { kind: "idle" | "busy" } | { kind: "error"; text: string };

async function post(path: string, payload: object): Promise<{ ok: boolean; error?: string; commentId?: number; data?: Record<string, unknown> }> {
  const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }).catch(() => null);
  const body = response ? await response.json().catch(() => null) : null;
  return response?.ok && body?.ok ? { ok: true, data: body.data } : { ok: false, error: typeof body?.error === "string" ? body.error : undefined, ...(typeof body?.commentId === "number" ? { commentId: body.commentId } : {}) };
}

const COMMON_ERROR: Record<string, string> = {
  forgejo_write_denied: "V19's token can't write here. Give it write access to the repository.",
  forgejo_auth_failed: "The server rejected V19's token.",
  audit_unavailable: "V19 couldn't record this right now. Try again shortly.",
};

const THREAD_ERROR: Record<string, string> = {
  ...COMMON_ERROR,
  head_changed: "Someone pushed after this page loaded, so line numbers may have moved. Reload and reply again.",
  pull_request_closed: "This pull request is closed.",
  comment_not_found: "That comment is gone from the server. Reload.",
};

/** Reply, resolve and reopen under one line conversation. */
export function ThreadActions({ repository, number, headSha, path, side, line, reviewId, rootId, resolved, canReply }: {
  repository: string; number: number; headSha: string; path: string; side: "new" | "old"; line: number; reviewId: number; rootId: number; resolved: boolean; canReply: boolean;
}) {
  const router = useRouter();
  const [replying, setReplying] = useState(false);
  const [text, setText] = useState("");
  const [state, setState] = useState<Busy>({ kind: "idle" });
  async function reply() {
    setState({ kind: "busy" });
    const result = await post("/api/dashboard/forgejo-code/line-comment", { repository, number, headSha, path, side, line, body: text });
    if (result.ok) { setText(""); setReplying(false); setState({ kind: "idle" }); router.refresh(); return; }
    setState({ kind: "error", text: THREAD_ERROR[result.error ?? ""] ?? "The reply wasn't posted. Try again." });
  }
  async function toggle() {
    setState({ kind: "busy" });
    const result = await post("/api/dashboard/forgejo-code/thread", { repository, number, reviewId, rootId, resolved: !resolved });
    if (result.ok) { setState({ kind: "idle" }); router.refresh(); return; }
    setState({ kind: "error", text: THREAD_ERROR[result.error ?? ""] ?? "That didn't go through. Try again." });
  }
  return (
    <div className="space-y-2">
      {replying && (
        <div>
          <label htmlFor={`reply-${rootId}`} className="sr-only">Reply to this conversation</label>
          <textarea id={`reply-${rootId}`} autoFocus value={text} onChange={(event) => setText(event.target.value)} rows={3} maxLength={20000} placeholder="Reply. Markdown works." className="w-full resize-y rounded-lg border border-white/10 bg-black/40 p-2 text-[13px] text-zinc-100 placeholder:text-zinc-600" onKeyDown={(event) => { if (event.key === "Escape") setReplying(false); if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && text.trim()) void reply(); }} />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {replying ? (
          <>
            <button type="button" disabled={state.kind === "busy" || !text.trim()} onClick={() => void reply()} className="rounded-lg bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-950 disabled:opacity-50">{state.kind === "busy" ? "Posting…" : "Reply"}</button>
            <button type="button" onClick={() => setReplying(false)} className="rounded-lg border border-white/12 px-3 py-1 text-xs text-zinc-300 hover:bg-white/5">Cancel</button>
          </>
        ) : canReply ? (
          <button type="button" onClick={() => setReplying(true)} className="rounded-lg border border-white/12 px-3 py-1 text-xs text-zinc-300 hover:bg-white/5">Reply</button>
        ) : null}
        <button type="button" disabled={state.kind === "busy"} onClick={() => void toggle()} className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs disabled:opacity-50 ${resolved ? "border-white/12 text-zinc-300 hover:bg-white/5" : "border-emerald-400/30 text-emerald-100 hover:bg-emerald-400/10"}`}>
          {resolved ? <RotateCcw aria-hidden className="h-3.5 w-3.5" /> : <CheckCheck aria-hidden className="h-3.5 w-3.5" />}{resolved ? "Reopen conversation" : "Resolve conversation"}
        </button>
      </div>
      {state.kind === "error" && <p role="alert" className="text-xs text-amber-200">{state.text}</p>}
    </div>
  );
}

const SUGGESTION_ERROR: Record<string, string> = {
  ...COMMON_ERROR,
  head_changed: "Someone pushed after this page loaded. Reload to see the latest commit first.",
  suggestion_outdated: "The branch changed since this was suggested, so the line may not be the same line any more. Ask for it again on the latest commit.",
  fork_branch: "This branch lives in another repository, so V19 can't commit to it.",
  file_not_editable: "V19 can only apply suggestions to text files under 512 KB.",
  nothing_to_change: "The line already says this.",
  forgejo_conflict: "The server refused: the file or branch changed, or the branch is protected. Reload and check.",
  pull_request_closed: "This pull request is closed.",
  suggestions_overlap: "Two of the chosen suggestions change the same line. Pick one of them.",
  comment_not_found: "One of the suggestions is gone from the server. Reload.",
  no_suggestion: "One of the chosen comments no longer contains a suggestion. Reload.",
};

/** Commits one suggested change to the pull request's branch. */
export function ApplySuggestionButton({ repository, number, headSha, reviewId, commentId, rootId, headRef }: { repository: string; number: number; headSha: string; reviewId: number; commentId: number; rootId: number; headRef: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [state, setState] = useState<Busy | { kind: "done"; sha: string | null }>({ kind: "idle" });
  async function apply() {
    setState({ kind: "busy" });
    const result = await post("/api/dashboard/forgejo-code/suggestion", { repository, number, headSha, reviewId, commentId, rootId });
    if (result.ok) { setState({ kind: "done", sha: typeof result.data?.commitSha === "string" ? result.data.commitSha : null }); router.refresh(); return; }
    setConfirming(false);
    setState({ kind: "error", text: SUGGESTION_ERROR[result.error ?? ""] ?? "The suggestion wasn't applied. Try again." });
  }
  if (state.kind === "done") return <p role="status" className="text-xs text-emerald-200">Committed to {headRef}{state.sha ? ` as ${state.sha.slice(0, 7)}` : ""}. Refreshing…</p>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {!confirming ? (
        <button type="button" onClick={() => setConfirming(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1 text-xs font-medium text-emerald-950 hover:bg-emerald-400"><FilePen aria-hidden className="h-3.5 w-3.5" />Apply suggestion</button>
      ) : (
        <>
          <span className="text-xs text-zinc-300">Commit this change to <code className="font-mono">{headRef}</code> with your name?</span>
          <button type="button" disabled={state.kind === "busy"} onClick={() => void apply()} className="rounded-lg bg-emerald-500 px-3 py-1 text-xs font-medium text-emerald-950 disabled:opacity-50">{state.kind === "busy" ? "Committing…" : "Commit change"}</button>
          <button type="button" onClick={() => setConfirming(false)} className="rounded-lg border border-white/12 px-3 py-1 text-xs text-zinc-300 hover:bg-white/5">Cancel</button>
        </>
      )}
      {state.kind === "error" && <p role="alert" className="w-full text-xs text-amber-200">{state.text}</p>}
    </div>
  );
}

export interface LabelOption { name: string; color: string | null; description: string }

function swatch(color: string | null): string | undefined {
  const hex = (color ?? "").replace("#", "");
  return /^[0-9a-f]{6}$/i.test(hex) ? `#${hex}` : undefined;
}

function LabelChecklist({ labels, selected, onToggle, idPrefix }: { labels: LabelOption[]; selected: Set<string>; onToggle: (name: string) => void; idPrefix: string }) {
  if (labels.length === 0) return <p className="text-[12px] text-zinc-500">This repository has no labels yet. Add them on the server.</p>;
  return (
    <ul className="space-y-1">
      {labels.map((label) => (
        <li key={label.name}>
          <label htmlFor={`${idPrefix}-${label.name}`} className="flex cursor-pointer items-start gap-2 rounded-md px-1.5 py-1 text-[12px] hover:bg-white/5">
            <input id={`${idPrefix}-${label.name}`} type="checkbox" checked={selected.has(label.name)} onChange={() => onToggle(label.name)} className="mt-0.5" />
            <span aria-hidden className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: swatch(label.color) ?? "#71717a" }} />
            <span className="min-w-0"><span className="text-zinc-200">{label.name}</span>{label.description && <span className="block text-zinc-500">{label.description}</span>}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}

const ISSUE_ERROR: Record<string, string> = {
  ...COMMON_ERROR,
  issue_not_found: "This issue is gone from the server. Reload.",
  forgejo_conflict: "The server refused. Reload and try again.",
};

/** The "New issue" form. */
export interface IssueTemplateOption { name: string; title: string; labels: string[]; content: string; fields: CodeIssueFormField[] }

/** The fields of an issue form (YAML template): text, long text, dropdowns and checkboxes. */
function IssueFormFields({ fields, answers, onChange }: { fields: CodeIssueFormField[]; answers: Record<string, IssueFormAnswer>; onChange: (key: string, value: IssueFormAnswer) => void }) {
  return (
    <div className="space-y-4">
      {fields.map((field, index) => {
        const key = fieldKey(field, index);
        const id = `issue-field-${index}`;
        const answer = answers[key];
        const label = <label htmlFor={id} className="text-xs font-medium text-zinc-300">{field.label}{field.required && <span className="text-rose-300" aria-label="required"> *</span>}</label>;
        const help = field.description ? <p className="mt-0.5 text-[11px] text-zinc-500">{field.description}</p> : null;
        if (field.type === "markdown") return <div key={key} className="text-[13px] text-zinc-300"><CodeMarkdownLite source={field.value} /></div>;
        if (field.type === "input" || field.type === "textarea") {
          const common = { id, value: typeof answer === "string" ? answer : "", placeholder: field.placeholder, required: field.required, onChange: (event: { target: { value: string } }) => onChange(key, event.target.value), className: "mt-1.5 w-full rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 text-[13px] text-zinc-100 placeholder:text-zinc-600" };
          return <div key={key}>{label}{help}{field.type === "input" ? <input {...common} maxLength={1000} /> : <textarea {...common} rows={5} maxLength={20000} />}</div>;
        }
        const chosen = Array.isArray(answer) ? answer : [];
        if (field.type === "dropdown") {
          return (
            <div key={key}>
              {label}{help}
              <select id={id} multiple={field.multiple} value={field.multiple ? chosen.map(String) : String(chosen[0] ?? "")} onChange={(event) => onChange(key, Array.from(event.target.selectedOptions).map((option) => Number(option.value)).filter((value) => value >= 0))} className="mt-1.5 w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-[13px] text-zinc-100">
                {!field.multiple && <option value="-1">Choose one</option>}
                {field.options.map((option, k) => <option key={k} value={k}>{option.label}</option>)}
              </select>
            </div>
          );
        }
        return (
          <fieldset key={key}>
            <legend className="text-xs font-medium text-zinc-300">{field.label}</legend>
            {help}
            <div className="mt-1.5 space-y-1">
              {field.options.map((option, k) => (
                <label key={k} className="flex items-start gap-2 text-[13px] text-zinc-200">
                  <input type="checkbox" className="mt-1" checked={chosen.includes(k)} onChange={() => onChange(key, chosen.includes(k) ? chosen.filter((value) => value !== k) : [...chosen, k])} />
                  <span>{option.label}{option.required && <span className="text-rose-300" aria-label="required"> *</span>}</span>
                </label>
              ))}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}

/** Markdown in a form's text block, shown as plain paragraphs (headings and emphasis markers removed). */
function CodeMarkdownLite({ source }: { source: string }) {
  return <>{source.split(/\n{2,}/).map((paragraph, index) => <p key={index} className="mb-2 whitespace-pre-wrap">{paragraph.replace(/^#+\s*/gm, "").replace(/\*\*|__/g, "")}</p>)}</>;
}

export function NewIssueForm({ repository, labels, issueHrefPrefix, assignable = [], milestones = [], template = null }: { repository: string; labels: LabelOption[]; issueHrefPrefix: string; assignable?: string[]; milestones?: MilestoneOption[]; template?: IssueTemplateOption | null }) {
  const router = useRouter();
  const form = template && template.fields.length > 0 ? template.fields : null;
  const [title, setTitle] = useState(template?.title ?? "");
  const [body, setBody] = useState(template && !form ? template.content : "");
  const [answers, setAnswers] = useState<Record<string, IssueFormAnswer>>(() => (form ? initialAnswers(form) : {}));
  const missing = form ? missingAnswers(form, answers) : [];
  const [chosen, setChosen] = useState<Set<string>>(new Set((template?.labels ?? []).filter((name) => labels.some((label) => label.name === name))));
  const [people, setPeople] = useState<Set<string>>(new Set());
  const [milestoneId, setMilestoneId] = useState(0);
  const [state, setState] = useState<Busy>({ kind: "idle" });
  async function open() {
    setState({ kind: "busy" });
    const text = form ? issueFormBody(form, answers) : body;
    const result = await post("/api/dashboard/forgejo-code/issues", { action: "open", repository, title: title.trim(), body: text, labels: [...chosen], assignees: [...people], milestoneId });
    if (result.ok && typeof result.data?.number === "number") { router.push(`${issueHrefPrefix}${result.data.number}`); return; }
    setState({ kind: "error", text: ISSUE_ERROR[result.error ?? ""] ?? "The issue wasn't opened. Try again." });
  }
  const toggle = (name: string) => setChosen((current) => { const next = new Set(current); if (next.has(name)) next.delete(name); else next.add(name); return next; });
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_16rem]">
      <div className="space-y-3 rounded-xl border border-white/10 bg-white/[0.02] p-4">
        <div>
          <label htmlFor="issue-title" className="text-xs font-medium text-zinc-300">Title</label>
          <input id="issue-title" autoFocus value={title} onChange={(event) => setTitle(event.target.value)} maxLength={255} placeholder="What's wrong, or what's needed" className="mt-1.5 w-full rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 text-[14px] text-zinc-100 placeholder:text-zinc-600" />
        </div>
        {form ? (
          <IssueFormFields fields={form} answers={answers} onChange={(key, value) => setAnswers((current) => ({ ...current, [key]: value }))} />
        ) : (
          <div>
            <label htmlFor="issue-body" className="text-xs font-medium text-zinc-300">Description</label>
            <textarea id="issue-body" value={body} onChange={(event) => setBody(event.target.value)} rows={template ? 14 : 9} maxLength={60000} placeholder="Steps to reproduce, what you expected, what happened. Markdown works." className="mt-1.5 w-full resize-y rounded-lg border border-white/10 bg-black/30 p-2.5 text-[13px] text-zinc-100 placeholder:text-zinc-600" />
          </div>
        )}
        {missing.length > 0 && <p className="text-[11px] text-zinc-500">Still needed: {missing.join(", ")}.</p>}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" disabled={state.kind === "busy" || !title.trim() || missing.length > 0} onClick={() => void open()} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-[13px] font-medium text-white hover:bg-emerald-400 disabled:opacity-50"><CircleDot aria-hidden className="h-4 w-4" />{state.kind === "busy" ? "Opening…" : "Open issue"}</button>
          <span className="text-[11px] text-zinc-500">Opened by V19 with your name in the description, and recorded in the audit trail.</span>
        </div>
        {state.kind === "error" && <p role="alert" className="text-xs text-amber-200">{state.text}</p>}
      </div>
      <aside className="space-y-4 rounded-xl border border-white/10 bg-white/[0.02] p-3">
        <div>
          <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-zinc-300"><Users aria-hidden className="h-3.5 w-3.5" />Assignees</p>
          <PeopleChecklist people={assignable} selected={people} onToggle={(login) => setPeople((set) => { const next = new Set(set); if (next.has(login)) next.delete(login); else if (next.size < 10) next.add(login); return next; })} idPrefix="new-assignee" />
        </div>
        <div>
          <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-zinc-300"><Tag aria-hidden className="h-3.5 w-3.5" />Labels</p>
          <LabelChecklist labels={labels} selected={chosen} onToggle={toggle} idPrefix="new-label" />
        </div>
        <div>
          <label htmlFor="new-milestone" className="mb-2 flex items-center gap-1.5 text-xs font-medium text-zinc-300"><Flag aria-hidden className="h-3.5 w-3.5" />Milestone</label>
          <MilestoneSelect id="new-milestone" milestones={milestones} value={milestoneId} onChange={setMilestoneId} />
        </div>
      </aside>
    </div>
  );
}

/** Comment on an issue, optionally closing or reopening it in the same step. */
export function IssueCommentForm({ repository, number, state: issueState }: { repository: string; number: number; state: "open" | "closed" }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [state, setState] = useState<Busy>({ kind: "idle" });
  async function send(change?: "open" | "closed") {
    setState({ kind: "busy" });
    const result = await post("/api/dashboard/forgejo-code/issues", { action: "comment", repository, number, body: text, ...(change ? { state: change } : {}) });
    if (result.ok) { setText(""); setState({ kind: "idle" }); router.refresh(); return; }
    setState({ kind: "error", text: ISSUE_ERROR[result.error ?? ""] ?? "That didn't go through. Try again." });
  }
  const has = text.trim().length > 0;
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
      <label htmlFor={`issue-comment-${number}`} className="text-xs font-medium text-zinc-300">Add a comment</label>
      <textarea id={`issue-comment-${number}`} value={text} onChange={(event) => setText(event.target.value)} rows={4} maxLength={20000} placeholder="Leave a comment. Markdown works." className="mt-2 w-full resize-y rounded-lg border border-white/10 bg-black/30 p-2 text-[13px] text-zinc-100 placeholder:text-zinc-600" onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && has) void send(); }} />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-zinc-500">Posted by V19 with your name at the top, and recorded in the audit trail.</p>
        <div className="flex items-center gap-2">
          {issueState === "open" ? (
            <button type="button" disabled={state.kind === "busy"} onClick={() => void send("closed")} className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 px-3 py-1 text-xs text-zinc-200 hover:bg-white/5 disabled:opacity-50"><CircleCheck aria-hidden className="h-3.5 w-3.5 text-violet-300" />{has ? "Close with comment" : "Close issue"}</button>
          ) : (
            <button type="button" disabled={state.kind === "busy"} onClick={() => void send("open")} className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 px-3 py-1 text-xs text-zinc-200 hover:bg-white/5 disabled:opacity-50"><CircleDot aria-hidden className="h-3.5 w-3.5 text-emerald-300" />{has ? "Reopen with comment" : "Reopen issue"}</button>
          )}
          <button type="button" disabled={state.kind === "busy" || !has} onClick={() => void send()} className="rounded-lg bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-950 disabled:opacity-50">{state.kind === "busy" ? "Posting…" : "Comment"}</button>
        </div>
      </div>
      {state.kind === "error" && <p role="alert" className="mt-2 text-xs text-amber-200">{state.text}</p>}
    </div>
  );
}

/** Pick an issue's labels; saves when the person presses Save. */
export function IssueLabelsEditor({ repository, number, labels, current }: { repository: string; number: number; labels: LabelOption[]; current: string[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set(current));
  const [state, setState] = useState<Busy>({ kind: "idle" });
  async function save() {
    setState({ kind: "busy" });
    const result = await post("/api/dashboard/forgejo-code/issues", { action: "labels", repository, number, labels: [...chosen] });
    if (result.ok) { setEditing(false); setState({ kind: "idle" }); router.refresh(); return; }
    setState({ kind: "error", text: ISSUE_ERROR[result.error ?? ""] ?? "The labels weren't saved. Try again." });
  }
  const toggle = (name: string) => setChosen((set) => { const next = new Set(set); if (next.has(name)) next.delete(name); else next.add(name); return next; });
  if (!editing) {
    return (
      <div>
        {current.length === 0 ? <p className="text-[12px] text-zinc-500">None yet.</p> : (
          <div className="flex flex-wrap gap-1.5">{current.map((name) => { const label = labels.find((entry) => entry.name === name); const color = swatch(label?.color ?? null); return <span key={name} className="rounded-full border px-2 py-px text-[11px]" style={color ? { borderColor: `${color}66`, color } : undefined}>{name}</span>; })}</div>
        )}
        <button type="button" onClick={() => { setChosen(new Set(current)); setEditing(true); }} className="mt-2 text-[12px] text-sky-200 hover:underline">Edit labels</button>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <LabelChecklist labels={labels} selected={chosen} onToggle={toggle} idPrefix={`labels-${number}`} />
      <div className="flex items-center gap-2">
        <button type="button" disabled={state.kind === "busy"} onClick={() => void save()} className="rounded-lg bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-950 disabled:opacity-50">{state.kind === "busy" ? "Saving…" : "Save"}</button>
        <button type="button" onClick={() => setEditing(false)} className="rounded-lg border border-white/12 px-3 py-1 text-xs text-zinc-300 hover:bg-white/5">Cancel</button>
      </div>
      {state.kind === "error" && <p role="alert" className="text-xs text-amber-200">{state.text}</p>}
    </div>
  );
}

export interface MilestoneOption { id: number; title: string; state: "open" | "closed"; dueOn: string | null }

function PeopleChecklist({ people, selected, onToggle, idPrefix }: { people: string[]; selected: Set<string>; onToggle: (login: string) => void; idPrefix: string }) {
  if (people.length === 0) return <p className="text-[12px] text-zinc-500">Nobody can be assigned here yet. People need access to the repository on the server.</p>;
  return (
    <ul className="max-h-48 space-y-1 overflow-y-auto">
      {people.map((login) => (
        <li key={login}>
          <label htmlFor={`${idPrefix}-${login}`} className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-[12px] text-zinc-200 hover:bg-white/5">
            <input id={`${idPrefix}-${login}`} type="checkbox" checked={selected.has(login)} onChange={() => onToggle(login)} />
            {login}
          </label>
        </li>
      ))}
    </ul>
  );
}

function MilestoneSelect({ id, milestones, value, onChange }: { id: string; milestones: MilestoneOption[]; value: number; onChange: (id: number) => void }) {
  const open = milestones.filter((row) => row.state === "open");
  const closed = milestones.filter((row) => row.state === "closed");
  if (milestones.length === 0) return <p className="text-[12px] text-zinc-500">No milestones yet. Add them on the server.</p>;
  return (
    <select id={id} value={value} onChange={(event) => onChange(Number(event.target.value))} className="w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-[12px] text-zinc-100">
      <option value={0}>No milestone</option>
      {open.length > 0 && <optgroup label="Open">{open.map((row) => <option key={row.id} value={row.id}>{row.title}{row.dueOn ? ` (due ${row.dueOn.slice(0, 10)})` : ""}</option>)}</optgroup>}
      {closed.length > 0 && <optgroup label="Closed">{closed.map((row) => <option key={row.id} value={row.id}>{row.title}</option>)}</optgroup>}
    </select>
  );
}

/** Pick who works on an issue; saves when the person presses Save. */
export function IssueAssigneesEditor({ repository, number, assignable, current }: { repository: string; number: number; assignable: string[]; current: string[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set(current));
  const [state, setState] = useState<Busy>({ kind: "idle" });
  async function save(logins: string[]) {
    setState({ kind: "busy" });
    const result = await post("/api/dashboard/forgejo-code/issues", { action: "assignees", repository, number, assignees: logins });
    if (result.ok) { setEditing(false); setState({ kind: "idle" }); router.refresh(); return; }
    setState({ kind: "error", text: ISSUE_ERROR[result.error ?? ""] ?? "The assignees weren't saved. Try again." });
  }
  if (!editing) {
    return (
      <div>
        {current.length === 0 ? <p className="text-[12px] text-zinc-500">No one yet.</p> : <ul className="space-y-0.5 text-[12px] text-zinc-200">{current.map((login) => <li key={login}>{login}</li>)}</ul>}
        <button type="button" onClick={() => { setChosen(new Set(current)); setEditing(true); }} className="mt-2 text-[12px] text-sky-200 hover:underline">Edit assignees</button>
        {state.kind === "error" && <p role="alert" className="mt-1 text-xs text-amber-200">{state.text}</p>}
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <PeopleChecklist people={assignable} selected={chosen} onToggle={(login) => setChosen((set) => { const next = new Set(set); if (next.has(login)) next.delete(login); else if (next.size < 10) next.add(login); return next; })} idPrefix={`assignees-${number}`} />
      <div className="flex items-center gap-2">
        <button type="button" disabled={state.kind === "busy"} onClick={() => void save([...chosen])} className="rounded-lg bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-950 disabled:opacity-50">{state.kind === "busy" ? "Saving…" : "Save"}</button>
        <button type="button" onClick={() => setEditing(false)} className="rounded-lg border border-white/12 px-3 py-1 text-xs text-zinc-300 hover:bg-white/5">Cancel</button>
      </div>
      {state.kind === "error" && <p role="alert" className="text-xs text-amber-200">{state.text}</p>}
    </div>
  );
}

/** Move an issue to a milestone; saves as soon as one is picked. */
export function IssueMilestoneEditor({ repository, number, milestones, current }: { repository: string; number: number; milestones: MilestoneOption[]; current: number | null }) {
  const router = useRouter();
  const [value, setValue] = useState(current ?? 0);
  const [state, setState] = useState<Busy>({ kind: "idle" });
  async function save(next: number) {
    const previous = value;
    setValue(next);
    setState({ kind: "busy" });
    const result = await post("/api/dashboard/forgejo-code/issues", { action: "milestone", repository, number, milestoneId: next });
    if (result.ok) { setState({ kind: "idle" }); router.refresh(); return; }
    setValue(previous);
    setState({ kind: "error", text: result.error === "milestone_not_found" ? "That milestone is gone from the server. Reload." : ISSUE_ERROR[result.error ?? ""] ?? "The milestone wasn't saved. Try again." });
  }
  return (
    <div>
      <MilestoneSelect id={`milestone-${number}`} milestones={milestones} value={value} onChange={(next) => void save(next)} />
      {state.kind === "busy" && <p role="status" className="mt-1 text-[11px] text-zinc-500">Saving…</p>}
      {state.kind === "error" && <p role="alert" className="mt-1 text-xs text-amber-200">{state.text}</p>}
    </div>
  );
}

export interface BatchSuggestion { reviewId: number; commentId: number; rootId: number; path: string; line: number; /** First line, for a suggestion on a range. */ startLine?: number; by: string; preview: string }

/**
 * Pick several suggestions and commit them together, like GitHub's
 * "Add suggestion to batch", but all on one panel: one commit, all or nothing.
 */
export function SuggestionBatch({ repository, number, headSha, headRef, suggestions }: { repository: string; number: number; headSha: string; headRef: string; suggestions: BatchSuggestion[] }) {
  const router = useRouter();
  const [chosen, setChosen] = useState<Set<number>>(new Set(suggestions.map((row) => row.commentId)));
  const [state, setState] = useState<Busy | { kind: "done"; sha: string | null; applied: number }>({ kind: "idle" });
  async function commit() {
    setState({ kind: "busy" });
    const items = suggestions.filter((row) => chosen.has(row.commentId)).map(({ reviewId, commentId, rootId }) => ({ reviewId, commentId, rootId }));
    const result = await post("/api/dashboard/forgejo-code/suggestion", { repository, number, headSha, items });
    if (result.ok) { setState({ kind: "done", sha: typeof result.data?.commitSha === "string" ? result.data.commitSha : null, applied: typeof result.data?.applied === "number" ? result.data.applied : items.length }); router.refresh(); return; }
    const which = suggestions.find((row) => row.commentId === result.commentId);
    setState({ kind: "error", text: `${SUGGESTION_ERROR[result.error ?? ""] ?? "The suggestions weren't applied. Try again."}${which ? ` (${which.path}:${which.line})` : ""}` });
  }
  if (suggestions.length < 2) return null;
  if (state.kind === "done") return <p role="status" className="rounded-xl border border-emerald-400/30 bg-emerald-400/[0.06] px-4 py-3 text-[13px] text-emerald-200">Committed {state.applied} suggestions to {headRef}{state.sha ? ` as ${state.sha.slice(0, 7)}` : ""}. Refreshing…</p>;
  const count = chosen.size;
  return (
    <section aria-label="Apply suggestions together" className="rounded-xl border border-emerald-400/25 bg-emerald-400/[0.04] p-3">
      <p className="text-[13px] font-medium text-zinc-100">{suggestions.length} suggestions can be applied</p>
      <p className="mt-0.5 text-[12px] text-zinc-400">Pick the ones to commit together. They go in as one commit on <code className="font-mono">{headRef}</code>, all or nothing, and their conversations are resolved.</p>
      <ul className="mt-2 space-y-1">
        {suggestions.map((row) => (
          <li key={row.commentId}>
            <label htmlFor={`batch-${row.commentId}`} className="flex cursor-pointer items-start gap-2 rounded-md px-1.5 py-1 text-[12px] hover:bg-white/5">
              <input id={`batch-${row.commentId}`} type="checkbox" className="mt-0.5" checked={chosen.has(row.commentId)} onChange={() => setChosen((set) => { const next = new Set(set); if (next.has(row.commentId)) next.delete(row.commentId); else next.add(row.commentId); return next; })} />
              <span className="min-w-0"><span className="font-mono text-zinc-200">{row.path}:{row.startLine ? `${row.startLine}–${row.line}` : row.line}</span> <span className="text-zinc-500">from {row.by}</span><span className="block truncate font-mono text-[11px] text-emerald-200/80">{row.preview}</span></span>
            </label>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" disabled={state.kind === "busy" || count < 2} onClick={() => void commit()} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1 text-xs font-medium text-emerald-950 hover:bg-emerald-400 disabled:opacity-50"><FilePen aria-hidden className="h-3.5 w-3.5" />{state.kind === "busy" ? "Committing…" : `Commit ${count} suggestions`}</button>
        {count === 1 && <span className="text-[11px] text-zinc-500">For one suggestion, use Apply suggestion on its conversation.</span>}
      </div>
      {state.kind === "error" && <p role="alert" className="mt-2 text-xs text-amber-200">{state.text}</p>}
    </section>
  );
}
