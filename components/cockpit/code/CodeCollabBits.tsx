"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { BookmarkPlus, MessageSquareQuote, SmilePlus, Trash2, UserPlus, Users, X } from "lucide-react";
import { MAX_SAVED_REPLY_TITLE, REACTIONS, type ReactionCount, type ReviewerLine } from "@/lib/integrations/forgejo/reviewRequests";

/**
 * Review collaboration on V19 Code pages: asking people for a review,
 * reactions and saved replies. They talk to /api/dashboard/forgejo-code/*.
 */

async function send(url: string, method: "POST" | "DELETE", payload: object): Promise<{ ok: boolean; error?: string; data?: Record<string, unknown> }> {
  const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }).catch(() => null);
  const body = response ? await response.json().catch(() => null) : null;
  return response?.ok && body?.ok ? { ok: true, data: body.data } : { ok: false, error: typeof body?.error === "string" ? body.error : "network" };
}

const REVIEW_ERROR: Record<string, string> = {
  nobody_to_ask: "Every code owner has already been asked or has reviewed.",
  reviewer_unknown: "That person can't review here. Only people with access to the repository can be asked.",
  too_many_reviewers: "Ask at most 15 people at once.",
  pull_request_closed: "This pull request is closed.",
  forgejo_write_denied: "V19's token can't ask for reviews here. Give it write access.",
};

const STATE_TEXT: Record<ReviewerLine["state"], string> = {
  approved: "Approved",
  changes_requested: "Asked for changes",
  commented: "Commented",
  waiting: "Waiting",
};
const STATE_TONE: Record<ReviewerLine["state"], string> = {
  approved: "text-emerald-300",
  changes_requested: "text-rose-300",
  commented: "text-zinc-400",
  waiting: "text-amber-200",
};

/** The Reviewers card body: who answered, who is waiting, and asking more people. */
export function ReviewersPanel({ repository, number, lines, ownersMissing, assignees, open }: {
  repository: string;
  number: number;
  lines: ReviewerLine[];
  ownersMissing: string[];
  assignees: string[];
  open: boolean;
}) {
  const router = useRouter();
  const [pick, setPick] = useState("");
  const [state, setState] = useState<{ kind: "idle" | "busy" } | { kind: "error"; text: string }>({ kind: "idle" });
  const asked = new Set(lines.map((line) => line.login));
  const choices = assignees.filter((login) => !asked.has(login.toLowerCase()));
  async function act(action: "request" | "remove" | "owners", logins: string[] = []) {
    setState({ kind: "busy" });
    const result = await send("/api/dashboard/forgejo-code/review-request", "POST", { repository, number, action, logins });
    if (result.ok) { setPick(""); setState({ kind: "idle" }); router.refresh(); return; }
    setState({ kind: "error", text: REVIEW_ERROR[result.error ?? ""] ?? "That didn't go through. Try again." });
  }
  return (
    <div className="space-y-3">
      {lines.length > 0 && (
        <ul className="space-y-1.5">
          {lines.map((line) => (
            <li key={line.login} className="flex items-center gap-2 text-[13px]">
              <span className="min-w-0 flex-1 truncate font-medium text-zinc-200">{line.login}{line.owner && <span className="ml-1.5 text-[12px] font-normal text-zinc-500">code owner</span>}</span>
              <span className={`text-[12px] ${STATE_TONE[line.state]}`}>{STATE_TEXT[line.state]}{line.stale ? " (older commit)" : ""}</span>
              {open && line.state === "waiting" && (
                <button type="button" disabled={state.kind === "busy"} onClick={() => void act("remove", [line.login])} aria-label={`Stop asking ${line.login}`} title="Stop asking" className="rounded p-0.5 text-zinc-500 hover:bg-white/5 hover:text-white disabled:opacity-50"><X aria-hidden className="h-3.5 w-3.5" /></button>
              )}
            </li>
          ))}
        </ul>
      )}
      {open && ownersMissing.length > 0 && (
        <button type="button" disabled={state.kind === "busy"} onClick={() => void act("owners")} className="cockpit-btn cockpit-btn-sm w-full justify-center gap-1.5 disabled:opacity-50"><Users aria-hidden className="h-3.5 w-3.5" />Ask the code owners ({ownersMissing.length})</button>
      )}
      {open && choices.length > 0 && (
        <div className="flex items-center gap-2">
          <label htmlFor={`reviewer-${number}`} className="sr-only">Ask someone to review</label>
          <select id={`reviewer-${number}`} value={pick} onChange={(event) => setPick(event.target.value)} className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-[13px] text-zinc-100">
            <option value="">Ask someone to review…</option>
            {choices.map((login) => <option key={login} value={login}>{login}</option>)}
          </select>
          <button type="button" disabled={!pick || state.kind === "busy"} onClick={() => void act("request", [pick])} className="cockpit-btn cockpit-btn-sm gap-1 disabled:opacity-50"><UserPlus aria-hidden className="h-3.5 w-3.5" />Ask</button>
        </div>
      )}
      {state.kind === "error" && <p role="alert" className="text-[12px] text-amber-200">{state.text}</p>}
    </div>
  );
}

/** Reactions under a description or comment. Null reactions: they couldn't be read, so none are shown as given. */
export function ReactionBar({ repository, subject, initial }: { repository: string; subject: string; initial: ReactionCount[] | null }) {
  const [reactions, setReactions] = useState<ReactionCount[] | null>(initial);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);
  async function toggle(key: string, on: boolean) {
    setOpen(false);
    const result = await send("/api/dashboard/forgejo-code/reaction", "POST", { repository, subject, emoji: key, on });
    if (result.ok && Array.isArray(result.data?.reactions)) { setReactions(result.data.reactions as ReactionCount[]); setError(false); return; }
    setError(true);
  }
  if (reactions === null) return <p className="text-[12px] text-zinc-500">Reactions couldn&apos;t be loaded right now.</p>;
  return (
    <div className="relative flex flex-wrap items-center gap-1.5">
      {reactions.map((reaction) => (
        <button key={reaction.key} type="button" onClick={() => void toggle(reaction.key, !reaction.mine)} aria-pressed={reaction.mine} title={`${reaction.label}: ${reaction.names.join(", ")}${reaction.count > reaction.names.length ? ` and ${reaction.count - reaction.names.length} more` : ""}`} className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[12px] ${reaction.mine ? "border-sky-400/40 bg-sky-400/10 text-sky-100" : "border-white/10 text-zinc-300 hover:bg-white/5"}`}>
          <span aria-hidden>{reaction.emoji}</span><span className="sr-only">{reaction.label}</span>{reaction.count}
        </button>
      ))}
      <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-label="Add a reaction" className="inline-flex items-center rounded-full border border-white/10 px-1.5 py-0.5 text-zinc-400 hover:bg-white/5 hover:text-white"><SmilePlus aria-hidden className="h-3.5 w-3.5" /></button>
      {open && (
        <div role="menu" className="absolute left-0 top-full z-10 mt-1 flex gap-0.5 rounded-lg border border-white/10 bg-zinc-900 p-1 shadow-lg">
          {REACTIONS.map((reaction) => {
            const mine = reactions.some((given) => given.key === reaction.key && given.mine);
            return <button key={reaction.key} type="button" role="menuitem" onClick={() => void toggle(reaction.key, !mine)} aria-label={reaction.label} title={reaction.label} className={`rounded px-1.5 py-1 text-[15px] hover:bg-white/10 ${mine ? "bg-sky-400/15" : ""}`}>{reaction.emoji}</button>;
          })}
        </div>
      )}
      {error && <span role="alert" className="text-[12px] text-amber-200">That reaction didn&apos;t save.</span>}
    </div>
  );
}

interface SavedReply { id: string; title: string; body: string }

/**
 * Saved replies for a comment box: insert one, save the current text as a
 * new one, or delete one. Each person sees only their own.
 */
export function SavedReplies({ text, onInsert }: { text: string; onInsert: (body: string) => void }) {
  const [open, setOpen] = useState(false);
  const [replies, setReplies] = useState<SavedReply[] | null | "loading">("loading");
  const [title, setTitle] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const loaded = useRef(false);
  useEffect(() => {
    if (!open || loaded.current) return;
    loaded.current = true;
    void fetch("/api/dashboard/forgejo-code/saved-replies").then((response) => response.json()).then((body) => setReplies(body?.ok ? body.data.replies as SavedReply[] : null)).catch(() => setReplies(null));
  }, [open]);
  async function save() {
    const result = await send("/api/dashboard/forgejo-code/saved-replies", "POST", { title, body: text });
    if (result.ok && result.data?.reply) { setReplies((list) => [result.data!.reply as SavedReply, ...(Array.isArray(list) ? list : [])]); setTitle(""); setNote("Saved."); return; }
    setNote(result.error === "too_many_replies" ? "You have 100 saved replies. Delete one first." : result.error === "title_required" ? "Give it a short name first." : "It wasn't saved. Try again.");
  }
  async function remove(id: string) {
    const result = await send("/api/dashboard/forgejo-code/saved-replies", "DELETE", { id });
    if (result.ok) setReplies((list) => (Array.isArray(list) ? list.filter((reply) => reply.id !== id) : list));
    else setNote("It wasn't deleted. Try again.");
  }
  return (
    <div className="relative">
      <button type="button" onClick={() => { setOpen((value) => !value); setNote(null); }} aria-expanded={open} className="cockpit-btn cockpit-btn-sm gap-1.5"><MessageSquareQuote aria-hidden className="h-3.5 w-3.5" />Saved replies</button>
      {open && (
        <div className="absolute bottom-full left-0 z-10 mb-1 w-80 rounded-lg border border-white/10 bg-zinc-900 p-2 shadow-lg">
          {replies === "loading" && <p className="px-1 py-2 text-[12px] text-zinc-500">Loading…</p>}
          {replies === null && <p className="px-1 py-2 text-[12px] text-amber-200">Saved replies couldn&apos;t be loaded right now.</p>}
          {Array.isArray(replies) && replies.length === 0 && <p className="px-1 py-2 text-[12px] text-zinc-500">No saved replies yet. Write one below, name it and save it.</p>}
          {Array.isArray(replies) && replies.length > 0 && (
            <ul className="max-h-56 overflow-y-auto">
              {replies.map((reply) => (
                <li key={reply.id} className="group flex items-center gap-1 rounded hover:bg-white/5">
                  <button type="button" onClick={() => { onInsert(reply.body); setOpen(false); }} className="min-w-0 flex-1 px-1.5 py-1 text-left">
                    <span className="block truncate text-[13px] text-zinc-100">{reply.title}</span>
                    <span className="block truncate text-[12px] text-zinc-500">{reply.body}</span>
                  </button>
                  <button type="button" onClick={() => void remove(reply.id)} aria-label={`Delete saved reply ${reply.title}`} className="rounded p-1 text-zinc-500 hover:text-rose-300"><Trash2 aria-hidden className="h-3.5 w-3.5" /></button>
                </li>
              ))}
            </ul>
          )}
          {text.trim() && (
            <div className="mt-2 flex items-center gap-1.5 border-t border-white/10 pt-2">
              <label htmlFor="saved-reply-title" className="sr-only">Name for this reply</label>
              <input id="saved-reply-title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={MAX_SAVED_REPLY_TITLE} placeholder="Name this reply" className="min-w-0 flex-1 rounded border border-white/10 bg-black/30 px-2 py-1 text-[13px] text-zinc-100 placeholder:text-zinc-600" />
              <button type="button" disabled={!title.trim()} onClick={() => void save()} className="cockpit-btn cockpit-btn-sm gap-1 disabled:opacity-50"><BookmarkPlus aria-hidden className="h-3.5 w-3.5" />Save</button>
            </div>
          )}
          {note && <p role="status" className="mt-1.5 px-1 text-[12px] text-zinc-400">{note}</p>}
        </div>
      )}
    </div>
  );
}
