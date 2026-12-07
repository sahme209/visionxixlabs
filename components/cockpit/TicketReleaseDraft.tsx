"use client";

import { useRef, useState } from "react";

export type DraftSource = { id: string; reference: string; provider: "jira" | "servicenow"; title: string };

const input = "w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200";
const errorText: Record<string, string> = {
  source_ticket_unavailable: "The source ticket could not be found in this workspace. Your details are kept.",
  workspace_changed: "Your workspace changed. Reload the page and start again in the selected workspace.",
  auth_required: "Sign in again to save this draft. Your details are kept.",
  correlation_conflict: "A different draft was already saved with this request. Change a field and save again.",
};

/**
 * Release from ticket, the same as the desktop app's Tickets view: save what you know (title, applications,
 * what needs releasing) as a draft. A release owner finishes the repository, workflow and rollback details
 * before submission. Close keeps unsent fields; Discard clears them.
 */
export function TicketReleaseDraft({ source, label }: { source?: DraftSource; label?: string }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(source?.title.slice(0, 200) ?? "");
  const [applications, setApplications] = useState("");
  const [details, setDetails] = useState("");
  const [ticket, setTicket] = useState("");
  const [contact, setContact] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState<{ id: string; version: number }>();
  const last = useRef<{ content: string; id: string } | undefined>(undefined);

  function discard() {
    setTitle(source?.title.slice(0, 200) ?? ""); setApplications(""); setDetails(""); setTicket(""); setContact("");
    setError(undefined); setSaved(undefined); last.current = undefined; setOpen(false);
  }

  async function save() {
    if (busy || saved) return;
    const apps = applications.split(/[,\n]/).map((v) => v.trim()).filter(Boolean);
    if (!title.trim() || !apps.length || !details.trim()) { setError("Add a title, application and request details before saving."); return; }
    const payload = { title: title.trim(), applications: apps, requestDetails: details.trim(), ...(source && { sourceChangeTicketId: source.id }), ...(ticket.trim() && { ticketUrl: ticket.trim() }), ...(contact.trim() && { applicationContact: contact.trim() }) };
    const content = JSON.stringify(payload);
    // The same details retry under the same request identity, so a lost reply never saves twice.
    if (last.current?.content !== content) last.current = { content, id: crypto.randomUUID() };
    setBusy(true); setError(undefined);
    try {
      const response = await fetch("/api/control/tickets/release-draft", { method: "POST", headers: { "Content-Type": "application/json", "x-correlation-id": last.current.id }, body: content });
      const body = await response.json().catch(() => undefined) as { ok?: boolean; error?: string; data?: { id: string; version: number; status: string } } | undefined;
      if (!response.ok || !body?.ok || !body.data) { setError(errorText[body?.error ?? ""] ?? "The draft was not confirmed saved. Your details are kept; saving again uses the same request."); return; }
      setSaved({ id: body.data.id, version: body.data.version });
    } catch {
      setError("The draft was not confirmed saved. Your details are kept; saving again uses the same request.");
    } finally { setBusy(false); }
  }

  const button = source ? "rounded-md border border-white/15 px-2.5 py-1 text-xs text-zinc-200 hover:bg-white/5" : "inline-flex min-h-9 items-center rounded-lg bg-zinc-100 px-3 text-sm font-medium text-zinc-950 hover:bg-white";
  const trigger = <button type="button" className={button} aria-expanded={source ? undefined : open} onClick={() => setOpen(true)} aria-label={source ? `Start release draft from ${source.reference}` : undefined}>{label ?? (source ? "Start release draft" : "Release from ticket")}</button>;
  if (!open) return trigger;

  // From the page header the form opens on its own full-width row under the title (the header button stays
  // where it was); from a ticket row it opens inline under that row.
  return <>
    {!source && trigger}
    <section aria-label={source ? `Release draft from ${source.reference}` : "Release from ticket"} className={`${source ? "mt-3" : "basis-full"} w-full max-w-2xl space-y-3 rounded-lg border border-white/10 bg-white/[0.02] p-4 text-left`}>
    <div>
      <h2 className="text-sm font-semibold text-zinc-100">Start with what you know</h2>
      <p className="mt-1 text-xs text-zinc-400">Save the ticket and application first. A release owner adds the repository, workflow and rollback details before it is submitted.</p>
      {source && <p className="mt-1 text-xs text-zinc-300">Source ticket {source.reference} · {source.provider === "jira" ? "Jira" : "ServiceNow"}</p>}
    </div>
    <fieldset disabled={busy || Boolean(saved)} className="grid gap-3 md:grid-cols-2">
      <label className="space-y-1 text-xs text-zinc-400"><span>Request title</span><input className={input} maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <label className="space-y-1 text-xs text-zinc-400"><span>Applications</span><input className={input} maxLength={2500} placeholder="Application names, separated by commas" value={applications} onChange={(e) => setApplications(e.target.value)} /></label>
      <label className="space-y-1 text-xs text-zinc-400 md:col-span-2"><span>What needs to be released?</span><textarea className={input} rows={3} maxLength={10000} value={details} onChange={(e) => setDetails(e.target.value)} /></label>
      <label className="space-y-1 text-xs text-zinc-400"><span>Ticket link (optional)</span><input className={input} maxLength={2048} value={ticket} onChange={(e) => setTicket(e.target.value)} /></label>
      <label className="space-y-1 text-xs text-zinc-400"><span>Application owner (optional)</span><input className={input} maxLength={200} value={contact} onChange={(e) => setContact(e.target.value)} /></label>
    </fieldset>
    {error && <p role="alert" className="text-xs text-amber-300">{error}</p>}
    {saved && <p role="status" className="text-xs text-emerald-300">Draft saved. Open it in the desktop app under Deployments to add the release details before submitting.</p>}
    <div className="flex flex-wrap items-center gap-2">
      {!saved && <button type="button" className="cockpit-btn cockpit-btn-primary disabled:opacity-60" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save draft"}</button>}
      <button type="button" className="cockpit-btn" disabled={busy} onClick={() => saved ? discard() : setOpen(false)}>Close</button>
      {!saved && <button type="button" className="rounded-lg px-3 py-1.5 text-sm text-zinc-400 hover:text-zinc-200" disabled={busy} onClick={discard}>Discard draft</button>}
    </div>
    <p className="text-[12px] text-zinc-500">Saving a draft does not approve a change or run a deployment.</p>
    </section>
  </>;
}
