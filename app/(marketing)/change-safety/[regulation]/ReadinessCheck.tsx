"use client";

/**
 * A two-minute self-check: for each change control, how does your team do it today? The answers
 * stay in the browser (nothing is sent or stored) and the result lists the gaps with what V19
 * would record for each. It is a conversation starter, not an assessment.
 */
import Link from "next/link";
import { useState } from "react";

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
  const gaps = controls.filter((c) => answers[c.key] === "partly" || answers[c.key] === "no");
  const strong = controls.filter((c) => answers[c.key] === "yes").length;
  return { answered: answered.length, total: controls.length, strong, gaps };
}

export function ReadinessCheck({ short, controls }: { short: string; controls: ReadonlyArray<ReadinessControl> }) {
  const [answers, setAnswers] = useState<Record<string, ReadinessAnswer | undefined>>({});
  const s = readinessSummary(controls, answers);
  const done = s.answered === s.total;
  return (
    <div>
      <ol className="space-y-3">
        {controls.map((c, i) => (
          <li key={c.key} className="rounded-2xl border border-white/8 p-4">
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
                      <input id={id} type="radio" name={`ready-${c.key}`} value={o.value} checked={checked} onChange={() => setAnswers((a) => ({ ...a, [c.key]: o.value }))} className="sr-only" />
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
                <p className="mt-2 text-sm text-zinc-400">Where an auditor is likely to ask for more, and what V19 would record:</p>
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
              <button type="button" onClick={() => setAnswers({})} className="inline-flex min-h-10 items-center rounded-full border border-white/15 px-4 text-sm text-zinc-200 hover:bg-white/5">Start over</button>
            </div>
          </>
        )}
        <p className="mt-4 text-xs text-zinc-500">Your answers stay in this browser; nothing is sent or saved. This is a quick self-check, not an assessment or legal advice.</p>
      </div>
    </div>
  );
}
