"use client";
import { useState } from "react";
import { NOTE_MAX, TAGS_PER_ACCOUNT, normalizeTag, type AccountEntry } from "@/lib/founder/accountNotes";
import { BTN_PRIMARY, BTN_SECONDARY } from "./buttons";

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" });
const ERRORS: Record<string, string> = {
  notes_changed: "The notes changed in another tab. Reload the page to see the latest.",
  note_empty: "Write something first.",
  note_too_long: `Keep a note under ${NOTE_MAX} characters.`,
  note_not_found: "That note was already deleted. Reload the page to see the latest.",
  tag_invalid: "Tags are lower-case words joined by hyphens, up to 24 characters.",
  too_many_tags: `An account can have up to ${TAGS_PER_ACCOUNT} tags.`,
};

/**
 * The founder's own notes and tags on one account. `version` is the notes document's version, or
 * null when it could not be read (then nothing can be changed, so nothing is overwritten).
 */
export function AccountNotesCard({ organizationId, initial, version: initialVersion }: { organizationId: string; initial: AccountEntry; version: number | null }) {
  const [entry, setEntry] = useState(initial);
  const [version, setVersion] = useState(initialVersion);
  const [text, setText] = useState("");
  const [tag, setTag] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "done"; text: string } | null>(null);
  const readOnly = version === null;

  async function send(change: Record<string, unknown>, done: string): Promise<boolean> {
    if (version === null) return false;
    setBusy(true); setMessage(null);
    try {
      const res = await fetch("/api/founder/account-notes", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ organizationId, expectedVersion: version, ...change }) });
      const body = await res.json().catch(() => null);
      if (res.ok && body?.ok) {
        setEntry(body.data.account); setVersion(body.data.version); setMessage({ tone: "done", text: done });
        return true;
      }
      setMessage({ tone: "error", text: ERRORS[body?.error] ?? "That could not be saved. Nothing changed; try again." });
    } catch {
      setMessage({ tone: "error", text: "That could not be saved. Nothing changed; try again." });
    } finally {
      setBusy(false);
    }
    return false;
  }

  function addTag() {
    const t = normalizeTag(tag);
    if (!t) { setMessage({ tone: "error", text: ERRORS.tag_invalid }); return; }
    if (entry.tags.includes(t)) { setTag(""); return; }
    void send({ op: "set_tags", tags: [...entry.tags, t] }, `Tagged ${t}.`).then((ok) => ok && setTag(""));
  }

  return (
    <section aria-labelledby="notes-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
      <h2 id="notes-heading" className="text-base font-medium text-zinc-50">Your notes</h2>
      <p className="mt-1 text-xs text-zinc-500">Only you see these. The customer never does, and nothing is sent anywhere. Don&apos;t paste passwords or card numbers.</p>
      {readOnly && <p role="status" className="mt-3 text-sm text-zinc-300">Your notes could not be read right now, so they can&apos;t be changed either. Reload to try again.</p>}

      <div className="mt-4">
        <h3 className="text-xs text-zinc-500">Tags</h3>
        <ul className="mt-1.5 flex flex-wrap gap-1.5">
          {entry.tags.length === 0 && <li className="text-sm text-zinc-500">No tags yet.</li>}
          {entry.tags.map((t) => (
            <li key={t} className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] py-0.5 pl-2 pr-1 text-xs text-zinc-200">
              <a href={`/founder/workspaces?tag=${encodeURIComponent(t)}`} title={`Every workspace tagged ${t}`} className="hover:text-white hover:underline underline-offset-4">{t}</a>
              {!readOnly && <button type="button" disabled={busy} onClick={() => void send({ op: "set_tags", tags: entry.tags.filter((x) => x !== t) }, `Removed ${t}.`)} aria-label={`Remove tag ${t}`} className="rounded px-1 text-zinc-500 hover:text-zinc-100">×</button>}
            </li>
          ))}
        </ul>
        {!readOnly && entry.tags.length < TAGS_PER_ACCOUNT && (
          <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); addTag(); }}>
            <label htmlFor="new-tag" className="sr-only">New tag</label>
            <input id="new-tag" value={tag} onChange={(e) => setTag(e.target.value)} maxLength={40} placeholder="design-partner" className="w-48 rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-white/30 focus:outline-none" />
            <button type="submit" disabled={busy || !tag.trim()} className={BTN_SECONDARY}>Add tag</button>
          </form>
        )}
      </div>

      {!readOnly && (
        <form className="mt-5" onSubmit={(e) => { e.preventDefault(); void send({ op: "add_note", text }, "Note saved.").then((ok) => ok && setText("")); }}>
          <label htmlFor="new-note" className="text-xs text-zinc-500">New note</label>
          <textarea id="new-note" value={text} onChange={(e) => setText(e.target.value)} maxLength={NOTE_MAX} rows={3} placeholder="Talked to their CTO; renewal decision in March." className="mt-1.5 block w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-white/30 focus:outline-none" />
          <div className="mt-2 flex items-center gap-3">
            <button type="submit" disabled={busy || !text.trim()} className={BTN_PRIMARY}>{busy ? "Saving…" : "Save note"}</button>
            <span className="text-xs text-zinc-600">{text.length}/{NOTE_MAX}</span>
          </div>
        </form>
      )}
      {message && <p role={message.tone === "error" ? "alert" : "status"} className={`mt-2 text-xs ${message.tone === "error" ? "text-rose-200" : "text-zinc-400"}`}>{message.text}</p>}

      <ol className="mt-4 space-y-3">
        {entry.notes.length === 0 && <li className="text-sm text-zinc-500">No notes yet.</li>}
        {entry.notes.map((n) => (
          <li key={n.id} className="border-l border-white/10 pl-3">
            <p className="whitespace-pre-wrap text-sm text-zinc-100">{n.text}</p>
            <p className="mt-1 flex items-center gap-2 text-xs text-zinc-500">{when(n.at)} UTC · {n.by}
              {!readOnly && <button type="button" disabled={busy} onClick={() => void send({ op: "delete_note", noteId: n.id }, "Note deleted.")} className="text-zinc-500 underline-offset-2 hover:text-zinc-200 hover:underline">Delete</button>}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}
