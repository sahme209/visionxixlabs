"use client";
/**
 * Two people to make an admin, on Members → People (owners and admins). Lists promotions to admin
 * waiting for a second owner or admin. The asker and the person being promoted can't approve;
 * the server refuses them too (lib/iam/adminPromotion.ts).
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { REFUSAL_WORDS } from "@/lib/iam/adminPromotion";
import type { PromotionRow } from "@/lib/iam/adminPromotionServer";

type Props = { waiting: PromotionRow[] | null; viewerId: string };

export function AdminPromotions({ waiting, viewerId }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  if (waiting === null) return <p className="mb-6 text-sm text-zinc-400" id="admin-promotions">Promotions waiting for a second person could not be loaded.</p>;
  if (waiting.length === 0) return null;

  async function act(id: string, action: "approve" | "reject" | "withdraw") {
    setBusy(id); setError(null);
    try {
      const r = await fetch("/api/control/admin-promotions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action, note: notes[id] ?? "" }) });
      const b = await r.json().catch(() => null) as { ok?: boolean; error?: keyof typeof REFUSAL_WORDS } | null;
      if (!r.ok || !b?.ok) { setError({ id, text: (b?.error && REFUSAL_WORDS[b.error]) || "That didn't go through. Try again." }); return; }
      router.refresh();
    } catch { setError({ id, text: "That didn't go through. Try again." }); } finally { setBusy(null); }
  }

  return (
    <section id="admin-promotions" aria-labelledby="admin-promotions-heading" className="mb-6 rounded-md border border-zinc-700 bg-zinc-900/60 p-4">
      <h2 id="admin-promotions-heading" className="text-sm font-medium text-zinc-100">Waiting for a second person</h2>
      <p className="mt-1 text-xs text-zinc-400">Making someone an admin needs a second owner or admin. Requests close after 72 hours.</p>
      <ul className="mt-3 space-y-3">
        {waiting.map((r) => {
          const mine = r.requestedBy === viewerId;
          const self = r.userId === viewerId;
          return (
            <li key={r.id} className="rounded border border-zinc-800 p-3">
              <p className="text-sm text-zinc-100">{r.askedByLabel} asked to make {r.personLabel} an admin (now {r.fromRole.replace(/_/g, " ")}).</p>
              {!mine && !self && <input aria-label="Note (optional)" placeholder="Note (optional)" maxLength={300} value={notes[r.id] ?? ""} onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} className="mt-2 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-sm text-zinc-100" />}
              <div className="mt-2 flex gap-2">
                {!mine && !self && <button type="button" disabled={busy === r.id} onClick={() => act(r.id, "approve")} className="rounded bg-zinc-100 px-3 py-1 text-sm font-medium text-zinc-900">Approve</button>}
                {!mine && !self && <button type="button" disabled={busy === r.id} onClick={() => act(r.id, "reject")} className="rounded border border-zinc-600 px-3 py-1 text-sm text-zinc-200">Turn down</button>}
                <button type="button" disabled={busy === r.id} onClick={() => act(r.id, "withdraw")} className="rounded px-3 py-1 text-sm text-zinc-400">Withdraw</button>
              </div>
              {(mine || self) && <p className="mt-1 text-xs text-zinc-500">{mine ? "You asked for this, so another owner or admin decides." : "This is your promotion, so someone else decides."}</p>}
              {error?.id === r.id && <p role="alert" className="mt-1 text-xs text-red-300">{error.text}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
