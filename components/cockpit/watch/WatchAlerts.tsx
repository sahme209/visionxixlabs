"use client";

import { useState } from "react";
import { durationWords, failureWords } from "@/lib/watch/watchOutages";

export type AlertsView = { email: boolean; slack: string | null; webhook: string | null; afterFailures: number };
export type Outage = { id: string; serviceId: string; serviceName: string; checkId: string; checkName: string; startedAt: string; resolvedAt: string | null; failure: string | null; statusCode: number | null; failedRuns: number; delivered: string[]; closedBy: string | null };

const input = "mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100";
const ERRORS: Record<string, string> = {
  forbidden_role: "Your role can't change Watch.",
  invalid_slack_url: "That isn't a Slack incoming webhook address (https://hooks.slack.com/services/...).",
  invalid_webhook_url: "Use a public https address for the webhook.",
  invalid_after_failures: "Choose between 1 and 5 failed runs.",
  no_destination: "Turn on email or add Slack or a webhook first.",
};

async function call(json: Record<string, unknown>) {
  const res = await fetch("/api/control/watch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(json) }).catch(() => null);
  const body = res ? ((await res.json().catch(() => null)) as { ok?: boolean; error?: string; webhookSecret?: string; delivered?: string[] } | null) : null;
  return res?.ok && body?.ok ? { ok: true as const, body } : { ok: false as const, error: ERRORS[body?.error ?? ""] ?? "That didn't work. Try again." };
}

/** "email to 2 people, Slack" from the stored delivery marks; failures are said, never hidden. */
export function toldWords(delivered: readonly string[], recovered: boolean): string {
  const mine = delivered.filter((d) => d.startsWith("resolved:") === recovered).map((d) => d.replace(/^resolved:/, ""));
  if (!mine.length) return "nobody (no destination was set)";
  return mine.map((d) => {
    if (d === "muted") return "nobody (alerts were muted)";
    if (d === "failed") return "nobody (sending failed)";
    const [kind, rest] = d.split(":");
    if (d === "email:0") return "nobody by email (no owner or admin has a verified address)";
    if (kind === "email") { const [ok, of] = (rest ?? "0").split("/"); return of ? `email to ${ok} of ${of} people` : `email to ${ok} ${ok === "1" ? "person" : "people"}`; }
    const name = kind === "slack" ? "Slack" : "the webhook";
    return rest === "failed" ? `${name} (failed)` : name;
  }).join(", ");
}

function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** Mute a service's outage alerts for planned work. Outages are still recorded. */
export function MuteControl({ serviceId, mutedUntil, onChanged }: { serviceId: string; mutedUntil: string | null; onChanged: (message?: string) => void }) {
  const [busy, setBusy] = useState(false);
  async function mute(minutes: number) {
    setBusy(true);
    const r = await call({ action: "mute_service", serviceId, minutes });
    setBusy(false);
    onChanged(r.ok ? (minutes ? "Alerts muted. Outages are still recorded." : "Alerts are back on.") : r.error);
  }
  if (mutedUntil) return <span className="flex items-center gap-2 text-zinc-300">Alerts muted until {when(mutedUntil)}<button type="button" disabled={busy} onClick={() => void mute(0)} className="underline">Turn back on</button></span>;
  return (
    <label className="flex items-center gap-1.5">Mute alerts
      <select aria-label="Mute alerts for" disabled={busy} value="" onChange={(e) => { if (e.target.value) void mute(Number(e.target.value)); }} className="rounded-md border border-white/10 bg-black px-1.5 py-0.5 text-xs text-zinc-200">
        <option value="">for…</option><option value="60">1 hour</option><option value="240">4 hours</option><option value="1440">1 day</option>
      </select>
    </label>
  );
}

/** Where outage alerts go, and the outages of the last 30 days with how long each lasted and who was told. */
export function WatchAlerts({ alerts, outages, ...rest }: { alerts: AlertsView | null; outages: Outage[] | null; canManage: boolean; now: number; onChanged: (message?: string) => void }) {
  if (!alerts || !outages) {
    return (
      <section className="mt-8" aria-labelledby="watch-alerts-heading">
        <h2 id="watch-alerts-heading" className="text-lg font-medium">Alerts and outages</h2>
        <p role="status" className="mt-1 max-w-2xl text-[13px] leading-5 text-zinc-300">Alerts and outages could not be loaded just now, so none are shown. Checks and verdicts above are not affected.</p>
      </section>
    );
  }
  return <LoadedAlerts alerts={alerts} outages={outages} {...rest} />;
}

function LoadedAlerts({ alerts, outages, canManage, now, onChanged }: { alerts: AlertsView; outages: Outage[]; canManage: boolean; now: number; onChanged: (message?: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [email, setEmail] = useState(alerts.email);
  const [slackUrl, setSlackUrl] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [removeSlack, setRemoveSlack] = useState(false);
  const [removeWebhook, setRemoveWebhook] = useState(false);
  const [afterFailures, setAfterFailures] = useState(alerts.afterFailures);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [tested, setTested] = useState<string | null>(null);

  async function save() {
    setBusy(true); setError(null);
    const r = await call({ action: "save_alerts", email, afterFailures, ...(removeSlack ? { slackUrl: "" } : slackUrl.trim() ? { slackUrl } : {}), ...(removeWebhook ? { webhookUrl: "" } : webhookUrl.trim() ? { webhookUrl } : {}) });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setSecret(r.body.webhookSecret ?? null);
    setEditing(false); setSlackUrl(""); setWebhookUrl(""); setRemoveSlack(false); setRemoveWebhook(false);
    onChanged("Alerts saved.");
  }
  async function test() {
    setBusy(true); setTested(null);
    const r = await call({ action: "test_alert" });
    setBusy(false);
    setTested(r.ok ? `Test sent to ${toldWords(r.body.delivered ?? [], false)}.` : r.error);
  }
  const going = [alerts.email ? "email to owners and admins" : null, alerts.slack ? `Slack (${alerts.slack})` : null, alerts.webhook ? `a signed webhook (${alerts.webhook})` : null].filter(Boolean);
  return (
    <section className="mt-8" aria-labelledby="watch-alerts-heading">
      <h2 id="watch-alerts-heading" className="text-lg font-medium">Alerts and outages</h2>
      <p className="mt-1 max-w-2xl text-[13px] leading-5 text-zinc-400">When a check fails {alerts.afterFailures} {alerts.afterFailures === 1 ? "run" : "runs in a row"}, at any time, Watch says so once and again when it passes. {going.length ? <>Alerts go to {going.join(", ")}.</> : <span className="text-zinc-200">No destination is set, so outages are only recorded here.</span>} Workspace webhooks get <span className="font-mono">watch.check_down</span> and <span className="font-mono">watch.check_recovered</span> too.</p>
      {canManage && !editing && <div className="mt-3 flex flex-wrap items-center gap-3 text-xs"><button type="button" onClick={() => { setEditing(true); setEmail(alerts.email); setAfterFailures(alerts.afterFailures); }} className="cockpit-btn cockpit-btn-sm">Change alerts</button><button type="button" disabled={busy} onClick={() => void test()} className="underline text-zinc-400">Send a test</button>{tested && <span role="status" className="text-zinc-200">{tested}</span>}</div>}
      {secret && <p role="status" className="mt-3 rounded-md border border-white/10 px-3 py-2 text-xs text-zinc-200">Webhook signing secret, shown once: <code className="break-all font-mono">{secret}</code>. Each call carries <span className="font-mono">X-V19-Timestamp</span> and <span className="font-mono">X-V19-Signature: sha256=HMAC(secret, timestamp.body)</span>.</p>}
      {editing && (
        <div className="mt-3 grid gap-3 rounded-lg border border-white/10 p-3 sm:grid-cols-2">
          <label className="flex items-center gap-2 text-xs text-zinc-300 sm:col-span-2"><input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} />Email the workspace&apos;s owners and admins</label>
          <label className="text-xs text-zinc-400">Slack incoming webhook{alerts.slack ? ` (saved: ${alerts.slack})` : ""}<input value={slackUrl} disabled={removeSlack} onChange={(e) => setSlackUrl(e.target.value)} className={input} placeholder={alerts.slack ? "Leave empty to keep it" : "https://hooks.slack.com/services/..."} autoComplete="off" />
            {alerts.slack && <span className="mt-1 flex items-center gap-1.5 text-zinc-300"><input type="checkbox" checked={removeSlack} onChange={(e) => setRemoveSlack(e.target.checked)} />Remove it</span>}</label>
          <label className="text-xs text-zinc-400">Signed webhook{alerts.webhook ? ` (saved: ${alerts.webhook})` : ""}<input value={webhookUrl} disabled={removeWebhook} onChange={(e) => setWebhookUrl(e.target.value)} className={input} placeholder={alerts.webhook ? "Leave empty to keep it" : "https://example.com/hooks/watch"} autoComplete="off" />
            {alerts.webhook && <span className="mt-1 flex items-center gap-1.5 text-zinc-300"><input type="checkbox" checked={removeWebhook} onChange={(e) => setRemoveWebhook(e.target.checked)} />Remove it</span>}</label>
          <label className="text-xs text-zinc-400">A check is down after
            <select value={afterFailures} onChange={(e) => setAfterFailures(Number(e.target.value))} className={input}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} failed {n === 1 ? "run" : "runs in a row"}</option>)}</select></label>
          <p className="self-end text-xs text-zinc-500">Addresses are stored sealed and never shown again. One failed run can be a blip between V19 and your service; two in a row is the default.</p>
          <div className="flex items-center gap-3 sm:col-span-2">
            <button type="button" disabled={busy} onClick={() => void save()} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm disabled:opacity-60">{busy ? "Saving…" : "Save alerts"}</button>
            <button type="button" onClick={() => { setEditing(false); setError(null); }} className="cockpit-btn cockpit-btn-sm">Cancel</button>
            {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
          </div>
        </div>
      )}
      {outages.length === 0 ? <p className="mt-4 text-sm text-zinc-400">No outages in the last 30 days.</p> : (
        <ol className="mt-4 border-l border-white/10 pl-4 text-sm" aria-label="Outages, newest first">
          {outages.map((o) => {
            const open = !o.resolvedAt;
            const lasted = durationWords((o.resolvedAt ? new Date(o.resolvedAt).getTime() : now) - new Date(o.startedAt).getTime());
            return (
              <li key={o.id} className="relative pb-3">
                <span aria-hidden className={`absolute -left-[21px] top-1.5 h-2 w-2 rounded-full ${open ? "bg-rose-400" : "bg-zinc-400"}`} />
                <p className="text-zinc-100"><a href={`#watch-${o.serviceId}`} className="hover:underline">{o.serviceName} · {o.checkName}</a>{" "}{open ? <span className="text-rose-300">down for {lasted}</span> : <span className="text-zinc-300">{o.closedBy === "check_removed" ? `closed after ${lasted} (the check was removed or paused)` : `down for ${lasted}`}</span>} <span className="text-xs text-zinc-500">from {when(o.startedAt)}</span></p>
                <p className="text-xs text-zinc-400">Because {failureWords(o.failure, o.statusCode)}. Told: {toldWords(o.delivered, false)}{o.resolvedAt && o.closedBy !== "check_removed" ? `; on recovery: ${toldWords(o.delivered, true)}` : ""}.</p>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
