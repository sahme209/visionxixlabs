"use client";
import Link from "next/link";
import { useState } from "react";
import type { ChannelId, ChannelInfo } from "@/lib/founder/marketing/channels";
import { X_MONTHLY_CAP_CENTS } from "@/lib/founder/marketing/channels";
import type { MarketingState, QueueItem } from "@/lib/founder/marketing/queue";
import type { HnPicksState } from "@/lib/founder/marketing/hnPicks";
import { OWNER_LABEL, type RecurringJob, type WorkOwner } from "@/lib/founder/recurringWork";
import { BTN_PRIMARY, BTN_SECONDARY } from "./buttons";

export interface ChannelView extends ChannelInfo {
  connected: boolean;
  source: "env" | "console" | null;
  fields: Array<{ key: string; label: string; secret: boolean; env: string }>;
  /** X and LinkedIn: the app is saved here, then the founder signs in with Connect. */
  oauth?: boolean;
  state?: "connected" | "needs_connect" | "none";
  tokenExpiresAt?: string | null;
  renews?: boolean;
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WRITER: Record<QueueItem["writer"], string> = { template: "Written from V19's records", "v19-ai": "Written by V19 AI", founder: "Edited by you" };
const STATUS: Record<QueueItem["status"], { label: string; dot: string }> = {
  draft: { label: "Draft", dot: "bg-zinc-400" }, approved: { label: "Approved", dot: "bg-white" }, publishing: { label: "Sending", dot: "bg-zinc-300" },
  published: { label: "Posted", dot: "bg-emerald-400" }, failed: { label: "Refused by the channel", dot: "bg-rose-400" },
  unknown: { label: "Outcome unknown", dot: "bg-rose-400" }, skipped: { label: "Skipped", dot: "bg-zinc-600" },
};
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York", timeZoneName: "short" });
const card = "rounded-2xl border border-white/8 bg-[#0f0f0f] p-5";

/**
 * Marketing autopilot: V19 writes and sends its own posts on a schedule through each channel's
 * official API. The founder can read every post before it goes out, edit, approve or skip it, and
 * connect channels. `version` -1 means the queue could not be read (changes are then off).
 */
export function MarketingAutopilot(props: {
  state: MarketingState; version: number; channels: ChannelView[]; preview: { slot: string; posts: QueueItem[] } | null;
  xPostsThisMonth: number; encryption: boolean; jobs: Record<WorkOwner, RecurringJob[]>; nowIso: string;
  oauthResult?: { tone: "ok" | "error"; text: string } | null;
  hnPicks?: HnPicksState | null;
}) {
  const [state, setState] = useState(props.state);
  const [version, setVersion] = useState(props.version);
  const [channels, setChannels] = useState(props.channels);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(props.oauthResult ?? null);
  const canEdit = version >= 0;

  async function put(body: object, key: string): Promise<Record<string, unknown> | null> {
    setBusy(key); setMsg(null);
    try {
      const res = await fetch("/api/founder/marketing", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) return json.data;
      setMsg({ tone: "error", text: json?.detail ?? (res.status === 409 ? "The queue changed in another tab. Reload to see the latest." : json?.error === "invalid" ? "Those keys don't look right. Check each field." : json?.error === "encryption_off" ? "Keys can't be stored until FIELD_ENCRYPTION_KEY is set." : "That could not be saved. Nothing changed; try again.") });
    } catch { setMsg({ tone: "error", text: "That could not be saved. Nothing changed; try again." }); }
    finally { setBusy(null); }
    return null;
  }
  async function act(body: object, key: string) {
    const d = await put({ ...body, expectedVersion: version }, key);
    if (d) { setState(d.state as MarketingState); setVersion(d.version as number); }
  }

  const s = state.settings;
  const open = state.items.filter((i) => i.status === "draft" || i.status === "approved" || i.status === "publishing").sort((a, b) => a.slot.localeCompare(b.slot));
  const done = state.items.filter((i) => !open.includes(i)).sort((a, b) => b.slot.localeCompare(a.slot)).slice(0, 30);
  const connected = channels.filter((c) => c.connected);

  return (
    <div className="max-w-4xl space-y-5 pb-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Marketing autopilot</h1>
        <p className="mt-1 max-w-3xl text-sm text-zinc-400">V19 writes its own posts from its records (the product cards, the changelog, the films and reviewed article outlines), V19 AI rewords them for free, and each channel&apos;s official API sends them on schedule. Every post is checked first: no SOC 2 or SLA claims, no invented customers or numbers, never Optum, UnitedHealth or Change Healthcare. A post that fails a check waits for you.</p>
      </div>
      {msg && <p role={msg.tone === "error" ? "alert" : "status"} className={`text-sm ${msg.tone === "error" ? "text-rose-300" : "text-emerald-300"}`}>{msg.text}</p>}
      {!canEdit && <p role="status" className="text-sm text-zinc-300">The queue could not be read right now, so changes are off. Nothing is shown rather than a guess.</p>}

      <section aria-labelledby="mk-status" className={card}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="mk-status" className="text-base font-medium text-zinc-50">{s.paused ? "Paused" : connected.length === 0 ? "Waiting for a connected channel" : `Posting to ${connected.map((c) => c.label).join(", ")}`}</h2>
            <p className="mt-1 text-sm text-zinc-400">
              {DAYS.filter((_, i) => s.rule.days.includes(i)).join(", ") || "No days"} at {String(s.rule.hour % 12 || 12)}:{String(s.rule.minute).padStart(2, "0")} {s.rule.hour < 12 ? "AM" : "PM"} New York time · DEV articles on {DAYS[s.articleDay]}s · {s.mode === "auto" ? "Clean posts go out on their own" : "Every post waits for your approval"}
            </p>
            {props.preview && <p className="mt-1 text-xs text-zinc-500">Next slot: {when(props.preview.slot)}. Drafts appear here up to 36 hours before.</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {canEdit && <button type="button" className={BTN_SECONDARY} disabled={busy !== null} onClick={() => act({ kind: "settings", settings: { paused: !s.paused } }, "pause")}>{busy === "pause" ? "Saving…" : s.paused ? "Resume" : "Pause"}</button>}
            {canEdit && <button type="button" className={BTN_PRIMARY} disabled={busy !== null || s.paused || connected.length === 0} onClick={async () => { const d = await put({ kind: "run" }, "run"); if (d) { setMsg({ tone: "ok", text: runText(d.report as Record<string, number>) }); window.location.reload(); } }}>{busy === "run" ? "Running…" : "Run now"}</button>}
          </div>
        </div>
      </section>

      <section aria-labelledby="mk-queue" className={card}>
        <h2 id="mk-queue" className="text-base font-medium text-zinc-50">Coming up ({open.length})</h2>
        {open.length === 0 ? (
          props.preview && props.preview.posts.length > 0 ? (
            <>
              <p className="mt-1 text-sm text-zinc-400">Nothing is queued yet{connected.length === 0 ? " because no channel is connected" : ""}. This is what the next slot would post:</p>
              <ul className="mt-3 space-y-3">{props.preview.posts.map((p) => <li key={p.id}><PostCard item={p} preview /></li>)}</ul>
            </>
          ) : <p className="mt-1 text-sm text-zinc-400">Nothing is queued.</p>
        ) : (
          <ul className="mt-3 space-y-3">{open.map((p) => (
            <li key={p.id}><PostCard item={p} busy={busy} canEdit={canEdit} onAct={(body, key) => act(body, key)} /></li>
          ))}</ul>
        )}
      </section>

      <section aria-labelledby="mk-channels" className={card}>
        <h2 id="mk-channels" className="text-base font-medium text-zinc-50">Channels</h2>
        <p className="mt-1 text-xs text-zinc-500">Keys are encrypted when saved and never shown again. X is text-only posts without links, capped at ${(X_MONTHLY_CAP_CENTS / 100).toFixed(0)} a month ({props.xPostsThisMonth} sent this month).</p>
        <ul className="mt-3 divide-y divide-white/[0.06]">{channels.map((c) => (
          <li key={c.id} className="py-3">
            <ChannelRow c={c} on={s.channels[c.id]} busy={busy} canEdit={canEdit} encryption={props.encryption}
              onToggle={() => act({ kind: "settings", settings: { channels: { [c.id]: !s.channels[c.id] } } }, `toggle-${c.id}`)}
              onSave={async (values) => { const d = await put({ kind: "keys", channel: c.id, values }, `keys-${c.id}`); if (d) { setChannels((cur) => cur.map((x) => (x.id === c.id ? { ...x, connected: values !== null && !x.oauth, state: values ? (x.oauth ? "needs_connect" : "connected") : "none", tokenExpiresAt: null, source: values ? "console" : null } : x))); setMsg({ tone: "ok", text: values ? (c.oauth ? `${c.label} app saved. Press Connect ${c.label} to sign in.` : `${c.label} connected.`) : `${c.label} disconnected.` }); } }} />
          </li>
        ))}</ul>
      </section>

      <Schedule state={state} busy={busy} canEdit={canEdit} onSave={(settings) => act({ kind: "settings", settings }, "schedule")} />

      <section aria-labelledby="mk-history" className={card}>
        <h2 id="mk-history" className="text-base font-medium text-zinc-50">History</h2>
        {done.length === 0 ? <p className="mt-1 text-sm text-zinc-400">Nothing has been posted by the autopilot yet.</p> : (
          <ul className="mt-3 divide-y divide-white/[0.06] text-sm">{done.map((p) => (
            <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
              <span className="min-w-0 text-zinc-300"><span className="text-zinc-100">{channelLabel(p.channel)}</span> · {p.title ?? p.text.split("\n")[0].slice(0, 70)} · <span className="text-zinc-500">{when(p.slot)}</span></span>
              <span className="flex items-center gap-1.5 text-xs text-zinc-300"><span aria-hidden className={`h-1.5 w-1.5 rounded-full ${STATUS[p.status].dot}`} />{p.result?.url ? <a href={p.result.url} target="_blank" rel="noreferrer" className="underline decoration-white/20 underline-offset-4 hover:decoration-white/60">{STATUS[p.status].label}</a> : STATUS[p.status].label}{p.result?.error && <span className="text-zinc-500">· {p.result.error}</span>}</span>
            </li>
          ))}</ul>
        )}
      </section>

      <section aria-labelledby="mk-hn" className={card}>
        <h2 id="mk-hn" className="text-base font-medium text-zinc-50">Hacker News threads worth joining</h2>
        <p className="mt-1 text-xs text-zinc-500">Picked each weekday from 7 AM ET by V19 from the free HN search. V19 never posts on Hacker News; comment yourself only where you have something useful to add.</p>
        {!props.hnPicks?.picks.length ? (
          <p className="mt-3 text-sm text-zinc-400">{props.hnPicks?.generatedAt ? "No on-topic threads in the last 36 hours." : "The first picks appear after the next weekday run."}</p>
        ) : (
          <ol className="mt-3 space-y-2 text-sm">{props.hnPicks.picks.map((p) => (
            <li key={p.id}><a href={p.hnUrl} target="_blank" rel="noreferrer" className="text-zinc-100 underline decoration-white/20 underline-offset-4 hover:decoration-white/60">{p.title}</a> <span className="text-xs text-zinc-500">· {p.points} points · {p.comments} comments · {p.ageHours}h old</span><p className="text-xs text-zinc-400">{p.angle}</p></li>
          ))}</ol>
        )}
      </section>

      <section aria-labelledby="mk-recurring" className={card}>
        <h2 id="mk-recurring" className="text-base font-medium text-zinc-50">Who runs the recurring work</h2>
        <p className="mt-1 text-xs text-zinc-500">Every repeating job across the company. Mechanical jobs move to V19 so they cost nothing and keep running without Claude; Claude stays for building.</p>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">{(["v19", "v19_soon", "claude", "person"] as WorkOwner[]).map((o) => (
          <div key={o}>
            <h3 className="text-xs uppercase tracking-[0.12em] text-zinc-500">{OWNER_LABEL[o]} ({props.jobs[o].length})</h3>
            <ul className="mt-1.5 space-y-1.5 text-sm">{props.jobs[o].map((j) => (
              <li key={j.id}><span className="text-zinc-100">{j.href ? <Link href={j.href} className="underline decoration-white/20 underline-offset-4 hover:decoration-white/60">{j.job}</Link> : j.job}</span> <span className="text-xs text-zinc-500">· {j.cadence}</span><p className="text-xs text-zinc-400">{j.how}</p></li>
            ))}</ul>
          </div>
        ))}</div>
      </section>
    </div>
  );
}

function runText(r: Record<string, number>): string {
  return `Done: ${r.drafted ?? 0} drafted, ${r.sent ?? 0} posted, ${r.failed ?? 0} not posted, ${r.rewritten ?? 0} rewritten by V19 AI.`;
}
function channelLabel(c: ChannelId): string { return { linkedin: "LinkedIn", x: "X", instagram: "Instagram", devto: "DEV" }[c]; }

function PostCard({ item, preview, busy, canEdit, onAct }: { item: QueueItem; preview?: boolean; busy?: string | null; canEdit?: boolean; onAct?: (body: object, key: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(item.text);
  const [title, setTitle] = useState(item.title ?? "");
  const st = STATUS[item.status];
  const blocking = item.issues.filter((i) => !i.startsWith("This month's"));
  return (
    <article className="rounded-xl border border-white/8 bg-black/30 p-4">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-400">
        <span className="font-medium text-zinc-100">{channelLabel(item.channel)}</span><span aria-hidden>·</span><span>{when(item.slot)}</span><span aria-hidden>·</span>
        {preview ? <span>Preview</span> : <span className="flex items-center gap-1.5"><span aria-hidden className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />{st.label}</span>}
        <span aria-hidden>·</span><span>{WRITER[item.writer]}{item.aiPending && !preview ? "; V19 AI rewrite pending" : ""}</span>
      </p>
      {editing ? (
        <div className="mt-2 space-y-2">
          {item.channel === "devto" && <input aria-label="Article title" value={title} onChange={(e) => setTitle(e.target.value)} className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-sm text-zinc-100" />}
          <textarea aria-label="Post text" value={text} onChange={(e) => setText(e.target.value)} rows={item.channel === "devto" ? 14 : 6} className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-sm text-zinc-100" />
        </div>
      ) : (
        <div className="mt-2 flex gap-3">
          <div className="min-w-0 flex-1">
            {item.title && <p className="text-sm font-medium text-zinc-50">{item.title}</p>}
            <p className={`whitespace-pre-wrap text-sm text-zinc-300 ${item.channel === "devto" ? "line-clamp-6" : ""}`}>{item.text}</p>
          </div>
          {item.imageUrl && item.channel !== "x" && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={item.imageUrl} alt="The product card that goes with this post (sample data)" className="hidden h-24 w-auto shrink-0 rounded-md border border-white/10 sm:block" />
          )}
        </div>
      )}
      {item.issues.length > 0 && <ul className="mt-2 space-y-0.5 text-xs text-rose-300">{item.issues.map((i) => <li key={i}>{i}</li>)}</ul>}
      {!preview && canEdit && onAct && (item.status === "draft" || item.status === "approved") && (
        <div className="mt-3 flex flex-wrap gap-2">
          {editing ? (
            <>
              <button type="button" className={BTN_PRIMARY} disabled={busy !== null || !text.trim()} onClick={() => { onAct({ kind: "edit", id: item.id, text, ...(item.channel === "devto" ? { title } : {}) }, `edit-${item.id}`); setEditing(false); }}>Save</button>
              <button type="button" className={BTN_SECONDARY} onClick={() => { setEditing(false); setText(item.text); setTitle(item.title ?? ""); }}>Cancel</button>
            </>
          ) : (
            <>
              {item.status === "draft" && <button type="button" className={BTN_PRIMARY} disabled={busy !== null || blocking.length > 0} onClick={() => onAct({ kind: "approve", id: item.id }, `approve-${item.id}`)}>{busy === `approve-${item.id}` ? "Saving…" : "Approve"}</button>}
              <button type="button" className={BTN_SECONDARY} disabled={busy !== null} onClick={() => setEditing(true)}>Edit</button>
              <button type="button" className={BTN_SECONDARY} disabled={busy !== null} onClick={() => onAct({ kind: "skip", id: item.id }, `skip-${item.id}`)}>Skip</button>
            </>
          )}
        </div>
      )}
    </article>
  );
}

/** "Connected", "Connected until Feb 4" (tokens that don't renew), "App saved, press Connect" or "Not connected". */
export function channelStatusText(c: Pick<ChannelView, "connected" | "source" | "oauth" | "state" | "tokenExpiresAt" | "renews">): string {
  if (c.source === "env" && c.connected) return "Connected (environment)";
  if (c.oauth && c.state === "needs_connect") return c.tokenExpiresAt ? "Sign-in expired, press Reconnect" : "App saved, press Connect";
  if (!c.connected) return "Not connected";
  if (c.oauth && c.tokenExpiresAt && !c.renews) return `Connected until ${new Date(c.tokenExpiresAt).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" })}, then press Reconnect`;
  return "Connected";
}

function ChannelRow({ c, on, busy, canEdit, encryption, onToggle, onSave }: { c: ChannelView; on: boolean; busy: string | null; canEdit: boolean; encryption: boolean; onToggle: () => void; onSave: (values: Record<string, string> | null) => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-zinc-100">{c.label} <span className="text-xs text-zinc-500">· {channelStatusText(c)}{c.costCentsPerPost ? ` · about ${c.costCentsPerPost} cents a post` : " · free"}</span></p>
        {canEdit && <label className="flex items-center gap-2 text-xs text-zinc-300"><input type="checkbox" checked={on} disabled={busy !== null} onChange={onToggle} /> Post here</label>}
      </div>
      {c.oauth && c.source !== "env" && c.state !== "none" && canEdit && (
        <a href={`/api/founder/marketing/oauth/${c.id}/start`} className={`${c.state === "needs_connect" ? BTN_PRIMARY : BTN_SECONDARY} mt-2 inline-flex`}>{c.state === "needs_connect" ? `Connect ${c.label}` : `Reconnect ${c.label}`}</a>
      )}
      <details className="mt-1">
        <summary className="cursor-pointer text-xs text-zinc-400 hover:text-zinc-200">{c.connected || c.state === "needs_connect" ? (c.oauth ? "Replace or remove the app" : "Replace or remove keys") : "How to connect"}</summary>
        <p className="mt-2 text-xs text-zinc-400">{c.connectHint}</p>
        {!encryption ? <p className="mt-2 text-xs text-zinc-400">Keys can be stored here once FIELD_ENCRYPTION_KEY is set; until then use the environment variables {c.fields.map((f) => f.env).join(", ")}.</p> : (
          <form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); onSave(values); setValues({}); }}>
            {c.fields.map((f) => (
              <label key={f.key} className="text-xs text-zinc-400">{f.label}
                <input type={f.secret ? "password" : "text"} autoComplete="off" required value={values[f.key] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))} className="mt-1 w-full rounded-lg border border-white/10 bg-black/40 px-3 py-1.5 text-sm text-zinc-100" />
              </label>
            ))}
            <div className="flex gap-2 sm:col-span-2">
              <button type="submit" className={BTN_PRIMARY} disabled={busy !== null || !canEdit}>{busy === `keys-${c.id}` ? "Saving…" : "Save keys"}</button>
              {(c.connected || c.state === "needs_connect") && c.source === "console" && <button type="button" className={BTN_SECONDARY} disabled={busy !== null} onClick={() => onSave(null)}>{c.oauth ? "Remove app" : "Remove keys"}</button>}
            </div>
          </form>
        )}
      </details>
    </div>
  );
}

function Schedule({ state, busy, canEdit, onSave }: { state: MarketingState; busy: string | null; canEdit: boolean; onSave: (s: object) => void }) {
  const s = state.settings;
  const [days, setDays] = useState<number[]>([...s.rule.days]);
  const [time, setTime] = useState(`${String(s.rule.hour).padStart(2, "0")}:${String(s.rule.minute).padStart(2, "0")}`);
  const [mode, setMode] = useState(s.mode);
  const [articleDay, setArticleDay] = useState(s.articleDay);
  return (
    <section aria-labelledby="mk-schedule" className={card}>
      <h2 id="mk-schedule" className="text-base font-medium text-zinc-50">Schedule</h2>
      <form className="mt-3 space-y-3 text-sm" onSubmit={(e) => { e.preventDefault(); const [h, m] = time.split(":").map(Number); onSave({ days, hour: h, minute: m, mode, articleDay }); }}>
        <fieldset className="flex flex-wrap gap-3"><legend className="mb-1 text-xs text-zinc-400">Days (New York time)</legend>{DAYS.map((d, i) => (
          <label key={d} className="flex items-center gap-1.5 text-zinc-300"><input type="checkbox" checked={days.includes(i)} onChange={() => setDays((cur) => (cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i]))} />{d}</label>
        ))}</fieldset>
        <div className="flex flex-wrap items-end gap-4">
          <label className="text-xs text-zinc-400">Time<input type="time" value={time} onChange={(e) => setTime(e.target.value)} className="mt-1 block rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-sm text-zinc-100" /></label>
          <label className="text-xs text-zinc-400">DEV article day<select value={articleDay} onChange={(e) => setArticleDay(Number(e.target.value))} className="mt-1 block rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-sm text-zinc-100">{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></label>
          <label className="text-xs text-zinc-400">Posting<select value={mode} onChange={(e) => setMode(e.target.value as "auto" | "review")} className="mt-1 block rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-sm text-zinc-100"><option value="auto">Clean posts go out on their own</option><option value="review">Wait for my approval</option></select></label>
        </div>
        <button type="submit" className={BTN_PRIMARY} disabled={busy !== null || !canEdit}>{busy === "schedule" ? "Saving…" : "Save schedule"}</button>
      </form>
    </section>
  );
}
