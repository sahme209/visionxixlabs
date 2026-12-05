"use client";
import { useState } from "react";
import { describeWait, followUps, V19_SUPPORT_ACTOR, type FollowUpState, type LeadFollowUp } from "@/lib/founder/leadFollowUps";

const SOURCE_LABEL: Record<string, string> = {
  "website-request": "Website form",
  "website-builder": "Website builder",
  "founding-supporter-sponsorship": "Sponsorship",
  "cloud-studio": "Cloud Studio",
  "cloud-operator": "Cloud operator",
  contact: "Contact form",
  support_email: "Support email",
  support_chat: "Support chat",
};
const ESCALATION: Record<string, string> = {
  legal: "Legal", dmca_notice: "DMCA notice", privacy_request: "Privacy request", account_security: "Account security",
  security_report: "Security report", abuse_report: "Abuse report", refund_outside_policy: "Refund outside policy",
  human_requested_twice: "Asked for a person", unresolved_after_followups: "Not resolved by V19 Support",
};
const sourceLabel = (s: string) => SOURCE_LABEL[s] ?? s.replace(/[-_]+/g, " ");
const date = (iso: string) => new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });

/** Contact requests from the last 30 days. Reply from your own email, then mark the request answered. */
export function ContactRequests({ initial, initialVersion, now }: { initial: LeadFollowUp[]; initialVersion: number; now: string }) {
  const [rows, setRows] = useState(initial);
  const [version, setVersion] = useState(initialVersion);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function mark(leadId: string, answered: boolean) {
    setBusy(leadId); setError(null);
    try {
      const res = await fetch("/api/founder/lead-followups", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ leadId, answered, expectedVersion: version }) });
      const body = await res.json().catch(() => null);
      if (res.ok && body?.ok) {
        const state = body.data.state as FollowUpState;
        setRows((current) => followUps(current, state, new Date(now)));
        setVersion(body.data.version);
        return;
      }
      setError(res.status === 409 ? "The list changed in another tab. Reload the page to see the latest." : "That could not be saved. Nothing changed; try again.");
    } catch {
      setError("That could not be saved. Nothing changed; try again.");
    } finally {
      setBusy(null);
    }
  }

  const waiting = rows.filter((r) => !r.answered).length;
  if (rows.length === 0) return <p className="mt-3 text-sm text-zinc-400">No contact requests in the last 30 days.</p>;
  return (
    <div>
      <p className="mt-3 text-sm text-zinc-300">{waiting === 0 ? "Every request has been answered. V19 Support, the AI support agent, answers new ones on its own and only passes you money outside policy, legal and irreversible matters." : `${waiting} waiting for you, oldest first. V19 Support answered the rest on its own.`}</p>
      {error && <p role="alert" className="mt-2 text-xs text-rose-300">{error}</p>}
      <ul className="mt-3 space-y-1.5">
        {rows.map((r) => (
          <li key={r.id} className={`rounded-lg border px-3 py-2 text-xs ${r.answered ? "border-white/5 bg-black/10" : r.waitingHours >= 24 ? "border-white/20 bg-black/20" : "border-white/8 bg-black/20"}`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className={r.answered ? "text-zinc-400" : "font-medium text-zinc-100"}>
                  {r.name ?? r.email}{r.company && <span className="font-normal text-zinc-400"> · {r.company}</span>}
                  <span className="ml-2 rounded bg-white/5 px-1.5 py-0.5 text-[10px] font-normal text-zinc-400">{sourceLabel(r.source)}</span>
                  {!r.answered && r.support?.escalation && <span className="ml-1 rounded border border-white/12 px-1.5 py-0.5 text-[10px] font-normal text-zinc-200">V19 Support passed to you: {ESCALATION[r.support.escalation] ?? r.support.escalation}</span>}
                </p>
                {r.message && !r.answered && <p className="mt-0.5 text-zinc-400">{r.message}</p>}
                <p className={`mt-0.5 ${!r.answered && r.waitingHours >= 24 ? "text-zinc-200" : "text-zinc-500"}`}>
                  {r.answered ? `Sent ${date(r.createdAt)} · answered ${r.answered.by === V19_SUPPORT_ACTOR ? "by V19 Support (AI)" : date(r.answered.at)}` : `Sent ${date(r.createdAt)} · waiting ${describeWait(r.waitingHours).toLowerCase()}`}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {!r.answered && <a href={`mailto:${r.email}`} className="rounded-md border border-white/10 px-2 py-1 text-zinc-200 hover:bg-white/5">Reply by email</a>}
                {r.answered?.by !== V19_SUPPORT_ACTOR && <button type="button" disabled={busy !== null} onClick={() => mark(r.id, !r.answered)} className="rounded-md border border-white/10 px-2 py-1 text-zinc-300 hover:bg-white/5 disabled:opacity-50">
                  {busy === r.id ? "Saving…" : r.answered ? "Mark waiting" : "Mark answered"}
                </button>}
              </div>
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[11px] text-zinc-500">Replies go from your own email. V19 only saves that a request was answered, when and by whom.</p>
    </div>
  );
}
