"use client";
import Link from "next/link";
import { useState } from "react";
import type { InboxItem } from "@/lib/founder/supportInbox";
import { BTN_PRIMARY, BTN_SECONDARY } from "./buttons";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The conversations V19 Support passed to the founder, as cards to act on: oldest wait first, the
 * reply already started in your own email, and "Mark answered" takes the card away at once (Undo
 * puts it back). `version` is the saved follow-up list's version; null means marking is unavailable.
 */
export function SupportInbox({ items: initial, version: initialVersion, showOpen = true }: { items: InboxItem[]; version: number | null; showOpen?: boolean }) {
  const [items, setItems] = useState(initial);
  const [version, setVersion] = useState(initialVersion);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ item: InboxItem; index: number } | null>(null);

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
    setBusy(item.id); setError(null);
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
          : `${urgent > 0 ? `${urgent} waiting over a day. ` : ""}Oldest first. Reply from your own email, then mark it answered.`}
      </p>
      <div aria-live="polite">
        {done && (
          <p role="status" className="mt-3 flex flex-wrap items-center gap-2 text-sm text-zinc-200">
            <span>Marked {done.item.who} answered.</span>
            <button type="button" disabled={busy !== null} onClick={() => void undo()} className={BTN_SECONDARY}>Undo</button>
          </p>
        )}
        {error && <p role="alert" className="mt-2 text-xs text-rose-300">{error}</p>}
      </div>
      {items.length > 0 && (
        <ul className="mt-4 space-y-3">
          {items.map((i, n) => (
            <li key={i.id} className="rounded-xl border border-white/10 bg-black/20 p-4">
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
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <a href={i.replyHref} className={n === 0 ? BTN_PRIMARY : BTN_SECONDARY}>Reply by email</a>
                  {version !== null && (
                    <button type="button" disabled={busy !== null} onClick={() => void markAnswered(i)} className={BTN_SECONDARY}>
                      {busy === i.id ? "Saving…" : "Mark answered"}
                    </button>
                  )}
                </div>
              </div>
              {i.lastCustomerText && <blockquote className="mt-3 break-words border-l border-white/15 pl-3 text-sm text-zinc-300">&ldquo;{i.lastCustomerText}&rdquo;</blockquote>}
              {showOpen && <Link href={`/founder/support/${i.id}`} className="mt-2 inline-block text-xs text-zinc-400 underline decoration-white/20 underline-offset-4 hover:text-white">Read the whole conversation</Link>}
            </li>
          ))}
        </ul>
      )}
      {version === null && items.length > 0 && <p className="mt-3 text-xs text-zinc-500">Marking answered is unavailable right now; reload to try again.</p>}
      <p className="mt-3 text-[11px] text-zinc-500">The reply opens in your own email with their last message quoted. V19 only saves that it was answered, when and by whom.</p>
    </section>
  );
}
