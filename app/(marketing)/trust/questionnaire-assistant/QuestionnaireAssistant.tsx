"use client";

import Link from "next/link";
import { useState } from "react";
import {
  MAX_QUESTIONS,
  NO_MATCH_HREF,
  answerQuestionnaire,
  assistantSummary,
  assistedAnswersCsv,
  matchStrengthLabel,
  type AssistedAnswer,
} from "@/lib/trust/questionnaireAssistant";
import { trustSearchKindLabel } from "@/lib/trust/trustSearch";

const EXAMPLE = [
  "1. Do you support SAML single sign-on?",
  "2. Is customer data encrypted at rest and in transit?",
  "3. Do you have a SOC 2 Type II report?",
  "4. Where is customer data hosted?",
  "5. Is our data used to train AI models?",
].join("\n");

const STRENGTH_STYLE: Record<AssistedAnswer["strength"], string> = {
  likely: "border-white/25 text-zinc-100",
  related: "border-white/12 text-zinc-300",
  none: "border-dashed border-white/20 text-zinc-400",
};

/** Paste questions, get the closest published answers, download them as CSV. Nothing leaves the browser. */
export function QuestionnaireAssistant() {
  const [text, setText] = useState("");
  const [answers, setAnswers] = useState<AssistedAnswer[] | null>(null);
  const counts = answers ? assistantSummary(answers) : null;

  function download() {
    if (!answers) return;
    const blob = new Blob([assistedAnswersCsv(answers, window.location.origin)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "v19-questionnaire-answers.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div>
      <form
        className="surface-glass rounded-2xl p-5"
        onSubmit={(e) => {
          e.preventDefault();
          setAnswers(answerQuestionnaire(text));
        }}
      >
        <label htmlFor="questionnaire-input" className="text-[14px] font-semibold text-white">Your questions</label>
        <p id="questionnaire-help" className="mt-1 text-[12.5px] text-zinc-400">
          One question per line, or paste rows straight from your spreadsheet. Up to {MAX_QUESTIONS} questions. They stay in this browser tab and are never sent to us.
        </p>
        <textarea
          id="questionnaire-input"
          aria-describedby="questionnaire-help"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={8}
          placeholder={EXAMPLE}
          className="mt-3 w-full rounded-2xl border border-white/10 bg-transparent px-4 py-3 font-mono text-[12.5px] text-zinc-100 placeholder:text-zinc-600 focus:border-white/30 focus:outline-none"
        />
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="submit" className="min-h-10 rounded-full bg-white px-5 text-[13px] font-medium text-black hover:bg-zinc-200">Find published answers</button>
          <button type="button" onClick={() => { setText(EXAMPLE); setAnswers(answerQuestionnaire(EXAMPLE)); }} className="min-h-10 rounded-full border border-white/15 px-4 text-[12.5px] text-zinc-300 hover:bg-white/5">Try an example</button>
        </div>
      </form>

      <div aria-live="polite">
        {answers && counts && (
          <p className="mt-6 text-[13px] text-zinc-300">
            {answers.length === 0
              ? "No questions found. Put each question on its own line."
              : `${answers.length} ${answers.length === 1 ? "question" : "questions"}: ${counts.likely} likely answered, ${counts.related} related, ${counts.none} with no published answer.`}
          </p>
        )}
      </div>

      {answers && answers.length > 0 && (
        <>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={download} className="min-h-10 rounded-full border border-white/20 px-4 text-[12.5px] text-zinc-100 hover:bg-white/10">Download answers (CSV)</button>
          </div>
          <ol className="mt-4 space-y-3" aria-label="Questionnaire answers">
            {answers.map((a, i) => (
              <li key={i} className="rounded-2xl border border-white/8 px-4 py-3">
                <span className="flex flex-wrap items-baseline gap-2">
                  <span className="font-mono text-[11px] text-zinc-500">Q{i + 1}</span>
                  <span className="text-[13px] text-white">{a.question}</span>
                  <span className={`ml-auto rounded-full border px-2.5 py-0.5 text-[11px] ${STRENGTH_STYLE[a.strength]}`}>{matchStrengthLabel(a.strength)}</span>
                </span>
                {a.match ? (
                  <div className="mt-2 border-l border-white/10 pl-3">
                    <span className="flex flex-wrap items-baseline gap-2">
                      <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">{trustSearchKindLabel(a.match.kind)}</span>
                      <span className="ml-auto text-[11px] font-mono text-zinc-300">{a.match.verdict}</span>
                    </span>
                    <Link href={a.match.href} className="mt-0.5 block text-[13px] font-medium text-zinc-100 hover:underline underline-offset-2">{a.match.title}</Link>
                    <span className="mt-1 block text-[12.5px] leading-relaxed text-zinc-400">{a.match.body}</span>
                    {a.alsoSee.length > 0 && (
                      <span className="mt-2 block text-[12px] text-zinc-500">
                        Also see:{" "}
                        {a.alsoSee.map((s, j) => (
                          <span key={`${s.kind}-${s.id}`}>
                            {j > 0 && " · "}
                            <Link href={s.href} className="underline underline-offset-2 hover:text-zinc-200">{s.title}</Link>
                          </span>
                        ))}
                      </span>
                    )}
                  </div>
                ) : (
                  <p className="mt-2 text-[12.5px] text-zinc-400">
                    Nothing we publish answers this yet. <a href={NO_MATCH_HREF} className="underline underline-offset-2 hover:text-white">Ask through the Security topic</a>.
                  </p>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
