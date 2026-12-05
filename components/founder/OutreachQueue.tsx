import Link from "next/link";
import { workspaceLabel } from "@/lib/founder/business";
import type { OutreachQueue } from "@/lib/founder/outreachQueue";
import { ACTION_TONE, ActionButton, DraftEmail } from "./DraftEmail";
import { BTN_SECONDARY } from "./buttons";

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(cents / 100);
const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

/** Every account where a personal note or step from the founder comes next, most urgent first. */
export function OutreachQueueView({ queue }: { queue: OutreachQueue | null }) {
  return (
    <div className="max-w-4xl space-y-5 pb-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Reach out today</h1>
        <p className="mt-1 max-w-3xl text-sm text-zinc-400">The accounts where a personal step from you comes next, most urgent first. Each is the same next best action its workspace page shows, and every email is drafted from that account&apos;s own records. Nothing is sent until you send it from your own mail.</p>
      </div>
      {queue === null ? (
        <p role="status" className="text-sm text-zinc-300">The customer records could not be read right now. Nothing is shown rather than a guess.</p>
      ) : queue.items.length === 0 ? (
        <p role="status" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5 text-sm text-zinc-300">Nobody needs a personal note today. Every account is healthy, or V19&apos;s automatic notices already cover it.</p>
      ) : (
        <>
          <p className="text-sm text-zinc-300">{n(queue.items.length, "account")} · {queue.urgent} to do now · {n(queue.drafts, "draft")} ready</p>
          <ol className="space-y-4">{queue.items.map((it) => {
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
                    <details className="group mt-1">
                      <summary className="mt-2 cursor-pointer text-xs text-zinc-400 hover:text-zinc-200">Read the draft to {a.draft.to}</summary>
                      <DraftEmail draft={a.draft} />
                    </details>
                  )}
                  <ActionButton a={a} note={false} />
                </article>
              </li>
            );
          })}</ol>
        </>
      )}
      {queue && queue.more > 0 && (
        <p className="flex flex-wrap items-center gap-3 text-sm text-zinc-400">
          {n(queue.more, "more account shows", "more accounts show")} warning signs beyond these.
          <Link href="/founder/workspaces?sort=attention" className={BTN_SECONDARY}>See every workspace by attention</Link>
        </p>
      )}
    </div>
  );
}
