"use client";

/** Opens the browser print dialog, where "Save as PDF" gives a one-page PDF. No PDF library. */
export function PrintSummaryButton() {
  return (
    <button type="button" onClick={() => window.print()} className="trust-summary-noprint min-h-10 rounded-full border border-white/20 px-4 text-[12.5px] text-zinc-100 hover:bg-white/10">
      Print or save as PDF
    </button>
  );
}
