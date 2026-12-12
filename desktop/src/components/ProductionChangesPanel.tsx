/**
 * The Changes tab: the same production-change review as the cockpit's Changes page.
 * Changes seen in cloud audit logs that no V19 deploy or governed change explains are listed first,
 * and owners and admins record what they found. A reviewed change stays unexplained in the record and
 * in the count; the server rechecks the role and writes the audit entry (lib/changes/changesHttp.ts).
 * Setting up watches (cloud templates, account tags) stays in the cockpit, linked from here.
 */
import { CraftEmpty } from "./CraftEmpty";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { desktopClient, type ObservedChangeView, type ProductionChangesData } from "../lib/desktopClient";
import { openCockpitPage } from "../lib/cockpitLinks";
import { PageTabPanel, PageTabs } from "./PageTabs";
import { BlastField } from "./BlastField";
import { FlagsSection } from "./FlagsSection";
import { GroundTruth } from "./GroundTruth";
import { ChangesLookBack } from "./ChangesLookBack";
import { ACKNOWLEDGE_NOTE_MIN, CHANGE_PROVIDER_LABEL, GOVERNED_CHANGE_STATUS_LABEL, changesErrorText, needsReview } from "../../../lib/changes/changesShared";
import { changeKindLabel } from "../lib/releaseLabels";
import { refusalText } from "../../../lib/changes/blastField";

export type ProductionChangesSection = Section;
type Section = "review" | "seen" | "governed" | "flags" | "watches" | "lookback";
const RISK_TONE: Record<string, "red" | "amber" | undefined> = { critical: "red", high: "amber" };
const when = (iso: string) => new Date(iso).toLocaleString();

export function ProductionChangesPanel({ active, revision, header, onReviewCount, sectionRequest }: {
  active: boolean;
  revision?: unknown;
  /** The page heading, rendered above the content. */
  header?: ReactNode;
  /** How many unexplained changes wait for a review; undefined while unknown. */
  onReviewCount?: (count: number | undefined) => void;
  /** Opens one section, for example "To review" from a Needs you count. */
  sectionRequest?: { section: Section; nonce: number };
}) {
  const [data, setData] = useState<ProductionChangesData | null>();
  const [loadError, setLoadError] = useState<string>();
  const [section, setSection] = useState<Section>(sectionRequest?.section ?? "review");
  useEffect(() => { if (sectionRequest) setSection(sectionRequest.section); }, [sectionRequest]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string>();
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string }>();
  const [flagCount, setFlagCount] = useState<number>();

  const load = useCallback(async () => {
    const r = await desktopClient.getProductionChanges().catch(() => ({ ok: false as const, error: undefined }));
    if (!r.ok) { setLoadError(changesErrorText(r.error)); setData(null); onReviewCount?.(undefined); return; }
    setLoadError(undefined); setData(r.data);
    onReviewCount?.(r.data.observed.filter(needsReview).length);
  }, [onReviewCount]);
  // Read on open, on each return to this tab and when the workspace context changes.
  useEffect(() => { void load(); }, [load, revision, active]);

  async function acknowledge(change: ObservedChangeView) {
    const note = (notes[change.id] ?? "").trim();
    if (note.length < ACKNOWLEDGE_NOTE_MIN) { setMessage({ tone: "error", text: changesErrorText("note_required") }); return; }
    setBusy(change.id); setMessage(undefined);
    try {
      const r = await desktopClient.acknowledgeProductionChange(change.id, note).catch(() => ({ ok: false as const, error: undefined }));
      if (r.ok) { setMessage({ tone: "ok", text: "Review recorded in the audit log. The change still counts as unexplained." }); setNotes(n => ({ ...n, [change.id]: "" })); }
      else setMessage({ tone: "error", text: changesErrorText(r.error) });
      await load();
    } finally { setBusy(undefined); }
  }

  const toReview = data?.observed.filter(needsReview) ?? [];
  const quietWatches = data?.watches?.filter(w => w.state !== "receiving") ?? [];
  const tabs: Array<{ id: Section; label: string; count?: number; hint: string }> = [
    { id: "review", label: "To review", count: data ? toReview.length : undefined, hint: "Unexplained production changes nobody has reviewed yet" },
    { id: "seen", label: "Seen in audit logs", count: data?.observed.length, hint: "Every change V19 received from your cloud audit logs" },
    { id: "governed", label: "Governed changes", count: data?.changes.length, hint: "Config, flag, firewall and database changes your automation submitted" },
    { id: "flags", label: "Flags", count: flagCount, hint: "Turn V19 flags on or off per environment through the same approvals and freezes" },
    { id: "watches", label: "Watched accounts", count: data?.watches?.length, hint: "Whether each watched cloud account is sending its audit log" },
    { id: "lookback", label: "Look back 90 days", hint: "Check the last 90 days of a cloud audit log for changes your pipeline didn't make, before or after you watch it" },
  ];

  return <section aria-label="Production changes" className="studio-tickets studio-production-changes">
    {header}
    {loadError && <div role="alert" className="read-notice"><span aria-hidden="true" className="read-notice-dot" /><p>{loadError}</p>
      <button type="button" className="read-notice-retry" onClick={() => { setLoadError(undefined); setData(undefined); void load(); }}>Try again</button></div>}
    {data === undefined && !loadError && <p role="status" className="craft-loading">Loading production changes…</p>}
    {data && <>
      <div className="changes-brief">
        <p className="changes-brief-headline" data-tone={data.counts.unexplained30d ? "red" : data.counts.watchedEnvironments ? "green" : undefined}>
          {data.counts.unexplained30d ? `${data.counts.unexplained30d} production change${data.counts.unexplained30d === 1 ? "" : "s"} nobody approved` : data.counts.watchedEnvironments ? "Every production change traces back to an approval" : "Production isn't being watched yet"}
          <small>last 30 days{toReview.length ? ` · ${toReview.length} still to review` : ""}</small>
        </p>
        <dl className="changes-brief-facts" aria-label="Production changes in the last 30 days">
          {([
            ["Unexplained (30 days)", "unexplained", data.counts.unexplained30d, data.counts.unexplained30d ? "red" : "green", "review"],
            ["Seen in audit logs (30 days)", "seen in audit logs", data.counts.observed30d, "blue", "seen"],
            ["Refused at a gate (30 days)", "refused at a gate", data.counts.blocked30d, data.counts.blocked30d ? "amber" : "green", "governed"],
            ["Halted by a health check (30 days)", "halted by a health check", data.counts.halted30d, data.counts.halted30d ? "amber" : "green", "governed"],
          ] as const).map(([label, short, value, tone, target]) => <div key={label} data-tone={tone}>
            <dd>{value}</dd><dt>{short}</dt>
            <button type="button" aria-label={`Show ${label.toLowerCase()}`} onClick={() => setSection(target)} />
          </div>)}
        </dl>
      </div>
      {data.counts.watchedEnvironments === 0 && <p role="status" className="mt-3 text-xs text-zinc-400">
        No environment watches a cloud account yet, so changes made outside V19 can't be seen. An owner or admin sets up a watch once in the cockpit.{" "}
        <button type="button" className="underline underline-offset-4 hover:text-zinc-200" onClick={() => void openCockpitPage("/control/changes")}>Set up a change watch</button>
        {" "}Meanwhile you can{" "}<button type="button" className="underline underline-offset-4 hover:text-zinc-200" onClick={() => setSection("lookback")}>look back at the last 90 days</button> without connecting anything.
      </p>}
      {quietWatches.length > 0 && <p role="status" className="changes-brief-note">
        {quietWatches.length === 1 ? "One watched account has" : `${quietWatches.length} watched accounts have`} sent nothing recently. A silent watch looks just like a safe account.{" "}
        <button type="button" className="underline underline-offset-4" onClick={() => setSection("watches")}>Check watched accounts</button>
      </p>}
      {(data.observed.length > 0 || data.changes.length > 0 || (data.watches?.length ?? 0) > 0) && <div className="mt-4">
        <GroundTruth observed={data.observed} changes={data.changes} watches={data.watches} observed30d={data.counts.observed30d}
          onReview={id => { setSection("review"); requestAnimationFrame(() => document.getElementById(`production-change-note-${id}`)?.focus()); }} />
      </div>}
      {message && <p role={message.tone === "error" ? "alert" : "status"} className={`mt-3 text-xs ${message.tone === "error" ? "text-amber-300" : "text-emerald-300"}`}>{message.text}</p>}
      <PageTabs idPrefix="production-changes" label="Production change sections" tabs={tabs} current={section} onChange={setSection} className="studio-sub-tabs mt-4" />

      <PageTabPanel tabsPrefix="production-changes" id="review" current={section}>
        {toReview.length === 0
          ? <p role="status" className="text-xs text-zinc-400">{data.counts.watchedEnvironments === 0 && data.observed.length === 0
            ? "Nothing to review yet, because no cloud audit log is being read. Changes appear here once a change watch is set up."
            : "Nothing to review. Every change seen in your audit logs is explained by a V19 deploy or governed change, or has been reviewed."}</p>
          : <ul className="space-y-2" aria-label="Unexplained changes to review">{toReview.map(o => <li key={o.id} className="rounded-lg border border-white/10 p-3 text-xs">
            <ObservedLine change={o} />
            {data.canAcknowledge
              ? <form className="mt-2 flex gap-2" onSubmit={event => { event.preventDefault(); void acknowledge(o); }}>
                <input id={`production-change-note-${o.id}`} aria-label={`What you found about ${o.action} on ${o.resource}`} value={notes[o.id] ?? ""} maxLength={1000}
                  onChange={event => setNotes(n => ({ ...n, [o.id]: event.target.value }))}
                  placeholder="What you found, e.g. approved hotfix INC-412" className="min-w-0 flex-1 rounded-md border border-white/10 bg-black/30 px-2 py-1.5 text-xs text-zinc-100" />
                <button type="submit" className="btn-secondary" disabled={busy !== undefined || (notes[o.id] ?? "").trim().length < ACKNOWLEDGE_NOTE_MIN}>{busy === o.id ? "Saving…" : "Mark reviewed"}</button>
              </form>
              : <p className="mt-2 text-zinc-500">An owner or admin records the review.</p>}
          </li>)}</ul>}
      </PageTabPanel>

      <PageTabPanel tabsPrefix="production-changes" id="seen" current={section}>
        {data.observed.length === 0 ? <CraftEmpty figure="changes" title="No changes received from audit logs yet">When a watched cloud account reports a change, it appears here with whether V19 can explain it.</CraftEmpty>
          : <ul className="space-y-2" aria-label="Changes seen in audit logs">{data.observed.map(o => <li key={o.id} className="rounded-lg border border-white/10 p-3 text-xs">
            <ObservedLine change={o} />
            {o.acknowledgedNote && <p className="mt-1 text-zinc-400">Review: {o.acknowledgedNote}</p>}
          </li>)}</ul>}
      </PageTabPanel>

      <PageTabPanel tabsPrefix="production-changes" id="governed" current={section}>
        {data.changes.length === 0 ? <p role="status" className="text-xs text-zinc-400">No governed changes yet. Your automation submits them with POST /api/v1/changes before applying them.</p>
          : <><div className="mb-3"><BlastField changes={data.changes} onOpenStage={id => { const row = document.getElementById(`governed-change-${id}`); row?.scrollIntoView?.({ behavior: "smooth", block: "center" }); row?.focus({ preventScroll: true }); }} /></div><ul className="space-y-2" aria-label="Governed changes">{data.changes.map(g => <li key={g.id} id={`governed-change-${g.id}`} tabIndex={-1} className="rounded-lg border border-white/10 p-3 text-xs outline-none focus:border-white/30">
            <div className="flex flex-wrap items-baseline justify-between gap-2"><span className="font-medium text-zinc-100">{changeKindLabel(g.kind)} · {g.target}</span><span className="text-zinc-500">{g.environment} · {when(g.createdAt)}</span></div>
            <p className="mt-1 text-zinc-300">{g.summary}</p>
            <p className="mt-1"><span className="status-text" data-tone={RISK_TONE[g.risk]}>{g.risk} risk</span> · {g.blastRadiusPercent}% of the fleet · {GOVERNED_CHANGE_STATUS_LABEL[g.status] ?? g.status}{g.blockedReason ? ` (${refusalText(g.blockedReason)})` : ""}{g.emergency ? " · emergency" : ""}{g.agentId ? ` · AI agent ${g.agentId}` : ""}</p>
          </li>)}</ul></>}
      </PageTabPanel>

      <PageTabPanel tabsPrefix="production-changes" id="flags" current={section}>
        <FlagsSection active={active && section === "flags"} onCount={setFlagCount} />
      </PageTabPanel>

      <PageTabPanel tabsPrefix="production-changes" id="lookback" current={section}>
        <ChangesLookBack onSetUpWatch={() => void openCockpitPage("/control/changes")} />
      </PageTabPanel>

      <PageTabPanel tabsPrefix="production-changes" id="watches" current={section}>
        {!data.watches?.length ? <p role="status" className="text-xs text-zinc-400">No watched accounts yet.</p>
          : <ul className="space-y-2" aria-label="Watched accounts">{data.watches.map(w => <li key={w.environmentId} className={`rounded-lg border p-3 text-xs ${w.state === "receiving" ? "border-white/10" : "border-white/10"}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-medium text-zinc-100"><span aria-hidden="true" className="delivery-pulse-dot" data-tone={w.state === "receiving" ? "green" : "amber"}/>{w.environment}</span>
              <span className="text-zinc-500">{w.state === "never" ? "Nothing received yet" : w.state === "quiet" ? `Quiet since ${new Date(w.lastSeenAt!).toLocaleDateString()}` : `Last change ${when(w.lastSeenAt!)}`}</span>
            </div>
            <p className="mt-1 break-all font-mono text-zinc-300">{w.accounts.join(", ")}</p>
          </li>)}</ul>}
        <button type="button" className="btn-secondary mt-3" onClick={() => void openCockpitPage("/control/changes")}>Manage watches in the cockpit<ExternalLink aria-hidden="true" size={13}/></button>
      </PageTabPanel>
    </>}
  </section>;
}

function ObservedLine({ change: o }: { change: ObservedChangeView }) {
  const state = o.explained ? "Explained" : o.acknowledgedAt ? "Unexplained, reviewed" : "Unexplained";
  const tone = o.explained ? "green" : o.acknowledgedAt ? "blue" : "red";
  const arrow = <span aria-hidden="true" className="change-path-arrow">{" → "}</span>;
  return <>
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <span className="font-medium text-zinc-100"><span aria-hidden="true" className="delivery-pulse-dot" data-tone={tone}/>{state} · {o.environment}</span>
      <span className="text-zinc-500">{CHANGE_PROVIDER_LABEL[o.provider] ?? o.provider} · {when(o.occurredAt)}</span>
    </div>
    <p className="change-path" data-tone={tone}><span title="Who made the change">{o.actor}</span>{arrow}<span title="What they did">{o.action}</span>{arrow}<span title="What it changed">{o.resource}</span></p>
    <p className="mt-1 text-zinc-400">{o.reason}</p>
  </>;
}
