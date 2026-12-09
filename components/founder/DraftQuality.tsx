import Link from "next/link";
import { BUCKET_LABEL, type DiffPart, type EditBucket, type RefusalReason } from "@/lib/founder/draftQuality";
import type { DraftQualityData, RecentSend } from "@/lib/founder/founderDraftQuality";
import { CHECK_TEXT } from "@/lib/founder/handOffReply";
import { BTN_PRIMARY, BTN_SECONDARY } from "./buttons";

const BUCKETS: readonly EditBucket[] = ["as_drafted", "light", "heavy", "rewritten"];
const BUCKET_TONE: Record<EditBucket, string> = { as_drafted: "bg-emerald-300/80", light: "bg-emerald-300/45", heavy: "bg-zinc-400/60", rewritten: "bg-rose-300/60" };
const pct = (r: number | null) => (r === null ? "Not measured" : `${Math.round(r * 100)}%`);
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" }) + " UTC";

/** How V19 AI's drafts for passed-on conversations fared once a person reviewed them. Read-only. */
export function DraftQualityView({ data }: { data: DraftQualityData | null }) {
  return (
    <div className="space-y-5 pb-10">
      <div>
        <p className="text-xs text-zinc-500"><Link href="/founder/support" className="hover:text-zinc-300">Support</Link> / V19 AI drafts</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">V19 AI drafts</h1>
        <p className="mt-1 max-w-3xl text-sm text-zinc-400">When V19 Support passes a conversation to you, V19 AI drafts the reply. Every reply you send is compared word by word with its draft, so you can see how close the model is to what you would write, and each pair becomes a training example for the next V19 AI.</p>
      </div>
      {data === null
        ? <p role="status" className="rounded-2xl border border-white/10 bg-white/[0.04] p-5 text-sm text-zinc-100">Draft records could not be read right now. Nothing is shown rather than a guess; reload to try again.</p>
        : <Body data={data} />}
    </div>
  );
}

function Body({ data }: { data: DraftQualityData }) {
  const q = data.quality;
  const refusals = (Object.keys(q.refused) as RefusalReason[]).filter((r) => q.refused[r] > 0);
  const maxWeek = Math.max(1, ...q.weeks.map((w) => w.sent));
  return (
    <>
      <section aria-labelledby="dq-now" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
        <h2 id="dq-now" className="text-lg font-medium text-zinc-50">{q.headline}</h2>
        <div className="mt-4 flex flex-wrap gap-2">
          <a href="/api/founder/support-training-pairs" className={data.pairs > 0 ? BTN_PRIMARY : BTN_SECONDARY} download>Download training pairs (JSONL)</a>
          <Link href="/founder/support" className={BTN_SECONDARY}>Open the support inbox</Link>
        </div>
        <p className="mt-2 text-xs text-zinc-500">Pairs are redacted before download: credentials, card and bank numbers, email addresses and long numbers are removed. That lowers risk; it is not a guarantee, so treat the file as customer data.</p>
        {data.capped && <p role="note" className="mt-3 text-xs text-zinc-400">Only the latest 5,000 records were read, so older counts may be low.</p>}
        <dl className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat label="Drafts (12 weeks)" value={q.drafts} note={`${q.accepted} passed V19 Support's checks`} />
          <Stat label="Replies sent" value={q.sent} note={q.measured === q.sent ? "Every edit measured" : `${q.measured} with the draft on record`} />
          <Stat label="Usable as drafted" value={q.usablePct === null ? "—" : `${q.usablePct}%`} note="Sent as drafted or with a light edit" />
          <Stat label="Typical edit" value={pct(q.medianEditRatio)} note="Median share of words changed" />
        </dl>
      </section>

      {q.measured > 0 && (
        <section aria-labelledby="dq-buckets" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
          <h2 id="dq-buckets" className="text-base font-medium text-zinc-50">How much you changed</h2>
          <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-white/5" aria-hidden="true">
            {BUCKETS.map((b) => q.buckets[b] > 0 && <div key={b} className={BUCKET_TONE[b]} style={{ width: `${(q.buckets[b] / q.measured) * 100}%` }} />)}
          </div>
          <ul className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            {BUCKETS.map((b) => (
              <li key={b} className="flex items-center gap-2 text-zinc-300">
                <span aria-hidden="true" className={`h-2 w-2 rounded-full ${BUCKET_TONE[b]}`} />
                {BUCKET_LABEL[b]} <span className="tabular-nums text-zinc-500">{q.buckets[b]}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-zinc-500">Light is up to 15% of words changed, heavy up to 50%, rewritten above that.</p>
        </section>
      )}

      <section aria-labelledby="dq-weeks" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
        <h2 id="dq-weeks" className="text-base font-medium text-zinc-50">Week by week</h2>
        <div className="mt-3 flex h-20 items-end gap-1" aria-hidden="true">
          {q.weeks.map((w) => (
            <div key={w.weekStart} className="flex h-full flex-1 flex-col justify-end" title={`Week of ${w.weekStart}: ${w.sent} sent, typical edit ${pct(w.medianEditRatio)}`}>
              <div className="rounded-t bg-zinc-300/60" style={{ height: `${w.sent ? Math.max(6, Math.round((w.sent / maxWeek) * 100)) : 0}%` }} />
            </div>
          ))}
        </div>
        <ol className="sr-only">{q.weeks.map((w) => <li key={w.weekStart}>Week of {w.weekStart}: {w.sent} sent, typical edit {pct(w.medianEditRatio)}</li>)}</ol>
        <p className="mt-1 text-[11px] text-zinc-500">Replies sent each week (UTC, Monday start), the last 12 weeks. Hover a bar for that week&apos;s typical edit.</p>
      </section>

      {refusals.length > 0 && (
        <section aria-labelledby="dq-refused" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
          <h2 id="dq-refused" className="text-base font-medium text-zinc-50">Drafts V19 Support stopped</h2>
          <p className="mt-1 text-sm text-zinc-400">These never reached you as a draft. Each is a rule the model still breaks.</p>
          <ul className="mt-3 space-y-1 text-sm">
            {refusals.sort((a, b) => q.refused[b] - q.refused[a]).map((r) => <li key={r} className="flex justify-between gap-4 text-zinc-300"><span>{CHECK_TEXT[r]}</span><span className="tabular-nums text-zinc-500">{q.refused[r]}</span></li>)}
          </ul>
        </section>
      )}

      <section aria-labelledby="dq-recent" className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
        <h2 id="dq-recent" className="text-base font-medium text-zinc-50">Latest replies, draft against what you sent</h2>
        {data.recent.length === 0 ? <p className="mt-2 text-sm text-zinc-400">No reply has been sent from a V19 AI draft in the last 12 weeks.</p> : (
          <ul className="mt-3 space-y-3">{data.recent.map((r, i) => <RecentItem key={`${r.leadId}-${r.sentAt}-${i}`} r={r} />)}</ul>
        )}
      </section>
    </>
  );
}

function RecentItem({ r }: { r: RecentSend }) {
  return (
    <li className="rounded-xl border border-white/8 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
        <span>{when(r.sentAt)}{r.stats ? ` · ${BUCKET_LABEL[r.stats.bucket]}, ${pct(r.stats.editRatio)} of words changed (${r.stats.removed} removed, ${r.stats.added} added)` : " · The draft was not on record, so the edit was not measured"}</span>
        {r.leadId && <Link href={`/founder/support/${r.leadId}`} className="text-zinc-300 underline-offset-2 hover:underline">Open the conversation</Link>}
      </div>
      {r.diff && r.diff.some((p) => p.op !== "same") && <Diff parts={r.diff} />}
    </li>
  );
}

/** The sent reply with removed draft words struck through and added words marked. */
export function Diff({ parts }: { parts: readonly DiffPart[] }) {
  return (
    <p className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap text-sm leading-6 text-zinc-300">
      {parts.map((p, i) => (
        <span key={i}>
          {i > 0 && " "}
          {p.op === "same" ? p.text
            : p.op === "removed" ? <del className="text-rose-200/80 decoration-rose-300/60"><span className="sr-only">Removed: </span>{p.text}</del>
            : <ins className="rounded bg-emerald-300/15 px-0.5 text-emerald-100 no-underline"><span className="sr-only">Added: </span>{p.text}</ins>}
        </span>
      ))}
    </p>
  );
}

function Stat({ label, value, note }: { label: string; value: number | string; note: string }) {
  return (
    <div>
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums text-zinc-50">{value}</dd>
      <dd className="text-xs text-zinc-500">{note}</dd>
    </div>
  );
}
