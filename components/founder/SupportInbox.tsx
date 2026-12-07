"use client";
import Link from "next/link";
import { useState } from "react";
import { CHECK_TEXT, REVIEWED_NOTE } from "@/lib/founder/handOffReply";
import type { InboxItem } from "@/lib/founder/supportInbox";
import { BTN_PRIMARY, BTN_SECONDARY } from "./buttons";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

type Draft =
  | { state: "idle" } | { state: "drafting" } | { state: "unavailable"; text: string }
  | { state: "ready"; original: string; text: string; error?: string } | { state: "sending"; original: string; text: string };

const DRAFT_ERRORS: Record<string, string> = {
  v19_ai_unavailable: "V19 AI isn't reachable right now, so there is no draft. Reply from your own email instead.",
  draft_refused: "V19 AI's draft broke V19 Support's rules, so it isn't shown. Try again or reply from your own email.",
  not_waiting: "This conversation is no longer waiting on you. Reload to see the latest.",
  rate_limited: "Wait a moment before asking again.",
};
const SEND_ERRORS: Record<string, string> = {
  not_sent: "The email could not be sent. Nothing was sent and nothing changed; try again.",
  not_waiting: "This conversation is no longer waiting on you. Nothing was sent; reload to see the latest.",
  rate_limited: "Wait a moment before sending again. Nothing was sent.",
};

/** One waiting conversation: V19 AI drafts the reply, you read it and send it from V19 Support. */
function InboxCard({ item: i, first, version, busy, showOpen, onMark, onSent }: { item: InboxItem; first: boolean; version: number | null; busy: boolean; showOpen: boolean; onMark: () => void; onSent: (marked: boolean, version: number | null) => void }) {
  const [draft, setDraft] = useState<Draft>({ state: "idle" });

  async function ask() {
    setDraft({ state: "drafting" });
    try {
      const res = await fetch("/api/founder/support-reply", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "draft", leadId: i.id }) });
      const body = await res.json().catch(() => null) as { ok?: boolean; error?: string; data?: { body: string } } | null;
      if (body?.ok && body.data) setDraft({ state: "ready", original: body.data.body, text: body.data.body });
      else setDraft({ state: "unavailable", text: DRAFT_ERRORS[body?.error ?? ""] ?? "V19 AI could not draft a reply right now. Reply from your own email instead." });
    } catch { setDraft({ state: "unavailable", text: "V19 AI could not be reached. Reply from your own email instead." }); }
  }

  async function send() {
    if (draft.state !== "ready" || version === null) return;
    const { original, text } = draft;
    setDraft({ state: "sending", original, text });
    try {
      const res = await fetch("/api/founder/support-reply", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "send", leadId: i.id, body: text, edited: text !== original, expectedVersion: version }) });
      const body = await res.json().catch(() => null) as { ok?: boolean; error?: string; reason?: keyof typeof CHECK_TEXT; data?: { marked: boolean; version: number | null } } | null;
      if (body?.ok && body.data) { onSent(body.data.marked, body.data.version); return; }
      const error = body?.error === "reply_refused" && body.reason ? `${CHECK_TEXT[body.reason]} Nothing was sent; edit it and try again.` : SEND_ERRORS[body?.error ?? ""] ?? "The reply could not be sent. Nothing was sent; try again.";
      setDraft({ state: "ready", original, text, error });
    } catch { setDraft({ state: "ready", original, text, error: "The reply could not be sent. Nothing was sent; try again." }); }
  }

  const showDraft = draft.state === "ready" || draft.state === "sending";
  const mailPrimary = first && draft.state === "unavailable";
  return (
    <li className="rounded-xl border border-white/10 bg-black/20 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <span aria-hidden className={`h-2 w-2 rounded-full ${i.urgent ? "bg-rose-400" : "bg-zinc-200"}`} />
            <span className="font-medium text-zinc-50">{i.who}</span>
            <span className="text-xs text-zinc-400">{i.topic}</span>
          </p>
          <p className={`mt-1 text-xs ${i.urgent ? "text-zinc-100" : "text-zinc-400"}`}>
            {i.urgent ? "Urgent · " : ""}Waiting {i.waited}{i.reason ? ` · ${i.reason}` : ""}
          </p>
        </div>
        {!showDraft && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {draft.state !== "unavailable" && (
              <button type="button" disabled={draft.state === "drafting"} onClick={() => void ask()} className={first ? BTN_PRIMARY : BTN_SECONDARY}>
                {draft.state === "drafting" ? "V19 AI is drafting…" : "Let V19 AI draft the reply"}
              </button>
            )}
            <a href={i.replyHref} className={mailPrimary ? BTN_PRIMARY : BTN_SECONDARY}>Reply from my email</a>
            {version !== null && <button type="button" disabled={busy} onClick={onMark} className={BTN_SECONDARY}>Mark answered</button>}
          </div>
        )}
      </div>
      {i.lastCustomerText && <blockquote className="mt-3 break-words border-l border-white/15 pl-3 text-sm text-zinc-300">&ldquo;{i.lastCustomerText}&rdquo;</blockquote>}
      {draft.state === "unavailable" && <p role="status" className="mt-3 text-xs text-zinc-300">{draft.text}</p>}
      {showDraft && (
        <div className="mt-4 rounded-lg border border-white/10 bg-white/[0.02] p-3">
          <label htmlFor={`reply-${i.id}`} className="text-xs font-medium text-zinc-200">Reply V19 AI drafted. Read it, edit anything, then send.</label>
          <textarea id={`reply-${i.id}`} value={draft.text} disabled={draft.state === "sending"} onChange={(e) => draft.state === "ready" && setDraft({ ...draft, text: e.target.value, error: undefined })} rows={7} className="mt-2 w-full resize-y rounded-md border border-white/10 bg-black/40 p-2 text-sm text-zinc-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white" />
          <p className="mt-1 text-[11px] text-zinc-500">Goes to {i.email} from V19 Support with &ldquo;Hi {i.who.split(/[\s@]/)[0]},&rdquo; on top and this line under it: {REVIEWED_NOTE}</p>
          {draft.state === "ready" && draft.error && <p role="alert" className="mt-2 text-xs text-rose-300">{draft.error}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" disabled={draft.state === "sending" || version === null} onClick={() => void send()} className={BTN_PRIMARY}>{draft.state === "sending" ? "Sending…" : "Send from V19 Support"}</button>
            <a href={i.replyHref} className={BTN_SECONDARY}>Reply from my email instead</a>
            <button type="button" disabled={draft.state === "sending"} onClick={() => setDraft({ state: "idle" })} className={BTN_SECONDARY}>Discard draft</button>
          </div>
          {version === null && <p className="mt-2 text-xs text-zinc-500">Sending is unavailable because the follow-up list could not be read; reload to try again.</p>}
        </div>
      )}
      {showOpen && <Link href={`/founder/support/${i.id}`} className="mt-2 inline-block text-xs text-zinc-400 underline decoration-white/20 underline-offset-4 hover:text-white">Read the whole conversation</Link>}
    </li>
  );
}

/**
 * The conversations V19 Support passed to the founder, as cards to act on: oldest wait first.
 * V19 AI drafts the reply, the founder reads, edits and sends it from V19 Support; their own email
 * stays as the fallback. "Mark answered" takes the card away at once (Undo puts it back). `version` is the saved follow-up list's version; null means marking is unavailable.
 */
export function SupportInbox({ items: initial, version: initialVersion, showOpen = true }: { items: InboxItem[]; version: number | null; showOpen?: boolean }) {
  const [items, setItems] = useState(initial);
  const [version, setVersion] = useState(initialVersion);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ item: InboxItem; index: number } | null>(null);
  const [sent, setSent] = useState<{ who: string; marked: boolean } | null>(null);

  async function save(leadId: string, answered: boolean): Promise<boolean> {
    if (version === null) return false;
    try {
      const res = await fetch("/api/founder/lead-followups", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ leadId, answered, expectedVersion: version }) });
      const body = await res.json().catch(() => null) as { ok?: boolean; data?: { version: number } } | null;
      if (res.ok && body?.ok && body.data) { setVersion(body.data.version); return true; }
      setError(res.status === 409 ? "The list changed in another tab. Reload the page to see the latest." : "That could not be saved. Nothing changed; try again.");
    } catch {
      setError("That could not be saved. Nothing changed; try again.");
    }
    return false;
  }

  async function markAnswered(item: InboxItem) {
    setBusy(item.id); setError(null); setSent(null);
    const index = items.findIndex((i) => i.id === item.id);
    if (await save(item.id, true)) { setItems((list) => list.filter((i) => i.id !== item.id)); setDone({ item, index }); }
    setBusy(null);
  }

  async function undo() {
    if (!done) return;
    setBusy(done.item.id); setError(null);
    if (await save(done.item.id, false)) {
      const { item, index } = done;
      setItems((list) => [...list.slice(0, index), item, ...list.slice(index)]);
      setDone(null);
    }
    setBusy(null);
  }

  const urgent = items.filter((i) => i.urgent).length;
  return (
    <section aria-labelledby="support-inbox-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
      <h2 id="support-inbox-heading" className="text-base font-medium text-zinc-50">{items.length === 0 ? "Nothing is waiting on you" : `${plural(items.length, "customer")} waiting on you`}</h2>
      <p className="mt-1 text-xs text-zinc-400">
        {items.length === 0
          ? "V19 Support answers everything it is allowed to on its own. Anything it passes to you shows up here first."
          : `${urgent > 0 ? `${urgent} waiting over a day. ` : ""}Oldest first. V19 AI drafts each reply for you to read, edit and send from V19 Support; your own email is the fallback.`}
      </p>
      <div aria-live="polite">
        {done && (
          <p role="status" className="mt-3 flex flex-wrap items-center gap-2 text-sm text-zinc-200">
            <span>Marked {done.item.who} answered.</span>
            <button type="button" disabled={busy !== null} onClick={() => void undo()} className={BTN_SECONDARY}>Undo</button>
          </p>
        )}
        {sent && (
          <p role="status" className="mt-3 text-sm text-zinc-200">
            {sent.marked ? `Sent to ${sent.who} from V19 Support and marked answered.` : `Sent to ${sent.who} from V19 Support. It could not be marked answered; reload to see the latest.`}
          </p>
        )}
        {error && <p role="alert" className="mt-2 text-xs text-rose-300">{error}</p>}
      </div>
      {items.length > 0 && (
        <ul className="mt-4 space-y-3">
          {items.map((i, n) => (
            <InboxCard key={i.id} item={i} first={n === 0} version={version} busy={busy !== null} showOpen={showOpen} onMark={() => void markAnswered(i)}
              onSent={(marked, v) => { setItems((list) => list.filter((x) => x.id !== i.id)); if (v !== null) setVersion(v); setDone(null); setSent({ who: i.who, marked }); }} />
          ))}
        </ul>
      )}
      {version === null && items.length > 0 && <p className="mt-3 text-xs text-zinc-500">Marking answered is unavailable right now; reload to try again.</p>}
      <p className="mt-3 text-[11px] text-zinc-500">Nothing is sent until you press Send. Drafts come from V19&apos;s own model and are checked against V19 Support&apos;s rules; &ldquo;Reply from my email&rdquo; opens your own mail with their last message quoted.</p>
    </section>
  );
}
