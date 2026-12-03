import Link from "next/link";
import { workspaceLabel } from "@/lib/founder/business";
import { STATUS_TEXT, type Conversation, type ConversationStatus, type CountRow, type SupportOverview } from "@/lib/founder/supportOverview";

const STATUS_TONE: Record<ConversationStatus, string> = {
  resolved: "bg-emerald-400/15 text-emerald-200", needs_info: "bg-sky-400/15 text-sky-100", awaiting_confirmation: "bg-sky-400/15 text-sky-100",
  escalated: "bg-amber-300/15 text-amber-100", ignored: "bg-white/5 text-zinc-400",
};
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const link = "text-zinc-200 underline decoration-white/20 underline-offset-4 hover:decoration-white/60";

function Card({ id, title, intro, children }: { id: string; title: string; intro?: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="rounded-2xl border border-white/8 bg-[#0f0f0f] p-5">
      <h2 id={id} className="text-base font-medium text-zinc-50">{title}</h2>
      {intro && <p className="mt-1 text-xs text-zinc-400">{intro}</p>}
      {children}
    </section>
  );
}

function Stat({ label, value, tone = "text-zinc-50" }: { label: string; value: string; tone?: string }) {
  return <div><dt className="text-xs text-zinc-500">{label}</dt><dd className={`mt-0.5 text-2xl font-semibold tabular-nums ${tone}`}>{value}</dd></div>;
}

function Counts({ caption, rows }: { caption: string; rows: CountRow[] }) {
  if (!rows.length) return <p className="mt-3 text-sm text-zinc-400">Nothing yet.</p>;
  return (
    <table className="mt-3 w-full text-left text-sm">
      <caption className="sr-only">{caption}</caption>
      <thead className="text-xs text-zinc-500"><tr><th className="py-1 font-normal">{caption}</th><th className="py-1 text-right font-normal">Conversations</th><th className="py-1 text-right font-normal">Passed to you</th></tr></thead>
      <tbody className="divide-y divide-white/[0.06]">{rows.map((r) => (
        <tr key={r.label}><td className="py-1.5 text-zinc-200">{r.label}</td><td className="py-1.5 text-right tabular-nums text-zinc-300">{r.conversations}</td><td className={`py-1.5 text-right tabular-nums ${r.passedToYou ? "text-amber-100" : "text-zinc-500"}`}>{r.passedToYou}</td></tr>
      ))}</tbody>
    </table>
  );
}

function ConversationList({ list, empty }: { list: Conversation[]; empty: string }) {
  if (!list.length) return <p className="mt-3 text-sm text-zinc-400">{empty}</p>;
  return (
    <ul className="mt-3 divide-y divide-white/[0.06]">{list.map((c) => (
      <li key={c.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-sm">
        <Link href={`/founder/support/${c.id}`} className={link}>{c.name ?? c.email}</Link>
        <span className="text-xs text-zinc-400">{c.topic ?? "Not classified"}{c.escalation ? ` · ${c.escalation}` : ""}</span>
        <span className={`rounded px-1.5 py-0.5 text-[11px] ${STATUS_TONE[c.status]}`}>{c.status === "escalated" && !c.waitingOnYou ? "Passed to you · answered" : STATUS_TEXT[c.status]}</span>
        <span className="ml-auto text-xs text-zinc-500">{when(c.lastAt)}</span>
      </li>
    ))}</ul>
  );
}

/** How V19 Support did over the last 30 days, and what it passed to the founder. */
export function SupportOverviewView({ overview: o }: { overview: SupportOverview | null }) {
  return (
    <div className="space-y-5 pb-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">V19 Support</h1>
        <p className="mt-1 max-w-3xl text-sm text-zinc-400">V19 Support is the AI assistant that answers email, in-app chat and the contact form on its own. This page shows its conversations from the last 30 days. It changes nothing: to mark something it passed to you as answered, use Contact requests on <Link href="/founder/operations#contact-requests-heading" className={link}>Run the business</Link>.</p>
      </div>
      {o === null ? (
        <p role="status" className="rounded-2xl border border-amber-300/20 bg-amber-300/5 p-5 text-sm text-amber-100">Support conversations could not be read right now. Nothing is shown rather than a guess; reload to try again.</p>
      ) : (
        <>
          <Card id="support-summary-heading" title="Last 30 days">
            <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
              <Stat label="Conversations" value={String(o.conversations)} />
              <Stat label="Answered by V19 Support" value={String(o.resolved)} tone="text-emerald-200" />
              <Stat label="Waiting for the customer" value={String(o.waitingOnCustomer)} />
              <Stat label="Passed to you" value={String(o.passedToYou)} tone={o.passedToYou ? "text-amber-100" : "text-zinc-50"} />
              <Stat label="Still waiting on you" value={String(o.waitingOnYou)} tone={o.waitingOnYou ? "text-amber-100" : "text-zinc-50"} />
              <Stat label="Closed without you" value={o.selfResolvedPercent === null ? "No data" : `${o.selfResolvedPercent}%`} />
            </dl>
            <p className="mt-3 text-xs text-zinc-500">&ldquo;Closed without you&rdquo; counts finished conversations only: answered by V19 Support, out of those answered plus those passed to you. {o.ignored > 0 ? `${o.ignored} unsolicited sales ${o.ignored === 1 ? "message was" : "messages were"} ignored and are not counted.` : ""}</p>
          </Card>
          <Card id="support-needs-you-heading" title="Waiting on you" intro="Conversations V19 Support passed to you that are not marked answered yet, oldest first. Reply from your own email.">
            <ConversationList list={o.needsYou} empty="Nothing is waiting on you." />
          </Card>
          <div className="grid gap-5 xl:grid-cols-2">
            <Card id="support-topics-heading" title="What customers asked about"><Counts caption="Topic" rows={o.byTopic} /></Card>
            <Card id="support-channels-heading" title="Where they wrote from"><Counts caption="Channel" rows={o.byChannel} /></Card>
          </div>
          <Card id="support-recent-heading" title="Recent conversations" intro="Newest first. Open one to read the whole conversation.">
            <ConversationList list={o.recent} empty="No support conversations in the last 30 days." />
          </Card>
        </>
      )}
    </div>
  );
}

/** One conversation, word for word, with what V19 Support did last. */
export function SupportTranscript({ conversation: c, workspaces = [] }: { conversation: Conversation | null; workspaces?: string[] }) {
  return (
    <div className="max-w-3xl space-y-5 pb-10">
      <Link href="/founder/support" className="text-xs text-zinc-400 hover:text-white">← V19 Support</Link>
      {c === null ? (
        <p role="status" className="rounded-2xl border border-amber-300/20 bg-amber-300/5 p-5 text-sm text-amber-100">This conversation could not be read right now. Reload to try again.</p>
      ) : (
        <>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{c.name ?? c.email}</h1>
            <p className="mt-1 text-sm text-zinc-400">{c.email} · {c.topic ?? "Not classified"} · started {when(c.createdAt)}</p>
            <p className="mt-1 text-sm text-zinc-400">{workspaces.length ? <>Workspace{workspaces.length > 1 ? "s" : ""}: {workspaces.map((w, i) => <span key={w}>{i ? ", " : ""}<Link href={`/founder/workspaces/${w}`} className={link}>{workspaceLabel(w)}</Link></span>)}</> : "No V19 account with this email."}</p>
            <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              <span className={`rounded px-2 py-0.5 text-xs ${STATUS_TONE[c.status]}`}>{STATUS_TEXT[c.status]}</span>
              {c.escalation && <span className="text-amber-100">{c.escalation}</span>}
              {c.status === "escalated" && <span className="text-xs text-zinc-400">{c.answeredAt ? `You marked it answered ${when(c.answeredAt)}.` : "Not marked answered yet."}</span>}
            </p>
          </div>
          {c.lastActions.length > 0 && (
            <Card id="support-actions-heading" title="What V19 Support did last">
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-zinc-300">{c.lastActions.map((a, i) => <li key={i}>{a}</li>)}</ul>
            </Card>
          )}
          <Card id="support-transcript-heading" title={`Conversation (${c.messages.length} ${c.messages.length === 1 ? "message" : "messages"})`}>
            {c.messages.length === 0 ? <p className="mt-3 text-sm text-zinc-400">No messages were stored.</p> : (
              <ol className="mt-3 space-y-3">{c.messages.map((m, i) => (
                <li key={i} className={`rounded-xl border p-3 text-sm ${m.from === "customer" ? "border-white/8 bg-white/[0.02]" : "border-emerald-400/15 bg-emerald-400/[0.04]"}`}>
                  <p className="text-xs text-zinc-500">{m.from === "customer" ? "Customer" : "V19 Support (AI)"} · {when(m.at)}{m.topic ? ` · ${m.topic}` : ""}</p>
                  <p className="mt-1 whitespace-pre-wrap break-words text-zinc-200">{m.text}</p>
                </li>
              ))}</ol>
            )}
            {c.aiReworded > 0 && <p className="mt-3 text-xs text-zinc-500">The AI model reworded {c.aiReworded} of these replies; each was checked to keep the facts V19 Support&apos;s rules required.</p>}
          </Card>
        </>
      )}
    </div>
  );
}
