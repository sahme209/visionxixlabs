"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { GitBranch, RotateCcw, Sparkles, Tag, Trash2 } from "lucide-react";
import { refNameProblem } from "@/lib/integrations/forgejo/repoActivity";

/** Delete-branch button with an inline Restore, like GitHub's branches page. */

const ERROR: Record<string, string> = {
  default_branch: "The default branch can't be deleted.",
  branch_protected: "This branch is protected on the server.",
  branch_has_open_pull: "Close or merge its open pull request first.",
  head_changed: "Someone pushed to this branch since you loaded the page. Reload and check it again.",
  branch_exists: "A branch with this name exists again, so it wasn't restored.",
  branch_not_found: "The branch or its commit is gone.",
  forbidden_role: "Your role can't delete branches. Ask an owner or admin.",
  forgejo_write_denied: "V19's token can't delete branches here. Give it write access.",
};

export function BranchDeleteButton({ repository, branch, sha, blockedReason }: { repository: string; branch: string; sha: string; blockedReason: string | null }) {
  const router = useRouter();
  const [state, setState] = useState<{ kind: "idle" | "busy" | "deleted" } | { kind: "error"; text: string }>({ kind: "idle" });
  async function send(action: "delete" | "restore") {
    setState({ kind: "busy" });
    const response = await fetch("/api/dashboard/forgejo-code/branch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repository, action, branch, sha }) }).catch(() => null);
    const body = response ? await response.json().catch(() => null) : null;
    if (response?.ok && body?.ok) {
      setState(action === "delete" ? { kind: "deleted" } : { kind: "idle" });
      router.refresh();
      return;
    }
    setState({ kind: "error", text: ERROR[body?.error] ?? `The branch wasn't ${action === "delete" ? "deleted" : "restored"}. Try again.` });
  }
  if (state.kind === "deleted") {
    return (
      <span className="inline-flex items-center gap-2 text-[12px] text-zinc-400">
        Deleted
        <button type="button" onClick={() => void send("restore")} className="inline-flex items-center gap-1 rounded-md border border-white/12 px-2 py-0.5 text-zinc-200 hover:bg-white/5"><RotateCcw aria-hidden className="h-3 w-3" />Restore</button>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-2">
      {state.kind === "error" && <span role="alert" className="text-[11px] text-amber-200">{state.text}</span>}
      <button
        type="button"
        disabled={blockedReason !== null || state.kind === "busy"}
        title={blockedReason ?? `Delete ${branch}. You can restore it right after.`}
        aria-label={`Delete branch ${branch}`}
        onClick={() => void send("delete")}
        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 hover:bg-rose-400/10 hover:text-rose-200 disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-zinc-400"
      >
        <Trash2 aria-hidden className="h-3.5 w-3.5" />
      </button>
    </span>
  );
}

const CREATE_ERROR: Record<string, string> = {
  invalid_name: "Git doesn't allow that name.",
  branch_exists: "A branch with that name already exists.",
  tag_exists: "A tag with that name already exists.",
  release_exists: "That tag already has a release.",
  ref_not_found: "V19 couldn't find that branch, tag or commit.",
  release_not_found: "That release is gone. Reload the page.",
  forbidden_role: "Your role can't change this repository. Ask an owner or admin.",
  forgejo_write_denied: "V19's token can't write to this repository. Give it write access.",
  forgejo_conflict: "The server refused it (a protected name or a rule on the server).",
};

async function post(path: string, body: Record<string, unknown>): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; text: string }> {
  const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const data = response ? await response.json().catch(() => null) as Record<string, unknown> | null : null;
  if (response?.ok && data?.ok) return { ok: true, data };
  return { ok: false, text: CREATE_ERROR[String(data?.error)] ?? "That didn't go through. Try again shortly." };
}

const FIELD = "w-full rounded-lg border border-white/12 bg-black/30 px-2.5 py-1.5 text-[13px] text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-white/30";

function RefSelect({ label, value, onChange, branches, tags }: { label: string; value: string; onChange: (value: string) => void; branches: string[]; tags: string[] }) {
  return (
    <label className="block text-[12px] text-zinc-400">
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value)} className={`${FIELD} mt-1`}>
        <optgroup label="Branches">{branches.map((name) => <option key={`b:${name}`} value={name} className="bg-zinc-900">{name}</option>)}</optgroup>
        {tags.length > 0 && <optgroup label="Tags">{tags.map((name) => <option key={`t:${name}`} value={name} className="bg-zinc-900">{name}</option>)}</optgroup>}
      </select>
    </label>
  );
}

/** "New branch" on the branches page: a name git accepts, from any branch or tag. */
export function NewBranchForm({ repository, branches, tags, defaultFrom }: { repository: string; branches: string[]; tags: string[]; defaultFrom: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [from, setFrom] = useState(defaultFrom);
  const [state, setState] = useState<{ kind: "idle" | "busy" } | { kind: "error"; text: string }>({ kind: "idle" });
  const problem = name ? refNameProblem(name.trim()) : null;
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/90 px-3 py-1.5 text-[13px] font-medium text-black hover:bg-emerald-400"><GitBranch aria-hidden className="h-4 w-4" />New branch</button>;
  return (
    <form
      className="w-full space-y-3 rounded-xl border border-white/10 bg-white/[0.02] p-4 sm:w-96"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!name.trim() || problem) return;
        setState({ kind: "busy" });
        const result = await post("/api/dashboard/forgejo-code/branch", { repository, action: "create", branch: name.trim(), from });
        if (!result.ok) { setState({ kind: "error", text: result.text }); return; }
        setOpen(false); setName(""); setState({ kind: "idle" });
        router.refresh();
      }}
    >
      <h2 className="text-[13px] font-medium text-zinc-100">Create a branch</h2>
      <label className="block text-[12px] text-zinc-400">Name<input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="feature/new-thing" className={`${FIELD} mt-1 font-mono`} aria-invalid={problem ? true : undefined} /></label>
      {problem && <p className="text-[11px] text-amber-200">{problem}</p>}
      <RefSelect label="From" value={from} onChange={setFrom} branches={branches} tags={tags} />
      {state.kind === "error" && <p role="alert" className="text-[12px] text-amber-200">{state.text}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setOpen(false)} className="rounded-lg px-3 py-1.5 text-[13px] text-zinc-400 hover:text-white">Cancel</button>
        <button type="submit" disabled={!name.trim() || problem !== null || state.kind === "busy"} className="rounded-lg bg-emerald-500/90 px-3 py-1.5 text-[13px] font-medium text-black disabled:opacity-40">{state.kind === "busy" ? "Creating…" : "Create branch"}</button>
      </div>
    </form>
  );
}

/** "New tag" on the tags tab: lightweight, or annotated when a message is given. */
export function NewTagForm({ repository, branches, tags, defaultTarget }: { repository: string; branches: string[]; tags: string[]; defaultTarget: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [target, setTarget] = useState(defaultTarget);
  const [message, setMessage] = useState("");
  const [state, setState] = useState<{ kind: "idle" | "busy" } | { kind: "error"; text: string }>({ kind: "idle" });
  const problem = name ? refNameProblem(name.trim()) ?? (tags.includes(name.trim()) ? "A tag with that name already exists." : null) : null;
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 px-3 py-1.5 text-[13px] text-zinc-200 hover:bg-white/5"><Tag aria-hidden className="h-4 w-4" />New tag</button>;
  return (
    <form
      className="w-full space-y-3 rounded-xl border border-white/10 bg-white/[0.02] p-4 sm:w-96"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!name.trim() || problem) return;
        setState({ kind: "busy" });
        const result = await post("/api/dashboard/forgejo-code/tag", { repository, tag: name.trim(), target, message });
        if (!result.ok) { setState({ kind: "error", text: result.text }); return; }
        setOpen(false); setName(""); setMessage(""); setState({ kind: "idle" });
        router.refresh();
      }}
    >
      <h2 className="text-[13px] font-medium text-zinc-100">Create a tag</h2>
      <label className="block text-[12px] text-zinc-400">Tag<input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="v1.2.0" className={`${FIELD} mt-1 font-mono`} aria-invalid={problem ? true : undefined} /></label>
      {problem && <p className="text-[11px] text-amber-200">{problem}</p>}
      <RefSelect label="At" value={target} onChange={setTarget} branches={branches} tags={[]} />
      <label className="block text-[12px] text-zinc-400">Message (optional; makes an annotated tag)<textarea value={message} onChange={(event) => setMessage(event.target.value)} rows={3} className={`${FIELD} mt-1`} /></label>
      {state.kind === "error" && <p role="alert" className="text-[12px] text-amber-200">{state.text}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setOpen(false)} className="rounded-lg px-3 py-1.5 text-[13px] text-zinc-400 hover:text-white">Cancel</button>
        <button type="submit" disabled={!name.trim() || problem !== null || state.kind === "busy"} className="rounded-lg bg-white/90 px-3 py-1.5 text-[13px] font-medium text-black disabled:opacity-40">{state.kind === "busy" ? "Creating…" : "Create tag"}</button>
      </div>
    </form>
  );
}

/** The new-release form: pick or type a tag, write or generate notes, then publish or save a draft. */
export function ReleaseForm({ repository, branches, tags, defaultBranch, releasesHref }: { repository: string; branches: string[]; tags: string[]; defaultBranch: string; releasesHref: string }) {
  const router = useRouter();
  const [tag, setTag] = useState("");
  const [target, setTarget] = useState(defaultBranch);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [prerelease, setPrerelease] = useState(false);
  const [state, setState] = useState<{ kind: "idle" | "busy" | "notes" } | { kind: "error"; text: string } | { kind: "noted"; previous: string | null }>({ kind: "idle" });
  const cleanTag = tag.trim();
  const existing = tags.includes(cleanTag);
  const problem = cleanTag ? refNameProblem(cleanTag) : null;
  async function generate() {
    if (!cleanTag || problem) return;
    setState({ kind: "notes" });
    const result = await post("/api/dashboard/forgejo-code/release", { repository, action: "notes", tag: cleanTag, target, prerelease });
    if (!result.ok) { setState({ kind: "error", text: result.text }); return; }
    setBody((current) => (current.trim() ? `${current.trimEnd()}\n\n` : "") + String(result.data.notes ?? ""));
    setState({ kind: "noted", previous: typeof result.data.previousTag === "string" ? result.data.previousTag : null });
  }
  async function save(draft: boolean) {
    if (!cleanTag || problem) return;
    setState({ kind: "busy" });
    const result = await post("/api/dashboard/forgejo-code/release", { repository, action: "create", tag: cleanTag, target, name: title, body, draft, prerelease });
    if (!result.ok) { setState({ kind: "error", text: result.text }); return; }
    router.push(releasesHref);
    router.refresh();
  }
  const busy = state.kind === "busy" || state.kind === "notes";
  return (
    <form className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_16rem]" onSubmit={(event) => { event.preventDefault(); void save(false); }}>
      <div className="min-w-0 space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-[12px] text-zinc-400">Tag
            <input list="v19-release-tags" value={tag} onChange={(event) => setTag(event.target.value)} placeholder="v1.2.0" className={`${FIELD} mt-1 font-mono`} aria-invalid={problem ? true : undefined} />
            <datalist id="v19-release-tags">{tags.map((name) => <option key={name} value={name} />)}</datalist>
          </label>
          {existing ? <p className="self-end pb-2 text-[12px] text-zinc-400">Existing tag: the release uses it as it is.</p> : <RefSelect label={cleanTag ? "New tag at the tip of" : "Target branch"} value={target} onChange={setTarget} branches={branches} tags={[]} />}
        </div>
        {problem && <p className="text-[11px] text-amber-200">{problem}</p>}
        <label className="block text-[12px] text-zinc-400">Title<input value={title} onChange={(event) => setTitle(event.target.value)} placeholder={cleanTag || "Release title"} className={`${FIELD} mt-1`} /></label>
        <div>
          <div className="flex items-center justify-between text-[12px] text-zinc-400">
            <label htmlFor="v19-release-notes">Notes (Markdown)</label>
            <button type="button" onClick={() => void generate()} disabled={!cleanTag || problem !== null || busy} className="inline-flex items-center gap-1 rounded-md border border-white/12 px-2 py-0.5 text-zinc-200 hover:bg-white/5 disabled:opacity-40"><Sparkles aria-hidden className="h-3.5 w-3.5" />{state.kind === "notes" ? "Writing…" : "Generate release notes"}</button>
          </div>
          <textarea id="v19-release-notes" value={body} onChange={(event) => setBody(event.target.value)} rows={14} className={`${FIELD} mt-1 font-mono text-[12px]`} />
          {state.kind === "noted" && <p className="mt-1 text-[11px] text-zinc-500">{state.previous ? `Pull requests merged into ${target} since ${state.previous}.` : "No earlier release, so this lists everything merged."} Edit before publishing.</p>}
        </div>
        {state.kind === "error" && <p role="alert" className="text-[12px] text-amber-200">{state.text}</p>}
      </div>
      <aside className="space-y-3">
        <label className="flex items-start gap-2 text-[13px] text-zinc-200"><input type="checkbox" checked={prerelease} onChange={(event) => setPrerelease(event.target.checked)} className="mt-0.5 accent-amber-400" /><span>Pre-release<span className="block text-[11px] text-zinc-500">Not ready for production; never marked Latest.</span></span></label>
        <button type="submit" disabled={!cleanTag || problem !== null || busy} className="w-full rounded-lg bg-emerald-500/90 px-3 py-2 text-[13px] font-medium text-black disabled:opacity-40">{state.kind === "busy" ? "Saving…" : "Publish release"}</button>
        <button type="button" onClick={() => void save(true)} disabled={!cleanTag || problem !== null || busy} className="w-full rounded-lg border border-white/12 px-3 py-2 text-[13px] text-zinc-200 hover:bg-white/5 disabled:opacity-40">Save draft</button>
        <p className="text-[11px] text-zinc-500">{existing ? "" : "A new tag is created at the commit the target points to when you publish. "}Both are recorded in the audit trail.</p>
      </aside>
    </form>
  );
}

/** Publish a draft, or delete a release (its tag stays). */
export function ReleaseActions({ repository, id, tag, draft }: { repository: string; id: number; tag: string; draft: boolean }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [state, setState] = useState<{ kind: "idle" | "busy" } | { kind: "error"; text: string }>({ kind: "idle" });
  async function send(action: "publish" | "delete") {
    setState({ kind: "busy" });
    const result = await post("/api/dashboard/forgejo-code/release", { repository, action, id });
    if (!result.ok) { setState({ kind: "error", text: result.text }); return; }
    setState({ kind: "idle" }); setConfirming(false);
    router.refresh();
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-[12px]">
      {state.kind === "error" && <span role="alert" className="text-amber-200">{state.text}</span>}
      {draft && <button type="button" disabled={state.kind === "busy"} onClick={() => void send("publish")} className="rounded-md bg-emerald-500/90 px-2 py-0.5 font-medium text-black disabled:opacity-40">Publish</button>}
      {confirming ? (
        <>
          <span className="text-zinc-400">Delete release {tag}? The tag stays.</span>
          <button type="button" disabled={state.kind === "busy"} onClick={() => void send("delete")} className="rounded-md bg-rose-500/80 px-2 py-0.5 font-medium text-white disabled:opacity-40">Delete</button>
          <button type="button" onClick={() => setConfirming(false)} className="text-zinc-400 hover:text-white">Cancel</button>
        </>
      ) : (
        <button type="button" aria-label={`Delete release ${tag}`} onClick={() => setConfirming(true)} className="inline-flex h-6 w-6 items-center justify-center rounded-md text-zinc-400 hover:bg-rose-400/10 hover:text-rose-200"><Trash2 aria-hidden className="h-3.5 w-3.5" /></button>
      )}
    </span>
  );
}
