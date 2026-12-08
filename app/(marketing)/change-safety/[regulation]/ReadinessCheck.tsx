"use client";

/**
 * A two-minute self-check: for each change control, how does your team do it today? The answers
 * stay in the browser (nothing is sent or stored) and the result lists the gaps with what V19
 * would record for each. It is a conversation starter, not an assessment.
 */
import Link from "next/link";
import { useState } from "react";
import "./readiness-check.css";

export type ReadinessAnswer = "yes" | "partly" | "no";

export interface ReadinessControl {
  key: string;
  name: string;
  reference: string;
  question: string;
  v19: string;
}

const OPTIONS: ReadonlyArray<{ value: ReadinessAnswer; label: string }> = [
  { value: "yes", label: "Yes, every time" },
  { value: "partly", label: "Sometimes" },
  { value: "no", label: "No" },
];

export function readinessSummary(controls: ReadonlyArray<ReadinessControl>, answers: Readonly<Record<string, ReadinessAnswer | undefined>>) {
  const answered = controls.filter((c) => answers[c.key]);
  // Not done today comes first: that is where an auditor will press hardest.
  const missingList = controls.filter((c) => answers[c.key] === "no");
  const sometimesList = controls.filter((c) => answers[c.key] === "partly");
  const strong = controls.filter((c) => answers[c.key] === "yes").length;
  return { answered: answered.length, total: controls.length, strong, missing: missingList.length, sometimes: sometimesList.length, gaps: [...missingList, ...sometimesList] };
}

const ANSWER_TEXT: Record<ReadinessAnswer, string> = { yes: "Yes, every time", partly: "Sometimes", no: "No" };

function csvCell(value: string): string {
  // A leading =, +, - or @ would run as a formula in a spreadsheet, so it is quoted away.
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * The visitor's own answers as a CSV, built in the browser for their notes or a conversation with
 * their auditor. It says plainly that it is a self-check, not an assessment.
 */
export function readinessCsv(short: string, controls: ReadonlyArray<ReadinessControl>, answers: Readonly<Record<string, ReadinessAnswer | undefined>>): string {
  const header = ["Framework", "Reference", "Control", "Question", "Your answer", "What V19 would record"];
  const rows = controls.map((c) => [short, c.reference || "", c.name, c.question, answers[c.key] ? ANSWER_TEXT[answers[c.key]!] : "Not answered", c.v19]);
  const note = [`${short} change-management self-check. Your own answers, not an assessment or legal advice. Nothing was sent to V19.`];
  return [note, header, ...rows].map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
}

export function ReadinessCheck({ short, controls }: { short: string; controls: ReadonlyArray<ReadinessControl> }) {
  const [answers, setAnswers] = useState<Record<string, ReadinessAnswer | undefined>>({});
  // Phones show one question at a time (CSS below 768px); desktop shows the whole list.
  const [step, setStep] = useState(0);
  const s = readinessSummary(controls, answers);
  const done = s.answered === s.total;
  const answer = (i: number, key: string, value: ReadinessAnswer) => {
    const next = { ...answers, [key]: value };
    setAnswers(next);
    const after = controls.findIndex((c, j) => j > i && !next[c.key]);
    const before = controls.findIndex((c) => !next[c.key]);
    setStep(after >= 0 ? after : before >= 0 ? before : i);
  };
  const download = () => {
    const blob = new Blob([readinessCsv(short, controls, answers)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `v19-${short.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-self-check.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3 md:hidden">
        <p className="text-[13px] tabular-nums text-zinc-400" aria-live="polite">Question {step + 1} of {controls.length}</p>
        <div className="flex gap-2">
          <button type="button" onClick={() => setStep((n) => Math.max(0, n - 1))} disabled={step === 0} className="inline-flex min-h-10 items-center rounded-full border border-white/12 px-4 text-[13px] text-zinc-200 disabled:opacity-40">Back</button>
          <button type="button" onClick={() => setStep((n) => Math.min(controls.length - 1, n + 1))} disabled={step === controls.length - 1} className="inline-flex min-h-10 items-center rounded-full border border-white/12 px-4 text-[13px] text-zinc-200 disabled:opacity-40">Next</button>
        </div>
      </div>
      <ol className="readiness-steps space-y-3">
        {controls.map((c, i) => (
          <li key={c.key} data-current={i === step ? "true" : "false"} className="rounded-2xl border border-white/8 p-4">
            <fieldset>
              <legend className="text-sm text-zinc-200">
                <span className="mr-2 font-mono text-xs text-zinc-500">{i + 1}.</span>{c.question}
                {c.reference && <span className="ml-2 font-mono text-xs text-zinc-500">{short} {c.reference}</span>}
              </legend>
              <div className="mt-3 flex flex-wrap gap-2">
                {OPTIONS.map((o) => {
                  const id = `ready-${c.key}-${o.value}`;
                  const checked = answers[c.key] === o.value;
                  return (
                    <label key={o.value} htmlFor={id} className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-full border px-4 text-[13px] transition ${checked ? "border-white/40 bg-white/10 text-white" : "border-white/10 text-zinc-300 hover:bg-white/5"}`}>
                      <input id={id} type="radio" name={`ready-${c.key}`} value={o.value} checked={checked} onChange={() => answer(i, c.key, o.value)} className="sr-only" />
                      {o.label}
                    </label>
                  );
                })}
              </div>
            </fieldset>
          </li>
        ))}
      </ol>

      <div role="status" aria-live="polite" className="mt-6 rounded-2xl border border-white/10 bg-white/[0.03] p-5">
        <div aria-hidden="true" className="mb-4 flex gap-1">
          {controls.map((c) => {
            const a = answers[c.key];
            const tone = a === "yes" ? "bg-zinc-100" : a === "partly" ? "bg-zinc-400" : a === "no" ? "bg-zinc-600" : "bg-white/10";
            return <span key={c.key} title={c.name} className={`h-1.5 flex-1 rounded-full ${tone}`} />;
          })}
        </div>
        {s.answered === 0 ? (
          <p className="text-sm text-zinc-400">Answer the questions above to see where an auditor is likely to ask for more evidence.</p>
        ) : (
          <>
            <p className="text-base text-zinc-100">
              {done ? `${s.strong} of ${s.total} controls answered “every time”.` : `${s.answered} of ${s.total} answered so far.`}
              {done && s.gaps.length === 0 && " Your process already covers each control; V19 can keep the evidence for you without extra work."}
            </p>
            {s.gaps.length > 0 && (
              <>
                <p className="mt-2 text-sm text-zinc-400">
                  {[s.missing ? `${s.missing} not done today` : "", s.sometimes ? `${s.sometimes} done sometimes` : ""].filter(Boolean).join(", ")}. Where an auditor is likely to ask for more, most pressing first, and what V19 would record:
                </p>
                <ul className="mt-3 space-y-3">
                  {s.gaps.map((g) => (
                    <li key={g.key} className="text-sm leading-6">
                      <span className="block text-zinc-200">{g.name}{answers[g.key] === "no" ? " — not done today" : " — done sometimes"}</span>
                      <span className="block text-zinc-400">{g.v19}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <div className="mt-5 flex flex-wrap gap-3">
              <Link href="/auth/signin?callbackUrl=%2Fcontrol%2Finsights" className="inline-flex min-h-10 items-center rounded-full bg-zinc-100 px-4 text-sm font-semibold text-zinc-950 hover:bg-white">Start free</Link>
              <button type="button" onClick={download} className="inline-flex min-h-10 items-center rounded-full border border-white/15 px-4 text-sm text-zinc-200 hover:bg-white/5">Download your answers (CSV)</button>
              <button type="button" onClick={() => { setAnswers({}); setStep(0); }} className="inline-flex min-h-10 items-center rounded-full border border-white/15 px-4 text-sm text-zinc-200 hover:bg-white/5">Start over</button>
            </div>
          </>
        )}
        <p className="mt-4 text-xs text-zinc-500">Your answers stay in this browser; nothing is sent or saved. The download is made on your device. This is a quick self-check, not an assessment or legal advice.</p>
      </div>
    </div>
  );
}
