"use client";

import { useEffect, useState } from "react";
import { ACCOUNT_REFUSAL_TEXT, type AccountRefusal } from "@/lib/security/accountDeletion";

interface Loaded { status: "none" | "scheduled" | "deleting" | "completed" | "incomplete"; scheduledFor: string | null; canCancel: boolean; email: string }

const OTHER_ERRORS: Record<string, string> = {
  already_started: "Deletion has already started and can't be cancelled.",
  nothing_to_cancel: "Nothing is scheduled.",
};

/** Anyone deletes their own V19 account and personal workspace: 7 days to change their mind, then a receipt by email. */
export function AccountDeletionPanel() {
  const [data, setData] = useState<Loaded | null>(null);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [workspaces, setWorkspaces] = useState<string[]>([]);

  async function read(): Promise<Loaded | null> {
    try { const res = await fetch("/api/control/account-deletion", { cache: "no-store" }); const body = await res.json(); return res.ok && body.ok ? body.data : null; } catch { return null; /* hidden when unavailable */ }
  }
  useEffect(() => { void (async () => { const d = await read(); if (d) setData(d); })(); }, []);
  if (!data) return null;

  async function act(action: "schedule" | "cancel") {
    setBusy(true); setNote(""); setWorkspaces([]);
    const res = await fetch("/api/control/account-deletion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(action === "schedule" ? { action, confirm } : { action }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    setBusy(false);
    if (res?.ok && body?.ok) { setConfirm(""); setNote(action === "schedule" ? "Scheduled. We emailed you a link to cancel." : "Cancelled. Nothing was deleted."); const d = await read(); if (d) setData(d); return; }
    const error = body?.error as string;
    setNote(ACCOUNT_REFUSAL_TEXT[error as AccountRefusal] ?? OTHER_ERRORS[error] ?? "Couldn't do that. Try again.");
    if (Array.isArray(body?.workspaces)) setWorkspaces(body.workspaces.filter((w: unknown): w is string => typeof w === "string"));
  }

  const when = data.scheduledFor ? new Date(data.scheduledFor).toLocaleString() : "";
  return (
    <section id="account-deletion" className="mt-6 rounded-xl border border-white/8 bg-[#171717] p-6" aria-labelledby="account-deletion-heading">
      <h2 id="account-deletion-heading" className="text-base font-medium">Delete my account</h2>
      <p className="mt-2 max-w-2xl text-xs leading-6 text-zinc-400">Removes your V19 sign-in account, your personal workspace and everything in it, your desktop sessions, your memberships and your own conversation and AI history. Nothing is removed for 7 days, and you can cancel until then. Afterwards you get a receipt by email listing how many records left each table, signed by V19. Records you made inside shared workspaces, such as audit entries and approvals, stay with those workspaces.</p>
      {data.status === "scheduled" ? (
        <div className="mt-4 text-sm">
          <p className="text-zinc-100">Scheduled for {when}.</p>
          {data.canCancel && <button type="button" disabled={busy} onClick={() => void act("cancel")} className="mt-3 rounded-md bg-white px-3 py-1.5 text-sm font-medium text-black disabled:opacity-50">Keep my account</button>}
        </div>
      ) : data.status === "deleting" ? (
        <p className="mt-4 text-sm text-zinc-100">Deleting now. You get the receipt by email when it finishes.</p>
      ) : (
        <div className="mt-4">
          <label className="block text-xs text-zinc-400" htmlFor="account-deletion-confirm">To confirm, type your sign-in email <span className="break-all font-mono text-zinc-200">{data.email}</span></label>
          <input id="account-deletion-confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" spellCheck={false} className="mt-2 w-full max-w-md rounded-md border border-white/10 bg-black/30 px-3 py-1.5 font-mono text-sm" />
          <button type="button" disabled={busy || confirm.trim().toLowerCase() !== data.email.toLowerCase()} onClick={() => void act("schedule")} className="mt-3 block rounded-md border border-white/20 px-3 py-1.5 text-sm text-zinc-100 disabled:opacity-40">Delete my account in 7 days</button>
        </div>
      )}
      {note && <p aria-live="polite" className="mt-2 text-xs text-zinc-300">{note}</p>}
      {workspaces.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs text-zinc-300">{workspaces.map((w) => <li key={w} className="break-all font-mono">{w}</li>)}</ul>}
    </section>
  );
}
