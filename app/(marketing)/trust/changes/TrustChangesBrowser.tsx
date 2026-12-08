"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { PhoneCollapse } from "@/components/marketing/PhoneCollapse";
import {
  REVIEW_PERIODS,
  TRUST_CHANGE_SOURCES,
  type TrustChangeSource,
  isReviewDate,
  isTrustChangeSource,
  reviewDateDaysAgo,
  trustChangeCounts,
  trustChangeSourceLabel,
  trustChanges,
  trustChangesCsv,
  trustChangesOfType,
  trustChangesSince,
} from "@/lib/trust/trustChanges";
import { INCIDENT_REGISTER_CSV_PATH } from "@/lib/status/incidentRegisterCsv";

const TYPE_FILTER_LABEL: Record<TrustChangeSource, string> = { update: "Security updates", subprocessor: "Subprocessor changes", document: "Documents" };

/**
 * Filters the published changes by the reviewer's last review date and, optionally, one type of
 * change. Both stay in the browser (and in the address bar, so a filtered view can be shared).
 */
export function TrustChangesBrowser({ today = new Date().toISOString().slice(0, 10) }: { today?: string }) {
  const all = useMemo(() => trustChanges(), []);
  const [since, setSince] = useState("");
  const [type, setType] = useState<TrustChangeSource | "all">("all");

  // A shared link such as /trust/changes?since=2026-12-01&type=subprocessor opens with that view.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get("since");
    if (isReviewDate(fromUrl)) setSince(fromUrl);
    const typeFromUrl = params.get("type");
    if (isTrustChangeSource(typeFromUrl)) setType(typeFromUrl);
  }, []);

  const valid = isReviewDate(since);
  const inPeriod = valid ? trustChangesSince(since, all) : all;
  const counts = trustChangeCounts(inPeriod);
  const shown = trustChangesOfType(type, inPeriod);

  function setParam(name: string, value: string | null) {
    const url = new URL(window.location.href);
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
    window.history.replaceState(null, "", url);
  }

  function updateDate(value: string) {
    setSince(value);
    setParam("since", isReviewDate(value) ? value : null);
  }

  function updateType(value: TrustChangeSource | "all") {
    setType(value);
    setParam("type", value === "all" ? null : value);
  }

  function download() {
    const blob = new Blob([trustChangesCsv(shown, window.location.origin)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const typePart = type === "all" ? "" : `-${type}`;
    a.download = valid ? `v19-trust-changes${typePart}-since-${since}.csv` : `v19-trust-changes${typePart}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div>
      <div className="surface-glass rounded-2xl p-5">
        <label htmlFor="last-review-date" className="text-[14px] font-semibold text-white">Date of your last review</label>
        <p id="last-review-help" className="mt-1 text-[12.5px] text-zinc-400">Pick a period or enter the date. Leave it empty to see every change. The date stays in this browser tab.</p>
        <div role="group" aria-label="Review period" className="mt-3 flex gap-2 overflow-x-auto pb-1">
          {REVIEW_PERIODS.map((p) => {
            const date = reviewDateDaysAgo(today, p.days);
            return (
              <button
                key={p.days}
                type="button"
                aria-pressed={since === date}
                onClick={() => updateDate(date)}
                className={`shrink-0 min-h-9 rounded-full border px-3 text-[12.5px] ${since === date ? "border-white/40 bg-white/10 text-white" : "border-white/10 text-zinc-300 hover:border-white/25 hover:text-white"}`}
              >
                {p.label}
              </button>
            );
          })}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <input
            id="last-review-date"
            type="date"
            aria-describedby="last-review-help"
            value={since}
            onChange={(e) => updateDate(e.target.value)}
            className="rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-[13px] text-white"
          />
          {since && (
            <button type="button" onClick={() => updateDate("")} className="text-[12.5px] underline underline-offset-2 text-zinc-300 hover:text-white">Clear date</button>
          )}
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <p role="status" className="text-[13px] text-zinc-300">
          {inPeriod.length === 0
            ? `Nothing has changed since ${since}.`
            : `${inPeriod.length} ${inPeriod.length === 1 ? "change" : "changes"}${valid ? ` since ${since}` : " in total"}: ${counts.update} security ${counts.update === 1 ? "update" : "updates"}, ${counts.subprocessor} subprocessor ${counts.subprocessor === 1 ? "change" : "changes"}, ${counts.document} ${counts.document === 1 ? "document" : "documents"} updated.${type === "all" ? "" : ` Showing ${TYPE_FILTER_LABEL[type].toLowerCase()} only.`}`}
        </p>
        {shown.length > 0 && (
          <button type="button" onClick={download} className="rounded-lg border border-white/15 px-3 py-1.5 text-[12.5px] text-zinc-100 hover:border-white/30">
            Download changes (CSV)
          </button>
        )}
      </div>

      {inPeriod.length > 0 && (
        <div role="group" aria-label="Show one type of change" className="mt-3 flex gap-2 overflow-x-auto pb-1">
          {(["all", ...TRUST_CHANGE_SOURCES] as const).map((t) => {
            const n = t === "all" ? inPeriod.length : counts[t];
            return (
              <button
                key={t}
                type="button"
                aria-pressed={type === t}
                onClick={() => updateType(t)}
                className={`shrink-0 min-h-9 rounded-full border px-3 text-[12.5px] ${type === t ? "border-white/40 bg-white/10 text-white" : "border-white/10 text-zinc-400 hover:border-white/25 hover:text-zinc-200"}`}
              >
                {t === "all" ? "All" : TYPE_FILTER_LABEL[t]} <span className="tabular-nums text-zinc-500">{n}</span>
              </button>
            );
          })}
        </div>
      )}

      {valid && (
        <p className="mt-2 text-[12.5px] text-zinc-400">
          Service incidents are not listed here.{" "}
          <a href={`${INCIDENT_REGISTER_CSV_PATH}?since=${since}`} download className="underline underline-offset-2 text-zinc-300 hover:text-white">Download the incidents that started since {since} (CSV)</a>, up to 12 months back.
        </p>
      )}

      {valid && counts.subprocessor === 0 && (
        <p className="mt-2 text-[12.5px] text-zinc-400">No subprocessor was added, removed or changed in this period.</p>
      )}

      {inPeriod.length > 0 && shown.length === 0 && type !== "all" && (
        <p className="mt-4 text-[12.5px] text-zinc-400">No {TYPE_FILTER_LABEL[type].toLowerCase()} {valid ? `since ${since}` : "published yet"}.</p>
      )}

      {shown.length > 0 && (
        <PhoneCollapse key={`${type}-${shown.length}`} total={shown.length} noun="changes" limit={6}>
        <ol aria-label="Published changes" className="phone-collapse-items mt-4 space-y-3">
          {shown.map((c) => (
            <li key={c.id} className="rounded-xl border border-white/10 p-4">
              <span className="font-mono text-[11px] text-zinc-500">{c.date} · {trustChangeSourceLabel(c.source)} · {c.label}</span>
              <Link href={c.href} className="mt-1 block text-[13.5px] font-medium text-white hover:underline underline-offset-2">{c.title}</Link>
              <span className="mt-1 block text-[12.5px] text-zinc-400 leading-relaxed">{c.detail}</span>
            </li>
          ))}
        </ol>
        </PhoneCollapse>
      )}
    </div>
  );
}
