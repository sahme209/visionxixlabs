"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { PhoneCollapse } from "@/components/marketing/PhoneCollapse";
import {
  isReviewDate,
  trustChangeCounts,
  trustChangeSourceLabel,
  trustChanges,
  trustChangesCsv,
  trustChangesSince,
} from "@/lib/trust/trustChanges";

/** Filters the published changes by the reviewer's last review date. The date never leaves the browser. */
export function TrustChangesBrowser() {
  const all = useMemo(() => trustChanges(), []);
  const [since, setSince] = useState("");

  // A shared link such as /trust/changes?since=2026-12-01 opens with that date filled in.
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("since");
    if (isReviewDate(fromUrl)) setSince(fromUrl);
  }, []);

  const valid = isReviewDate(since);
  const shown = valid ? trustChangesSince(since, all) : all;
  const counts = trustChangeCounts(shown);

  function updateDate(value: string) {
    setSince(value);
    const url = new URL(window.location.href);
    if (isReviewDate(value)) url.searchParams.set("since", value);
    else url.searchParams.delete("since");
    window.history.replaceState(null, "", url);
  }

  function download() {
    const blob = new Blob([trustChangesCsv(shown, window.location.origin)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = valid ? `v19-trust-changes-since-${since}.csv` : "v19-trust-changes.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div>
      <div className="surface-glass rounded-2xl p-5">
        <label htmlFor="last-review-date" className="text-[14px] font-semibold text-white">Date of your last review</label>
        <p id="last-review-help" className="mt-1 text-[12.5px] text-zinc-400">Leave it empty to see every change. The date stays in this browser tab.</p>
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
          {shown.length === 0
            ? `Nothing has changed since ${since}.`
            : `${shown.length} ${shown.length === 1 ? "change" : "changes"}${valid ? ` since ${since}` : " in total"}: ${counts.update} security ${counts.update === 1 ? "update" : "updates"}, ${counts.subprocessor} subprocessor ${counts.subprocessor === 1 ? "change" : "changes"}, ${counts.document} ${counts.document === 1 ? "document" : "documents"} updated.`}
        </p>
        {shown.length > 0 && (
          <button type="button" onClick={download} className="rounded-lg border border-white/15 px-3 py-1.5 text-[12.5px] text-zinc-100 hover:border-white/30">
            Download changes (CSV)
          </button>
        )}
      </div>

      {valid && counts.subprocessor === 0 && (
        <p className="mt-2 text-[12.5px] text-zinc-400">No subprocessor was added, removed or changed in this period.</p>
      )}

      {shown.length > 0 && (
        <PhoneCollapse key={shown.length} total={shown.length} noun="changes" limit={6}>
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
