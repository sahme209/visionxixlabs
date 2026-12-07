"use client";
import Link from "next/link";
import { useState } from "react";
import { BTN_PRIMARY, BTN_SECONDARY } from "./buttons";

export interface QueueItem {
  id: string; who: string; email: string; topic: string; reason: string | null;
  /** The customer's latest words. */
  ask: string | null;
  waitingHours: number; waitedText: string;
}

/**
 * What V19 Support passed to the founder, oldest first, with the two next steps on the row itself:
 * reply from their own email, then mark it answered. Marking saves to the same answered list as
 * Contact requests on Run the business, and can be undone right away.
 */
export function SupportQueue({ items, initialVersion }: { items: QueueItem[]; initialVersion: number }) {
  const [version, setVersion] = useState(initialVersion);
  const [done, setDone] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function mark(id: string, answered: boolean) {
    setBusy(id); setError(null);
    try {
      const res = await fetch("/api/founder/lead-followups", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ leadId: id, answered, expectedVersion: version }) });
      const body = await res.json().catch(() => null);
      if (res.ok && body?.ok) {
        setVersion(body.data.version);
        setDone((s) => { const n = new Set(s); if (answered) n.add(id); else n.delete(id); return n; });
        return;
      }
      setError(res.status === 409 ? "Someone marked a conversation in another tab. Reload to see the latest; nothing was changed here." : "That could not be saved. Nothing changed; try again.");
    } catch {
      setError("That could not be saved. Nothing changed; try again.");
    } finally {
      setBusy(null);
    }
  }

  const open = items.filter((i) => !done.has(i.id));
  return (
    <div className="mt-3 space-y-2">
      {open.length === 0 && <p role="status" className="text-sm text-zinc-300">All caught up. Everything V19 Support passed to you is marked answered.</p>}
      <ol className="space-y-2">{items.map((i) => {
        const answered = done.has(i.id);
        return (
          <li key={i.id} className={`rounded-xl border px-4 py-3 transition-colors ${answered ? "border-white/5 bg-transparent" : i.waitingHours >= 24 ? "border-white/25 bg-white/[0.04]" : "border-white/10 bg-white/[0.02]"}`}>
            <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                  <Link href={`/founder/support/${i.id}`} className={answered ? "text-zinc-500 line-through decoration-white/20" : "font-medium text-zinc-50 hover:underline"}>{i.who}</Link>
                  <span className="text-xs text-zinc-400">{i.topic}{i.reason ? ` · ${i.reason}` : ""}</span>
                </p>
                {!answered && i.ask && <p className="mt-1 break-words text-sm text-zinc-300">&ldquo;{i.ask}&rdquo;</p>}
                <p className={`mt-1 text-xs ${answered ? "text-zinc-500" : i.waitingHours >= 24 ? "text-zinc-100" : "text-zinc-500"}`}>{answered ? "Marked answered just now." : `Waiting ${i.waitedText}`}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {answered ? (
                  <button type="button" disabled={busy !== null} onClick={() => mark(i.id, false)} className={BTN_SECONDARY}>{busy === i.id ? "Saving…" : "Undo"}</button>
                ) : (
                  <>
                    <a href={`mailto:${i.email}?subject=${encodeURIComponent(`Re: your V19 question (${i.topic})`)}`} className={BTN_PRIMARY}>Reply by email</a>
                    <button type="button" disabled={busy !== null} onClick={() => mark(i.id, true)} className={BTN_SECONDARY}>{busy === i.id ? "Saving…" : "Mark answered"}</button>
                  </>
                )}
              </div>
            </div>
          </li>
        );
      })}</ol>
      {error && <p role="alert" className="text-xs text-zinc-200">{error}</p>}
    </div>
  );
}
