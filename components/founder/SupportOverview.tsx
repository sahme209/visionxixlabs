import Link from "next/link";
import { workspaceLabel } from "@/lib/founder/business";
import { supportInbox } from "@/lib/founder/supportInbox";
import { SupportInbox } from "./SupportInbox";
import { formatDuration, STATUS_TEXT, supportBrief, supportFlow, type Conversation, type ConversationStatus, type CountRow, type SupportOverview } from "@/lib/founder/supportOverview";
import { AutoRefresh } from "./AutoRefresh";

const STATUS_TONE: Record<ConversationStatus, string> = {
  resolved: "bg-emerald-400/15 text-emerald-200", needs_info: "bg-sky-400/15 text-sky-100", awaiting_confirmation: "bg-sky-400/15 text-sky-100",
  escalated: "border border-white/12 text-zinc-100", ignored: "bg-white/5 text-zinc-400",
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

/** Each row as a bar, so the biggest topic is visible at a glance; the number passed to you sits beside it. */
function Meters({ caption, rows }: { caption: string; rows: CountRow[] }) {
  if (!rows.length) return <p className="mt-3 text-sm text-zinc-400">Nothing yet.</p>;
  const max = Math.max(...rows.map((r) => r.conversations), 1);
  return (
    <ul aria-label={caption} className="mt-3 space-y-2">{rows.map((r) => (
      <li key={r.label} className="text-sm">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-zinc-200">{r.label}</span>
          {r.passedToYou > 0 && <span className="text-[11px] text-zinc-400">{r.passedToYou} passed to you</span>}
          <span className="ml-auto tabular-nums text-zinc-300">{r.conversations}</span>
        </div>
        <div className="mt-1 h-1.5 rounded-full bg-white/[0.05]" aria-hidden="true"><div className="h-full rounded-full bg-zinc-300/70" style={{ width: `${Math.max(4, (r.conversations / max) * 100)}%` }} /></div>
      </li>
    ))}</ul>
  );
}

const FLOW_TONE: Record<string, string> = { resolved: "bg-emerald-300/70", waiting_customer: "bg-sky-300/50", passed_answered: "bg-zinc-400/60", waiting_you: "bg-white" };

/** Where conversations ended up, as one proportional bar with its legend. */
function Flow({ o }: { o: SupportOverview }) {
  const segments = supportFlow(o);
  const total = segments.reduce((n, s) => n + s.count, 0);
  return (
    <div className="mt-4">
      {total > 0 && (
        <div className="flex h-2.5 overflow-hidden rounded-full bg-white/[0.05]" aria-hidden="true">
          {segments.filter((s) => s.count > 0).map((s) => <div key={s.key} className={FLOW_TONE[s.key]} style={{ width: `${(s.count / total) * 100}%` }} />)}
        </div>
      )}
      <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">{segments.map((s) => (
        <div key={s.key}>
          <dt className="flex items-center gap-1.5 text-xs text-zinc-400"><span className={`h-2 w-2 rounded-full ${FLOW_TONE[s.key]}`} aria-hidden="true" />{s.label}</dt>
          <dd className="mt-0.5 text-xl font-semibold tabular-nums text-zinc-50">{s.count}</dd>
        </div>
      ))}</dl>
    </div>
  );
}

const BRIEF_DOT: Record<string, string> = { act: "bg-white", watch: "bg-zinc-400", calm: "bg-emerald-300" };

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
export function SupportOverviewView({ overview: o, followUpsVersion = null, now = new Date().toISOString(), live = false }: { overview: SupportOverview | null; followUpsVersion?: number | null; now?: string; live?: boolean }) {
  return (
    <div className="space-y-5 pb-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">V19 Support</h1>
          <p className="mt-1 max-w-3xl text-sm text-zinc-400">V19 Support is the AI assistant that answers email, in-app chat and the contact form on its own. This page shows its conversations from the last 30 days. What it passed to you comes first: let V19 AI draft the reply and send it after you review it, or reply from your own email and mark it answered here or in Contact requests on <Link href="/founder/operations#contact-requests-heading" className={link}>Run the business</Link>. <Link href="/founder/support/quality" className={link}>See how close V19 AI&apos;s drafts are</Link>.</p>
        </div>
        {live && <AutoRefresh generatedAt={now} />}
      </div>
      {o === null ? (
        <p role="status" className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 text-sm text-zinc-300">Support conversations could not be read right now. Nothing is shown rather than a guess; reload to try again.</p>
      ) : (
        <>
          {(() => {
            const brief = supportBrief(o, new Date(now));
            return (
              <section aria-label="Right now" className="flex items-start gap-3 rounded-2xl border border-white/8 bg-[#0f0f0f] px-5 py-4">
                <span className={`mt-2 h-2 w-2 shrink-0 rounded-full ${BRIEF_DOT[brief.tone]}`} aria-hidden="true" />
                <div><p className="text-base font-medium text-zinc-50">{brief.title}</p><p className="mt-0.5 text-sm text-zinc-300">{brief.detail}</p></div>
              </section>
            );
          })()}
          <SupportInbox items={supportInbox(o.needsYou, new Date(now))} version={followUpsVersion} />
          <Card id="support-summary-heading" title="Where conversations ended up" intro={`${o.conversations} ${o.conversations === 1 ? "conversation" : "conversations"} in the last 30 days.${o.ignored > 0 ? ` ${o.ignored} unsolicited sales ${o.ignored === 1 ? "message was" : "messages were"} ignored and are not counted.` : ""}`}>
            <Flow o={o} />
            <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-white/[0.06] pt-4 sm:grid-cols-3 lg:grid-cols-5">
              <Stat label="Closed without you" value={o.selfResolvedPercent === null ? "No data" : `${o.selfResolvedPercent}%`} />
              <Stat label="Customers said solved" value={o.solvedRatingPercent === null ? "No ratings yet" : `${o.solvedRatingPercent}%`} />
              <Stat label="Typical first reply" value={formatDuration(o.firstReplyMedianSeconds)} />
              <Stat label="Slowest 1 in 10" value={formatDuration(o.firstReplyP90Seconds)} />
              <Stat label={"Owed an \u201cit's fixed\u201d email"} value={String(o.awaitingIncidentFix)} />
            </dl>
            <p className="mt-3 text-xs text-zinc-500">&ldquo;Closed without you&rdquo; counts finished conversations: answered by V19 Support, out of those answered plus those passed to you. Ratings come from the &ldquo;Did this solve it?&rdquo; link ({o.ratedSolved} solved, {o.ratedNotSolved} not solved); a second &ldquo;not solved&rdquo; passes the conversation to you. Reply times run from the customer&apos;s first message to the first answer; contact-form messages wait for the next 5-minute run.</p>
          </Card>
          {o.unusualActivity.length > 0 && (
            <Card id="support-unusual-heading" title="Unusual activity (last 7 days)" intro="The hourly ops watchdog compares each day with the two weeks before it and emails you at most once a day per item. It changes nothing.">
              <ul className="mt-3 divide-y divide-white/[0.06]">{o.unusualActivity.map((u, i) => (
                <li key={i} className="flex flex-wrap items-baseline gap-x-3 py-2 text-sm"><span className="text-zinc-100">{u.label}</span><span className="text-zinc-300">{u.detail}</span><span className="ml-auto text-xs text-zinc-500">{when(u.at)}</span></li>
              ))}</ul>
            </Card>
          )}
          <div className="grid gap-5 xl:grid-cols-2">
            <Card id="support-not-solved-heading" title="Answers customers said didn't help" intro="Their own words, newest first. These show where V19 Support's rules or the docs fall short.">
              {o.notSolved.length === 0 ? <p className="mt-3 text-sm text-zinc-400">No &ldquo;not solved&rdquo; ratings in the last 30 days.</p> : (
                <ul className="mt-3 divide-y divide-white/[0.06]">{o.notSolved.map((c) => (
                  <li key={c.id} className="py-2 text-sm">
                    <Link href={`/founder/support/${c.id}`} className={link}>{c.name ?? c.email}</Link>
                    <span className="ml-2 text-xs text-zinc-400">{c.topic ?? "Not classified"}</span>
                    {c.ratingComment && <p className="mt-1 break-words text-zinc-300">&ldquo;{c.ratingComment}&rdquo;</p>}
                  </li>
                ))}</ul>
              )}
            </Card>
            <Card id="support-gaps-heading" title="Docs to write next" intro="How-to questions the documentation could not answer, grouped by their main words. Writing these up lets V19 Support answer them next time.">
              {o.knowledgeGaps.length === 0 ? <p className="mt-3 text-sm text-zinc-400">Every how-to question in the last 30 days was answered from the docs.</p> : (
                <ul className="mt-3 divide-y divide-white/[0.06]">{o.knowledgeGaps.map((g) => (
                  <li key={g.topic + g.lastAt} className="py-2 text-sm">
                    <p className="flex items-baseline gap-2"><span className="text-zinc-100">{g.topic}</span><span className="text-xs text-zinc-500">{g.questions} {g.questions === 1 ? "question" : "questions"} · last {when(g.lastAt)}</span></p>
                    <ul className="mt-1 space-y-0.5 text-xs text-zinc-400">{g.examples.map((e, i) => <li key={i} className="break-words">&ldquo;{e}&rdquo;</li>)}</ul>
                  </li>
                ))}</ul>
              )}
            </Card>
          </div>
          <div className="grid gap-5 xl:grid-cols-2">
            <Card id="support-topics-heading" title="What customers asked about"><Meters caption="Topics" rows={o.byTopic} /></Card>
            <Card id="support-channels-heading" title="Where they wrote from"><Meters caption="Channels" rows={o.byChannel} /></Card>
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
export function SupportTranscript({ conversation: c, workspaces = [], followUpsVersion = null, now = new Date().toISOString() }: { conversation: Conversation | null; workspaces?: string[]; followUpsVersion?: number | null; now?: string }) {
  return (
    <div className="max-w-3xl space-y-5 pb-10">
      <Link href="/founder/support" className="text-xs text-zinc-400 hover:text-white">← V19 Support</Link>
      {c === null ? (
        <p role="status" className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 text-sm text-zinc-300">This conversation could not be read right now. Reload to try again.</p>
      ) : (
        <>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{c.name ?? c.email}</h1>
            <p className="mt-1 text-sm text-zinc-400">{c.email} · {c.topic ?? "Not classified"} · started {when(c.createdAt)}</p>
            <p className="mt-1 text-sm text-zinc-400">{workspaces.length ? <>Workspace{workspaces.length > 1 ? "s" : ""}: {workspaces.map((w, i) => <span key={w}>{i ? ", " : ""}<Link href={`/founder/workspaces/${w}`} className={link}>{workspaceLabel(w)}</Link></span>)}</> : "No V19 account with this email."}</p>
            <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              <span className={`rounded px-2 py-0.5 text-xs ${STATUS_TONE[c.status]}`}>{STATUS_TEXT[c.status]}</span>
              {c.escalation && <span className="text-zinc-100">{c.escalation}</span>}
              {c.status === "escalated" && <span className="text-xs text-zinc-400">{c.answeredAt ? `You marked it answered ${when(c.answeredAt)}.` : "Not marked answered yet."}</span>}
              {c.rating && <span className={`rounded px-2 py-0.5 text-xs ${c.rating === "solved" ? "border border-white/12 text-emerald-200" : "border border-white/12 text-zinc-100"}`}>Customer rated: {c.rating === "solved" ? "solved" : "not solved"}</span>}
              {c.awaitingIncidentFix && <span className="text-xs text-zinc-400">Will get an &ldquo;it&apos;s fixed&rdquo; email when the problem clears.</span>}
            </p>
          </div>
          {c.waitingOnYou && <SupportInbox items={supportInbox([c], new Date(now))} version={followUpsVersion} showOpen={false} />}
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
