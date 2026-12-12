"use client";

import { useCallback, useEffect, useState } from "react";
import {
  PREVIEW_MAX_ADDED_HOSTS, PREVIEW_MAX_SCREENSHOTS, PREVIEW_POLICY_ERROR_LABEL, PREVIEW_SOURCE_LABEL, agoWords, cleanPreviewHost, groupLooksBySubject, lookEndedAt, lookNoteLine, lookTone, picturesWords, visitSentence,
  type PreviewPolicy, type PreviewPolicyError, type PreviewTarget, type PreviewVisitView,
} from "@/lib/preview/previewKernel";

type Board = { policy: PreviewPolicy; targets: PreviewTarget[]; visits: PreviewVisitView[]; canManage: boolean };

const ERRORS: Record<string, string> = {
  ...PREVIEW_POLICY_ERROR_LABEL,
  forbidden: "Only owners and admins can change the preview window.",
  preview_setting_unavailable: "The setting could not be saved yet. Try again shortly.",
  cross_origin_refused: "Open the cockpit from its own address and try again.",
};
const DOT = { same: "bg-emerald-400", different: "bg-amber-400", unknown: "bg-zinc-500" } as const;
// One dot per subject: only "the address was serving something else" is amber; not knowing is grey, never a warning.
const SUMMARY_DOT = { green: DOT.same, amber: DOT.different, grey: DOT.unknown } as const;
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/**
 * The desktop app's preview window: on or off for the workspace, the hosts an admin added, every address
 * it may open with where each comes from, and the visits recorded as evidence. The window itself is in the
 * desktop app (Deployments → Approvals → See it running).
 */
export function PreviewWindowPanel({ organizationId }: { organizationId: string }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [host, setHost] = useState("");
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/control/preview?organizationId=${encodeURIComponent(organizationId)}`, { cache: "no-store" }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; data?: Board } | null : null;
    if (res?.ok && body?.ok && body.data) { setBoard(body.data); setLoadFailed(false); } else setLoadFailed(true);
  }, [organizationId]);
  useEffect(() => { void load(); }, [load]);

  async function save(change: Partial<PreviewPolicy>) {
    if (!board) return;
    setBusy(true);
    const res = await fetch("/api/control/preview", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ organizationId, ...board.policy, ...change }) }).catch(() => null);
    const body = res ? await res.json().catch(() => null) as { ok?: boolean; error?: string } | null : null;
    setBusy(false);
    if (res?.ok && body?.ok) { setMessage(undefined); setHost(""); await load(); return; }
    setMessage(ERRORS[body?.error ?? ""] ?? "The change could not be saved. Try again.");
  }

  if (loadFailed) return <div role="alert" className="cockpit-notice mt-3"><p>The preview window setting could not be read.</p><button type="button" onClick={() => void load()} className="cockpit-btn cockpit-btn-sm">Try again</button></div>;
  if (!board) return <p role="status" className="cockpit-loading mt-3" aria-live="polite">Loading the preview window…</p>;

  const { policy, targets, visits, canManage } = board;
  const cleaned = cleanPreviewHost(host);
  const addProblem: PreviewPolicyError | "duplicate" | null = !host.trim() ? null : !cleaned ? "host_invalid" : targets.some((t) => t.host === cleaned) ? "duplicate" : policy.addedHosts.length >= PREVIEW_MAX_ADDED_HOSTS ? "too_many_hosts" : null;
  return (
    <div className="mt-4 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-y border-white/[0.07] py-4">
        <div className="min-w-0">
          <p className="text-sm">{policy.enabled ? "On" : "Off"}</p>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">{policy.enabled
            ? "People with the desktop app can open the addresses below before they decide an approval. Each look is recorded on that approval."
            : "Nobody can open the preview window, and the Agent cannot use it. Visits already recorded stay in the audit log."}</p>
        </div>
        {canManage && <button type="button" disabled={busy} onClick={() => void save({ enabled: !policy.enabled })} className="cockpit-btn cockpit-btn-sm">{policy.enabled ? "Switch off" : "Switch on"}</button>}
      </div>

      {policy.enabled && (
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.07] pb-4">
          <div className="min-w-0">
            <p className="text-sm">Pictures of pages: {policy.screenshots ? "kept" : "not kept"}</p>
            <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">{policy.screenshots
              ? `The window keeps a picture of each page looked at (up to ${PREVIEW_MAX_SCREENSHOTS} a visit) with the visit, and the person looking is told. Each picture's fingerprint goes in the audit log, and pictures are included in the release evidence pack.`
              : "A visit records who looked, where, for how long and at which build, without a picture. Switch pictures on to keep what the page looked like as evidence. Leave it off if these pages can show customer data you do not want stored in V19."}</p>
          </div>
          {canManage && <button type="button" disabled={busy} onClick={() => void save({ screenshots: !policy.screenshots })} className="cockpit-btn cockpit-btn-sm">{policy.screenshots ? "Stop keeping pictures" : "Keep pictures"}</button>}
        </div>)}

      <div>
        <h3 className="text-sm font-medium">Addresses the window may open</h3>
        <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">V19 Hosting apps, pull request previews and V19 Watch checks are registered where you set them up. Add a host here for a staging or release address V19 does not deploy. Only https on the standard port opens; anything else is refused.</p>
        {targets.length === 0 ? <p className="cockpit-empty mt-3">No address is registered yet. Host an app on V19 Hosting, add a V19 Watch check, or add a host below.</p> : (
          <ul className="mt-3 divide-y divide-white/[0.07] border-y border-white/[0.07]">
            {targets.map((target) => (
              <li key={target.host} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm">{target.label}</p>
                  <p className="mt-0.5 truncate font-mono text-xs text-zinc-400">{target.host}</p>
                </div>
                <div className="flex items-center gap-3 text-xs text-zinc-400">
                  <span>{PREVIEW_SOURCE_LABEL[target.source]}{target.liveCommitSha ? <> · serving <span className="font-mono">{target.liveCommitSha.slice(0, 7)}</span></> : ""}</span>
                  {canManage && target.source === "added" && <button type="button" disabled={busy} onClick={() => void save({ addedHosts: policy.addedHosts.filter((h) => h !== target.host) })} className="cockpit-btn cockpit-btn-sm" aria-label={`Remove ${target.host}`}>Remove</button>}
                </div>
              </li>))}
          </ul>)}
        {canManage && (
          <form className="mt-3 flex flex-wrap items-start gap-2" onSubmit={(event) => { event.preventDefault(); if (cleaned && !addProblem) void save({ addedHosts: [...policy.addedHosts, cleaned] }); }}>
            <label className="min-w-0 flex-1 basis-64">
              <span className="sr-only">Host to add</span>
              <input value={host} onChange={(event) => { setHost(event.target.value); setMessage(undefined); }} placeholder="staging.example.com" autoComplete="off" spellCheck={false} className="w-full rounded-md border border-white/10 bg-black/30 px-3 py-1.5 text-sm text-zinc-100" />
            </label>
            <button type="submit" disabled={busy || !cleaned || Boolean(addProblem)} className="cockpit-btn cockpit-btn-sm">Add host</button>
          </form>)}
        {addProblem && <p role="status" className="mt-2 text-xs text-zinc-300">{addProblem === "duplicate" ? "That host is already registered." : PREVIEW_POLICY_ERROR_LABEL[addProblem]}</p>}
        {message && <p role="alert" className="mt-2 text-xs text-zinc-300">{message}</p>}
        {!canManage && <p className="mt-3 text-xs text-zinc-500">Owners and admins switch the preview window on or off and add hosts.</p>}
      </div>

      <div>
        <h3 className="text-sm font-medium">What has been seen running</h3>
        <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">Each line is one change people looked at: an approval, a pull request or an Agent gateway request, newest first. Open it for every look: who, which address, how long, which pages by path, and whether it was serving the commit under review, with a picture when pictures are kept. The Agent can look too when App control allows it (AI agents); its looks are marked.</p>
        {visits.length === 0 ? <p className="cockpit-empty mt-3">No visit is recorded yet. In the desktop app, open Deployments, then Approvals, and choose See it running on a waiting approval.</p> : (
          <ul aria-label="Changes seen running" className="mt-3 divide-y divide-white/[0.07] border-y border-white/[0.07]">
            {groupLooksBySubject(visits.slice(0, 40)).slice(0, 12).map((group) => (
              <li key={group.key} className="py-3">
                <details>
                  <summary className="flex cursor-pointer list-none items-start gap-3">
                    <span aria-hidden="true" className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${SUMMARY_DOT[lookTone(group.summary.state)]}`} />
                    <span className="min-w-0">
                      <span className="block text-sm leading-5">{group.label}</span>
                      <span data-look-state={group.summary.state} className="mt-0.5 block text-xs text-zinc-400">{group.summary.line} <span className="text-zinc-500 underline decoration-white/20 underline-offset-2">{group.visits.length === 1 ? "Show the look" : `Show all ${group.visits.length} looks`}</span></span>
                    </span>
                  </summary>
                  <ul aria-label={`Looks on ${group.label}`} className="mt-2 ml-4.5 space-y-1">
                    {group.visits.map((visit) => (
              <li key={visit.id} className="flex items-start gap-3 py-2">
                <span aria-hidden="true" className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${visit.buildChanged ? DOT.different : DOT[visit.match]}`} />
                <div className="min-w-0">
                  <p className="text-sm leading-5">{visitSentence(visit)}</p>
                  {visit.note && <p className="mt-0.5 text-sm leading-5 text-zinc-300">{lookNoteLine(visit)}</p>}
                  <p className="mt-0.5 text-xs text-zinc-400">{agoWords(lookEndedAt(visit))} ({when(visit.startedAt)}){visit.commitSha ? <> · at <span className="font-mono">{visit.commitSha.slice(0, 12)}</span></> : ""}{visit.refusedCount ? ` · ${visit.refusedCount} refused` : ""} · {[...new Set(visit.pages.map((page) => page.path))].slice(0, 5).join(", ")}{visit.screenshots.length ? ` · ${picturesWords(visit.screenshots.length)}` : ""}</p>
                  {visit.screenshots.length > 0 && (
                    <ul aria-label={`Pictures from this visit to ${visit.host}`} className="mt-2 flex flex-wrap gap-2">
                      {visit.screenshots.map((shot) => {
                        const src = `/api/control/preview/screenshot?organizationId=${encodeURIComponent(organizationId)}&visit=${encodeURIComponent(visit.id)}&position=${shot.position}`;
                        return (
                          <li key={shot.position}>
                            <a href={src} target="_blank" rel="noreferrer" title={`${shot.path} · sha256 ${shot.sha256.slice(0, 12)}…`} className="block overflow-hidden rounded-md border border-white/10">
                              {/* eslint-disable-next-line @next/next/no-img-element -- a private, never-cached picture behind the session */}
                              <img src={src} alt={`${visit.host}${shot.path} as it looked during the visit`} width={144} height={Math.max(1, Math.round(144 * shot.height / shot.width))} loading="lazy" className="block h-auto w-36" />
                            </a>
                          </li>);
                      })}
                    </ul>)}
                </div>
              </li>))}
                  </ul>
                </details>
              </li>))}
          </ul>)}
        <p className="mt-2 text-xs text-zinc-500">Green: serving the commit under review. Amber: a different commit. Grey: V19 does not deploy that address, so it cannot say.</p>
      </div>
    </div>);
}
