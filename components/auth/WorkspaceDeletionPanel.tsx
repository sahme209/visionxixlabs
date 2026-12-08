"use client";

import { useEffect, useState } from "react";

interface Loaded { status: "none" | "scheduled" | "deleting" | "completed" | "incomplete"; scheduledFor: string | null; requestedBy: string | null; canCancel: boolean; canEdit: boolean; workspaceId: string }

const ERRORS: Record<string, string> = {
  owner_required: "Only a workspace owner can delete the workspace.",
  personal_workspace: "Your personal workspace is deleted together with your account. Use Delete my account below.",
  confirm_mismatch: "Type the workspace ID exactly as shown to confirm.",
  legal_hold_active: "A legal hold is active on this workspace's audit log. Release it in Audit & security first.",
  cancel_plan_first: "This workspace has a paid plan that will bill again. Cancel it in Usage & billing first.",
  already_scheduled: "Deletion is already scheduled.",
  plan_unreadable: "V19 couldn't check the plan for this workspace just now. Try again in a minute.",
  already_started: "Deletion has already started and can't be cancelled.",
  nothing_to_cancel: "Nothing is scheduled.",
};

/** Owners delete a shared workspace and all of its data: 7 days to change their mind, then a receipt by email. */
export function WorkspaceDeletionPanel() {
  const [data, setData] = useState<Loaded | null>(null);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  async function read(): Promise<Loaded | null> {
    try { const res = await fetch("/api/control/workspace-deletion", { cache: "no-store" }); const body = await res.json(); return res.ok && body.ok ? body.data : null; } catch { return null; /* hidden when unavailable */ }
  }
  useEffect(() => { void (async () => { const d = await read(); if (d) setData(d); })(); }, []);
  if (!data) return null;

  async function act(action: "schedule" | "cancel") {
    setBusy(true); setNote("");
    const res = await fetch("/api/control/workspace-deletion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(action === "schedule" ? { action, confirm } : { action }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    setBusy(false);
    if (res?.ok && body?.ok) { setConfirm(""); setNote(action === "schedule" ? "Scheduled. Every owner has been emailed." : "Cancelled. Nothing was deleted."); const d = await read(); if (d) setData(d); }
    else setNote(ERRORS[body?.error as string] ?? "Couldn't do that. Try again.");
  }

  const when = data.scheduledFor ? new Date(data.scheduledFor).toLocaleString() : "";
  return (
    <section id="workspace-deletion" className="mt-6 rounded-xl border border-white/8 bg-[#171717] p-6" aria-labelledby="workspace-deletion-heading">
      <h2 id="workspace-deletion-heading" className="text-base font-medium">Delete this workspace</h2>
      <p className="mt-2 max-w-2xl text-xs leading-6 text-zinc-400">Removes every record V19 keeps for this workspace: members, API keys, connections, deployments, audit history and everything else. Nothing is removed for 7 days, and any owner can cancel until then. Afterwards every owner gets a receipt by email listing how many records left each table, signed by V19. People&apos;s own sign-in accounts (each person deletes theirs under Delete my account), invoices held by Stripe and database backups (until they expire) are not part of it.</p>
      {data.status === "scheduled" ? (
        <div className="mt-4 text-sm">
          <p className="text-zinc-100">Scheduled for {when}, asked for by <span className="break-all">{data.requestedBy}</span>.</p>
          {data.canEdit && data.canCancel && <button type="button" disabled={busy} onClick={() => void act("cancel")} className="mt-3 rounded-md bg-white px-3 py-1.5 text-sm font-medium text-black disabled:opacity-50">Cancel deletion</button>}
        </div>
      ) : data.status === "deleting" ? (
        <p className="mt-4 text-sm text-zinc-100">Deleting now. Owners get the receipt by email when it finishes.</p>
      ) : data.canEdit ? (
        <div className="mt-4">
          <label className="block text-xs text-zinc-400" htmlFor="workspace-deletion-confirm">To confirm, type the workspace ID <span className="break-all font-mono text-zinc-200">{data.workspaceId}</span></label>
          <input id="workspace-deletion-confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" spellCheck={false} className="mt-2 w-full max-w-md rounded-md border border-white/10 bg-black/30 px-3 py-1.5 font-mono text-sm" />
          <button type="button" disabled={busy || confirm.trim() !== data.workspaceId} onClick={() => void act("schedule")} className="mt-3 block rounded-md border border-white/20 px-3 py-1.5 text-sm text-zinc-100 disabled:opacity-40">Schedule deletion in 7 days</button>
        </div>
      ) : (
        <p className="mt-4 text-xs text-zinc-500">Only a workspace owner can delete the workspace.</p>
      )}
      {note && <p aria-live="polite" className="mt-2 text-xs text-zinc-300">{note}</p>}
    </section>
  );
}
