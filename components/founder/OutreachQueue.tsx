"use client";
import Link from "next/link";
import { useState } from "react";
import { workspaceLabel } from "@/lib/founder/business";
import type { OutreachItem, OutreachQueue } from "@/lib/founder/outreachQueue";
import type { OutreachLog } from "@/lib/founder/outreachLog";
import { OUTCOME_TEXT, WORKED, type OutreachOutcomes } from "@/lib/founder/outreachOutcomes";
import { ACTION_TONE, ActionButton, DraftEmail } from "./DraftEmail";
import { BTN_SECONDARY } from "./buttons";

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(cents / 100);
const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/**
 * Every account where a personal note or step from the founder comes next, most urgent first.
 * After sending, "Mark as contacted" moves the account to "Contacted this week" for seven days.
 * `version` is the saved log's version, or -1 when the log could not be read (marking is then off).
 */
export function OutreachQueueView({ queue: initial, version: initialVersion = 0, outcomes = null }: { queue: OutreachQueue | null; version?: number; outcomes?: OutreachOutcomes | null }) {
  const [all, setAll] = useState<OutreachItem[]>(initial ? [...initial.items, ...initial.contacted] : []);
  const [version, setVersion] = useState(initialVersion);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function mark(it: OutreachItem, contacted: boolean) {
    setBusy(it.organizationId); setError(null);
    try {
      const res = await fetch("/api/founder/outreach-log", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ organizationId: it.organizationId, action: it.action.id, contacted, expectedVersion: version }) });
      const body = await res.json().catch(() => null);
      if (res.ok && body?.ok) {
        const log = body.data.log as OutreachLog;
        setAll((cur) => cur.map((x) => (x.organizationId === it.organizationId ? { ...x, contacted: contacted ? log.contacted[x.organizationId] ?? null : null } : x)));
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

  const items = all.filter((x) => !x.contacted);
  const done = all.filter((x) => x.contacted).sort((a, b) => Date.parse(b.contacted!.at) - Date.parse(a.contacted!.at));
  const urgent = items.filter((x) => x.action.tone === "urgent").length;
  const drafts = items.filter((x) => x.action.draft).length;
  const canMark = version >= 0;

  return (
    <div className="max-w-4xl space-y-5 pb-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Reach out today</h1>
        <p className="mt-1 max-w-3xl text-sm text-zinc-400">The accounts where a personal step from you comes next, most urgent first. Each is the same next best action its workspace page shows, and every email is drafted from that account&apos;s own records. Nothing is sent until you send it from your own mail. Once you have, mark the account contacted and it rests here for a week.</p>
      </div>
      {initial === null ? (
        <p role="status" className="text-sm text-zinc-300">The customer records could not be read right now. Nothing is shown rather than a guess.</p>
      ) : items.length === 0 ? (
        <p role="status" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5 text-sm text-zinc-300">{done.length > 0 ? "Everyone on today's list has been contacted." : "Nobody needs a personal note today. Every account is healthy, or V19's automatic notices already cover it."}</p>
      ) : (
        <>
          <p className="text-sm text-zinc-300">{n(items.length, "account")} · {urgent} to do now · {n(drafts, "draft")} ready</p>
          {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
          {!canMark && <p className="text-xs text-zinc-500">The contacted list could not be read, so marking is off for now. Every account is shown.</p>}
          <ol className="space-y-4">{items.map((it) => {
            const a = it.action, t = ACTION_TONE[a.tone];
            const headingId = `reach-${it.organizationId}`;
            return (
              <li key={it.organizationId}>
                <article aria-labelledby={headingId} className={`rounded-2xl border bg-[#0f0f0f] p-5 ${t.cls}`}>
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-400">
                    <span className="flex items-center gap-1.5 uppercase tracking-[0.12em]"><span aria-hidden className={`h-1.5 w-1.5 rounded-full ${t.dot}`} />{t.label}</span>
                    <span aria-hidden>·</span>
                    <Link href={`/founder/workspaces/${it.organizationId}`} className="text-zinc-200 underline decoration-white/20 underline-offset-4 hover:decoration-white/60">{workspaceLabel(it.organizationId)}</Link>
                    <span aria-hidden>·</span>
                    <span>{it.paying ? `Paying · ${usd(it.paid12mCents)} in 12 months` : "Not paying yet"}</span>
                  </p>
                  <h2 id={headingId} className="mt-1.5 text-base font-semibold tracking-tight text-zinc-50">{a.title}</h2>
                  <p className="mt-1 text-sm text-zinc-300">{a.detail}</p>
                  {a.draft && (
                    <details className="mt-1">
                      <summary className="mt-2 cursor-pointer text-xs text-zinc-400 hover:text-zinc-200">Read the draft to {a.draft.to}</summary>
                      <DraftEmail draft={a.draft} />
                    </details>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <ActionButton a={a} note={false} />
                    {canMark && <button type="button" onClick={() => mark(it, true)} disabled={busy !== null} className={`mt-3 ${BTN_SECONDARY}`}>{busy === it.organizationId ? "Saving…" : "Mark as contacted"}</button>}
                  </div>
                </article>
              </li>
            );
          })}</ol>
        </>
      )}
      {done.length > 0 && (
        <section aria-labelledby="contacted-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
          <h2 id="contacted-heading" className="text-base font-medium text-zinc-50">Contacted this week ({done.length})</h2>
          <p className="mt-1 text-xs text-zinc-500">Each comes back after seven days if the reason still stands, or straight away if a new one appears.</p>
          <ul className="mt-3 divide-y divide-white/[0.06] text-sm">{done.map((it) => (
            <li key={it.organizationId} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0 text-zinc-300"><Link href={`/founder/workspaces/${it.organizationId}`} className="text-zinc-100 underline decoration-white/20 underline-offset-4 hover:decoration-white/60">{workspaceLabel(it.organizationId)}</Link> · {it.action.title} · <span className="text-zinc-500">contacted {day(it.contacted!.at)}</span></span>
              {canMark && <button type="button" onClick={() => mark(it, false)} disabled={busy !== null} className={BTN_SECONDARY}>{busy === it.organizationId ? "Saving…" : "Undo"}</button>}
            </li>
          ))}</ul>
        </section>
      )}
      {outcomes && outcomes.notes > 0 && <NoteOutcomes o={outcomes} />}
      {initial && initial.more > 0 && (
        <p className="flex flex-wrap items-center gap-3 text-sm text-zinc-400">
          {n(initial.more, "more account shows", "more accounts show")} warning signs beyond these.
          <Link href="/founder/workspaces?sort=attention" className={BTN_SECONDARY}>See every workspace by attention</Link>
        </p>
      )}
    </div>
  );
}

const OUTCOME_DOT: Record<string, string> = { worked: "bg-emerald-400", waiting: "bg-zinc-500", lost: "bg-rose-400" };

/** Whether the notes of the last 30 days changed anything, judged only from what the records show now. */
function NoteOutcomes({ o }: { o: OutreachOutcomes }) {
  return (
    <section aria-labelledby="outcomes-heading" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
      <h2 id="outcomes-heading" className="text-base font-medium text-zinc-50">Did your notes work?</h2>
      <p className="mt-1 text-sm text-zinc-300">{o.worked} of {n(o.notes, "note")} in the last 30 days {o.worked === 1 ? "was" : "were"} followed by the change you wanted.</p>
      <p className="mt-1 text-xs text-zinc-500">Judged only from the records: activity after the note, a fixed payment, a new paid plan or a cancellation withdrawn. It shows what followed, not proof the note caused it.</p>
      <ul className="mt-3 divide-y divide-white/[0.06] text-sm">{o.rows.map((r) => {
        const tone = WORKED.has(r.kind) ? "worked" : r.kind === "lost" ? "lost" : "waiting";
        return (
          <li key={r.organizationId} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <Link href={`/founder/workspaces/${r.organizationId}`} className="text-zinc-100 underline decoration-white/20 underline-offset-4 hover:decoration-white/60">{workspaceLabel(r.organizationId)}</Link>
            <span className="flex items-center gap-1.5 text-xs text-zinc-300"><span aria-hidden className={`h-1.5 w-1.5 rounded-full ${OUTCOME_DOT[tone]}`} />{OUTCOME_TEXT[r.kind]}<span className="text-zinc-500">· note {day(r.contactedAt)}</span></span>
          </li>
        );
      })}</ul>
    </section>
  );
}
