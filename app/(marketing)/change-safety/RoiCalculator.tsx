"use client";

import { useMemo, useState } from "react";
import "@/components/marketing/phone-collapse.css";
import { ROI_DEFAULTS, estimateRoi, usd, type RoiInputs } from "@/lib/marketing/changeSafetyRoi";

type Field = { key: keyof RoiInputs; label: string; unit: string; step: number; percent?: boolean };

const OUTAGE_FIELDS: Field[] = [
  { key: "costPerHour", label: "Cost of one hour of downtime", unit: "USD", step: 10_000 },
  { key: "changeOutagesPerYear", label: "Outages a year caused by a change", unit: "outages", step: 1 },
  { key: "hoursPerOutage", label: "Hours each outage lasts", unit: "hours", step: 0.5 },
  { key: "caughtAtFirstStage", label: "Bad changes a health check catches at the first stage", unit: "%", step: 5, percent: true },
  { key: "firstStageShare", label: "Share of the fleet the first stage reaches", unit: "%", step: 1, percent: true },
];

const REVIEW_FIELDS: Field[] = [
  { key: "boardMembers", label: "People in your change board", unit: "people", step: 1 },
  { key: "boardHoursPerWeek", label: "Hours the board meets each week", unit: "hours", step: 0.5 },
  { key: "loadedHourlyCost", label: "Loaded cost of a person-hour", unit: "USD", step: 10 },
  { key: "autoApprovableShare", label: "Changes low-risk enough to approve automatically", unit: "%", step: 5, percent: true },
];

export function RoiCalculator() {
  const [inputs, setInputs] = useState<RoiInputs>(ROI_DEFAULTS);
  // Phones show one group of figures at a time; larger screens show both.
  const [group, setGroup] = useState<"outage" | "review">("outage");
  const result = useMemo(() => estimateRoi(inputs), [inputs]);

  const field = (f: Field) => {
    const value = f.percent ? Math.round(inputs[f.key] * 100) : inputs[f.key];
    return (
      <label key={f.key} htmlFor={`roi-${f.key}`} className="block">
        <span className="text-sm text-zinc-300">{f.label}</span>
        <span className="mt-1.5 flex items-center gap-2">
          <input
            id={`roi-${f.key}`}
            type="number"
            inputMode="decimal"
            min={0}
            step={f.step}
            value={value}
            onChange={(e) => {
              const n = Number(e.target.value);
              setInputs((prev) => ({ ...prev, [f.key]: f.percent ? n / 100 : n }));
            }}
            className="min-h-11 w-full rounded-lg border border-white/12 bg-[#0d0d0f] px-3 text-base tabular-nums text-zinc-100 focus:border-zinc-300 focus:outline-none"
          />
          <span className="w-14 shrink-0 text-xs text-zinc-500">{f.unit}</span>
        </span>
      </label>
    );
  };

  return (
    <div className="grid gap-8 lg:grid-cols-[1.1fr_0.9fr]">
      <form onSubmit={(e) => e.preventDefault()} className="roi-groups grid gap-8 md:grid-cols-2" aria-label="Your figures">
        <div className="flex gap-2 md:hidden" role="group" aria-label="Which figures to show">
          {([["outage", "Outages"], ["review", "Change board"]] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={group === key}
              onClick={() => setGroup(key)}
              className={`inline-flex min-h-11 flex-1 items-center justify-center rounded-full border px-4 text-sm ${group === key ? "border-zinc-100 bg-zinc-100 font-semibold text-zinc-950" : "border-white/15 text-zinc-300 hover:bg-white/5"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <fieldset data-current={group === "outage"} className="grid content-start gap-4">
          <legend className="mb-2 text-base font-medium text-zinc-100">Outages from changes</legend>
          {OUTAGE_FIELDS.map(field)}
        </fieldset>
        <fieldset data-current={group === "review"} className="grid content-start gap-4">
          <legend className="mb-2 text-base font-medium text-zinc-100">Change board time</legend>
          {REVIEW_FIELDS.map(field)}
        </fieldset>
        <button
          type="button"
          onClick={() => setInputs(ROI_DEFAULTS)}
          className="-mt-4 inline-flex min-h-11 w-fit items-center rounded-full border border-white/15 px-4 text-sm text-zinc-200 hover:bg-white/5 md:col-span-2"
        >
          Reset to example figures
        </button>
      </form>

      <div className="rounded-2xl border border-white/10 bg-[#111111] p-6 lg:sticky lg:top-24 lg:self-start" aria-live="polite">
        <p className="text-sm text-zinc-400">Estimated yearly saving</p>
        <p className="mt-1 text-[clamp(2.25rem,5vw,3.25rem)] font-medium tabular-nums tracking-tight text-zinc-50">{usd(result.total)}</p>
        <dl className="mt-6 divide-y divide-white/8 border-y border-white/8 text-sm">
          <div className="flex justify-between gap-4 py-3"><dt className="text-zinc-400">Change-caused downtime today</dt><dd className="tabular-nums text-zinc-200">{usd(result.lossToday)}</dd></div>
          <div className="flex justify-between gap-4 py-3"><dt className="text-zinc-400">Kept to the first stage</dt><dd className="tabular-nums text-zinc-200">{usd(result.containedSaving)}</dd></div>
          <div className="flex justify-between gap-4 py-3"><dt className="text-zinc-400">Change board time returned</dt><dd className="tabular-nums text-zinc-200">{usd(result.reviewSaving)}</dd></div>
        </dl>
        <p className="mt-4 text-xs leading-5 text-zinc-500">{result.formulas.contained}.</p>
        <p className="mt-2 text-xs leading-5 text-zinc-500">{result.formulas.review}.</p>
        <p className="mt-4 text-xs leading-5 text-zinc-500">An estimate from your own figures, not a promise. Once you use V19, the workspace reports downtime avoided from your recorded changes.</p>
      </div>
    </div>
  );
}
