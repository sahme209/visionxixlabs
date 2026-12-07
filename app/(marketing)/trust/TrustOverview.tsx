"use client";

/**
 * Interactive Trust Center pieces: live service status, the searchable control board, the
 * document library with request links, the subprocessor change log, one search over all of
 * it, and the dated security updates. Data comes only from
 * lib/trust and the public /api/status probe.
 */

import Link from "next/link";
import { TRUST_SEARCH_SUGGESTIONS, searchTrust, trustSearchKindLabel } from "@/lib/trust/trustSearch";
import { SECURITY_UPDATES, securityUpdateKindLabel } from "@/lib/trust/securityUpdates";
import { useEffect, useMemo, useState } from "react";
import { PhoneCollapse } from "@/components/marketing/PhoneCollapse";
import { parseTrustVisitMemory, trustVisitMemory, unseenTrustChanges, type UnseenTrustChanges } from "@/lib/trust/trustChanges";
import {
  CONTROL_CATEGORIES,
  CONTROL_LIBRARY_LAST_REVIEWED,
  TRUST_CONTROLS,
  controlCounts,
  controlStatusLabel,
  filterControls,
  type ControlCategory,
  type ControlStatus,
} from "@/lib/trust/controlLibrary";
import {
  DOCUMENT_LIBRARY_LAST_REVIEWED,
  SUBPROCESSOR_CHANGES,
  subprocessorChangeTiming,
  upcomingSubprocessorAdditions,
  TRUST_DOCUMENTS,
  documentAccessLabel,
  documentRequestHref,
} from "@/lib/trust/documentLibrary";

type Verdict = "operational" | "degraded" | "down" | "unknown";
interface StatusProbe { overall: Verdict; generatedAt: string; components: { id: string; label: string; verdict: Verdict; informational?: boolean }[] }

const VERDICT_TEXT: Record<Verdict, string> = {
  operational: "All systems operational",
  degraded: "Some systems degraded",
  down: "Service disruption",
  unknown: "Status partly unknown",
};
const VERDICT_DOT: Record<Verdict, string> = {
  operational: "bg-emerald-400",
  degraded: "bg-zinc-200",
  down: "bg-rose-400",
  unknown: "bg-zinc-400",
};

export function TrustLiveStatus() {
  const [state, setState] = useState<{ kind: "loading" } | { kind: "ok"; report: StatusProbe } | { kind: "error" }>({ kind: "loading" });
  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/status", { signal: ctrl.signal, cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((report: StatusProbe) => { if (!ctrl.signal.aborted) setState({ kind: "ok", report }); })
      .catch(() => { if (!ctrl.signal.aborted) setState({ kind: "error" }); });
    return () => ctrl.abort();
  }, []);

  const counted = state.kind === "ok" ? state.report.components.filter((c) => !c.informational) : [];
  const operational = counted.filter((c) => c.verdict === "operational").length;

  return (
    <Link href="/status" className="surface-glass flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl px-5 py-4 hover:border-white/20 transition-all" aria-live="polite">
      <span className="flex items-center gap-2 text-[14px] font-semibold text-white">
        <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${state.kind === "ok" ? VERDICT_DOT[state.report.overall] : "bg-zinc-500"}`} />
        {state.kind === "ok" ? VERDICT_TEXT[state.report.overall] : state.kind === "loading" ? "Checking live status…" : "Live status unavailable here"}
      </span>
      {state.kind === "ok" && (
        <span className="text-[12.5px] text-zinc-400 tabular-nums">
          {operational} of {counted.length} components operational · checked {new Date(state.report.generatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
        </span>
      )}
      <span className="ml-auto text-[12.5px] text-zinc-300">90-day history and incidents →</span>
    </Link>
  );
}

export const TRUST_VISIT_KEY = "v19.trust.lastVisit";

/**
 * "What's new since you last looked", at the top where a returning reviewer already looks. The
 * memory lives only in this browser; nothing is sent anywhere. Shows nothing on a first visit.
 */
export function TrustSinceLastVisit({ today = new Date().toISOString().slice(0, 10) }: { today?: string }) {
  const [unseen, setUnseen] = useState<UnseenTrustChanges | null>(null);
  useEffect(() => {
    let stored: string | null = null;
    try { stored = window.localStorage.getItem(TRUST_VISIT_KEY); } catch { /* storage blocked */ }
    setUnseen(unseenTrustChanges(parseTrustVisitMemory(stored)));
    try { window.localStorage.setItem(TRUST_VISIT_KEY, JSON.stringify(trustVisitMemory(today))); } catch { /* storage blocked */ }
  }, [today]);
  if (!unseen) return null;
  return (
    <Link href={unseen.href} className="surface-glass flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl px-5 py-4 hover:border-white/20 transition-all" aria-live="polite">
      <span className="flex items-center gap-2 text-[14px] font-semibold text-white">
        <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-white" />
        {unseen.text}
      </span>
      <span className="ml-auto text-[12.5px] text-zinc-300">See what changed →</span>
    </Link>
  );
}

const STATUS_TONE: Record<ControlStatus, string> = {
  in_place: "text-emerald-300 border-emerald-500/30 bg-emerald-500/6",
  partial: "text-zinc-200 border-white/20 bg-white/4",
  not_yet: "text-zinc-400 border-dashed border-white/20 bg-transparent",
};

export function ControlBoard() {
  const [category, setCategory] = useState<ControlCategory | "all">("all");
  const [status, setStatus] = useState<ControlStatus | "all">("all");
  const [query, setQuery] = useState("");
  const counts = controlCounts();
  const visible = useMemo(() => filterControls(TRUST_CONTROLS, { category, status, query }), [category, status, query]);
  const inPlacePercent = Math.round((counts.in_place / counts.total) * 100);

  return (
    <div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-[1.2fr_2fr]">
        {/* The ring above already gives this count on phones, so the card shows from tablet up. */}
        <div className="surface-glass hidden rounded-2xl p-5 md:block">
          <p className="text-[12px] text-zinc-400">Controls in place</p>
          <p className="mt-1 text-4xl font-semibold text-white tabular-nums">{counts.in_place}<span className="text-xl text-zinc-500"> / {counts.total}</span></p>
          <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-white/8" role="img" aria-label={`${counts.in_place} in place, ${counts.partial} partly in place, ${counts.not_yet} not yet`}>
            <span className="bg-emerald-400/80" style={{ width: `${(counts.in_place / counts.total) * 100}%` }} />
            <span className="bg-zinc-300/60" style={{ width: `${(counts.partial / counts.total) * 100}%` }} />
            <span className="bg-white/15" style={{ width: `${(counts.not_yet / counts.total) * 100}%` }} />
          </div>
          <p className="mt-2 text-[12px] text-zinc-400 tabular-nums">{inPlacePercent}% in place · {counts.partial} partly · {counts.not_yet} not yet</p>
          <p className="mt-3 text-[11.5px] leading-relaxed text-zinc-500">Self-assessed {CONTROL_LIBRARY_LAST_REVIEWED}. Not audited. The gaps are listed on purpose.</p>
        </div>
        <ul tabIndex={0} aria-label="Filter by area" className="phone-swipe gap-3 max-md:[&>li]:!basis-[46%] md:grid md:grid-cols-3 lg:grid-cols-5">
          {CONTROL_CATEGORIES.map((c) => {
            const list = TRUST_CONTROLS.filter((t) => t.category === c.id);
            const done = list.filter((t) => t.status === "in_place").length;
            const active = category === c.id;
            return (
              <li key={c.id}>
                <button type="button" aria-pressed={active} onClick={() => setCategory(active ? "all" : c.id)} className={`h-full w-full rounded-2xl border p-4 text-left transition ${active ? "border-white/40 bg-white/8" : "border-white/8 hover:border-white/20"}`}>
                  <span className="block text-[13px] font-semibold text-white">{c.label}</span>
                  <span className="mt-1 block text-[11.5px] leading-snug text-zinc-400">{c.summary}</span>
                  <span className="mt-2 block text-[12px] text-zinc-300 tabular-nums">{done}/{list.length} in place</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <label className="sr-only" htmlFor="control-search">Search controls</label>
        <input id="control-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search controls, e.g. encryption or CC6.1" className="min-h-10 w-full max-w-sm rounded-full border border-white/10 bg-transparent px-4 text-[13px] text-zinc-100 placeholder:text-zinc-500 focus:border-white/30 focus:outline-none" />
        <div role="group" aria-label="Filter by status" className="flex gap-2 max-md:-mx-1 max-md:w-[calc(100%+0.5rem)] max-md:overflow-x-auto max-md:px-1 max-md:pb-1 max-md:[scrollbar-width:none] md:flex-wrap">
          {(["all", "in_place", "partial", "not_yet"] as const).map((s) => (
            <button key={s} type="button" aria-pressed={status === s} onClick={() => setStatus(s)} className={`min-h-10 shrink-0 whitespace-nowrap rounded-full border px-3 text-[12.5px] transition md:px-4 ${status === s ? "border-white/40 bg-white/10 text-white" : "border-white/10 text-zinc-300 hover:bg-white/5"}`}>
              {s === "all" ? `All (${counts.total})` : `${controlStatusLabel(s)} (${counts[s]})`}
            </button>
          ))}
        </div>
        <a href="/trust/controls.csv" download className="ml-auto text-[12.5px] text-zinc-200 underline underline-offset-2 hover:text-white">Download all (CSV)</a>
      </div>

      <p className="mt-4 text-[12px] text-zinc-400" aria-live="polite">Showing {visible.length} of {counts.total} controls</p>
      {visible.length === 0 ? (
        <p className="mt-3 rounded-2xl border border-white/8 px-4 py-6 text-center text-[13px] text-zinc-400">No control matches. Try another word or clear the filters.</p>
      ) : (
        <div className="mt-3"><PhoneCollapse key={`${category}-${status}-${query}`} total={visible.length} noun="controls" limit={3}><ul className="phone-collapse-items grid grid-cols-1 gap-3 md:grid-cols-2">
          {visible.map((c) => (
            <li key={c.id} id={`control-${c.id}`} className="rounded-2xl border border-white/8 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-mono text-zinc-500">{c.id}</span>
                <span className="text-[13.5px] font-semibold text-white">{c.title}</span>
                <span className={`ml-auto rounded-md border px-2 py-0.5 text-[10.5px] font-mono uppercase tracking-wider ${STATUS_TONE[c.status]}`}>{controlStatusLabel(c.status)}</span>
              </div>
              <p className="mt-2 text-[12.5px] leading-relaxed text-zinc-400">{c.detail}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                {c.soc2 && <span className="rounded border border-white/10 px-1.5 py-0.5 font-mono">SOC 2 {c.soc2}</span>}
                {c.iso27001 && <span className="rounded border border-white/10 px-1.5 py-0.5 font-mono">ISO 27001 {c.iso27001}</span>}
                <Link href={c.evidence} className="ml-auto text-zinc-300 underline underline-offset-2 hover:text-white">Evidence</Link>
              </div>
            </li>
          ))}
        </ul></PhoneCollapse></div>
      )}
      <p className="mt-4 text-[11.5px] text-zinc-500">The SOC 2 and ISO 27001 references are our own mapping to help your review. V19 holds neither certification.</p>
    </div>
  );
}

const ACCESS_TONE = {
  download: "text-emerald-300",
  on_request: "text-zinc-200",
  not_available: "text-zinc-500",
} as const;

export function DocumentLibrary() {
  return (
    <div>
      <PhoneCollapse total={TRUST_DOCUMENTS.length} noun="documents" limit={5}><ul className="phone-collapse-items overflow-hidden rounded-2xl border border-white/8">
        {TRUST_DOCUMENTS.map((d) => (
          <li key={d.id} className="grid grid-cols-1 gap-1 border-t border-white/6 px-4 py-3 first:border-t-0 md:grid-cols-[1fr_8rem_9rem] md:items-center md:gap-4">
            <span className="text-[13px]">
              <span className="font-medium text-zinc-100">{d.title}</span>
              <span className="ml-2 text-[11px] font-mono text-zinc-500">{d.kind} · updated {d.updated}</span>
              <span className="block text-[12.5px] text-zinc-400">{d.detail}</span>
            </span>
            <span className={`text-[11px] font-mono uppercase tracking-wider ${ACCESS_TONE[d.access]}`}>{documentAccessLabel(d.access)}</span>
            <span className="text-[12.5px] md:text-right">
              {d.access === "download" && d.href && <a href={d.href} download className="text-zinc-200 underline underline-offset-2 hover:text-white" aria-label={`Download ${d.title}`}>Download</a>}
              {d.access === "on_request" && <Link href={documentRequestHref(d)} className="text-zinc-200 underline underline-offset-2 hover:text-white" aria-label={`Request ${d.title}`}>Request</Link>}
              {d.access === "not_available" && d.href && <Link href={d.href} className="text-zinc-400 underline underline-offset-2 hover:text-zinc-200">Why not</Link>}
            </span>
          </li>
        ))}
      </ul></PhoneCollapse>
      <p className="mt-3 text-[12px] text-zinc-400">Requests go to V19 Support, which sends documents that can be shared and passes signatures to the founder. Last reviewed {DOCUMENT_LIBRARY_LAST_REVIEWED}.</p>
    </div>
  );
}

/**
 * Subprocessors announced but not yet in use, so a reviewer sees what they can still object to.
 * Says plainly when there are none instead of leaving the reader to infer it.
 */
export function UpcomingSubprocessors({ today = new Date().toISOString().slice(0, 10) }: { today?: string }) {
  const upcoming = upcomingSubprocessorAdditions(today);
  return (
    <div id="subprocessors-upcoming" className="mt-6 rounded-2xl border border-white/8 px-4 py-3 text-[12.5px]">
      <span className="font-medium text-zinc-100">Announced, not yet in use</span>
      {upcoming.length === 0 ? (
        <span className="block text-zinc-400">None right now. Every subprocessor above is already in use.</span>
      ) : (
        <ul className="mt-1 space-y-1">
          {upcoming.map((c) => <li key={c.id} className="text-zinc-300">{c.subprocessors.join(", ")}: {subprocessorChangeTiming(c)}</li>)}
        </ul>
      )}
    </div>
  );
}

export function SubprocessorChangeLog() {
  return (
    <div>
      <PhoneCollapse total={SUBPROCESSOR_CHANGES.length} noun="changes" limit={3}><ol className="phone-collapse-items space-y-2">
        {SUBPROCESSOR_CHANGES.map((c) => (
          <li key={c.id} id={`subprocessor-change-${c.id}`} className="rounded-2xl border border-white/8 px-4 py-3 text-[12.5px]">
            <span className="font-mono text-[11px] text-zinc-500">{c.date} · {c.kind}</span>
            <span className="block text-zinc-300">{c.summary}</span>
            {subprocessorChangeTiming(c) ? <span className="mt-1 block text-zinc-400">{subprocessorChangeTiming(c)}</span> : null}
          </li>
        ))}
      </ol></PhoneCollapse>
      <p className="mt-3 text-[12px] text-zinc-400">
        Subscribe with the <a href="/trust/subprocessors.xml" className="underline underline-offset-2 hover:text-white">subprocessor feed</a> in any feed reader, or give a notice email when you sign the <Link href="/trust/dpa#subprocessors" className="underline underline-offset-2 hover:text-white">DPA</Link>.
      </p>
    </div>
  );
}

/** One search over every published Trust Center answer, control, document and vendor fact. */
export function TrustSearch() {
  const [query, setQuery] = useState("");
  const results = useMemo(() => searchTrust(query), [query]);
  const trimmed = query.trim();
  return (
    <div className="surface-glass rounded-2xl p-5">
      <label htmlFor="trust-search" className="text-[14px] font-semibold text-white">Ask the Trust Center</label>
      <p className="mt-1 text-[12.5px] text-zinc-400">Searches the published questionnaire answers, controls, documents, subprocessors, policies and change-safety framework mappings. It only finds what V19 already publishes.</p>
      <input id="trust-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. Do you support SSO? Where is data hosted?" autoComplete="off" className="mt-3 min-h-11 w-full rounded-full border border-white/10 bg-transparent px-4 text-[13.5px] text-zinc-100 placeholder:text-zinc-500 focus:border-white/30 focus:outline-none" />
      <div role="group" aria-label="Common questions" className="mt-3 flex gap-2 max-md:overflow-x-auto max-md:pb-1 max-md:[scrollbar-width:none] md:flex-wrap">
        {TRUST_SEARCH_SUGGESTIONS.map((s) => (
          <button key={s} type="button" onClick={() => setQuery(s)} className="min-h-9 shrink-0 whitespace-nowrap rounded-full border border-white/10 px-3 text-[12px] text-zinc-300 hover:bg-white/5">{s}</button>
        ))}
      </div>
      <div aria-live="polite">
        {trimmed && (
          <p className="mt-4 text-[12px] text-zinc-400">{results.length === 0 ? "No published answer matches. Ask us through the Security topic on the contact page." : `${results.length} ${results.length === 1 ? "result" : "results"} for “${trimmed}”`}</p>
        )}
      </div>
      {results.length > 0 && (
        <ol className="mt-3 space-y-2" aria-label="Trust Center search results">
          {results.map((r) => (
            <li key={`${r.kind}-${r.id}`} className="rounded-2xl border border-white/8 px-4 py-3">
              <span className="flex flex-wrap items-baseline gap-2">
                <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">{trustSearchKindLabel(r.kind)}</span>
                <span className="ml-auto text-[11px] font-mono text-zinc-300">{r.verdict}</span>
              </span>
              <Link href={r.href} className="mt-1 block text-[13.5px] font-medium text-white hover:underline underline-offset-2">{r.title}</Link>
              <span className="mt-1 block text-[12.5px] text-zinc-400 leading-relaxed">{r.body}</span>
            </li>
          ))}
        </ol>
      )}
      {trimmed && results.length === 0 && (
        <a href="/contact?topic=security" className="mt-3 inline-block text-[12.5px] underline underline-offset-2 text-zinc-300 hover:text-white">Ask a security question</a>
      )}
      <p className="mt-4 text-[12px] text-zinc-500">
        Have a whole questionnaire?{" "}
        <Link href="/trust/questionnaire-assistant" className="underline underline-offset-2 text-zinc-300 hover:text-white">Paste it into the questionnaire assistant</Link>{" "}
        and download the matched answers as a CSV.
      </p>
    </div>
  );
}

/** Dated security and trust changes, newest first. */
export function SecurityUpdatesLog() {
  return (
    <PhoneCollapse total={SECURITY_UPDATES.length} noun="updates" limit={4}><ol className="phone-collapse-items relative space-y-3 border-l border-white/10 pl-5">
      {SECURITY_UPDATES.map((u) => (
        <li key={u.id} id={`security-update-${u.id}`} className="relative">
          <span aria-hidden="true" className="absolute -left-[25px] top-1.5 h-2 w-2 rounded-full bg-zinc-300" />
          <span className="font-mono text-[11px] text-zinc-500">{u.date} · {securityUpdateKindLabel(u.kind)}</span>
          <Link href={u.href} className="block text-[13.5px] font-medium text-white hover:underline underline-offset-2">{u.title}</Link>
          <span className="block text-[12.5px] text-zinc-400 leading-relaxed">{u.body}</span>
        </li>
      ))}
    </ol></PhoneCollapse>
  );
}
