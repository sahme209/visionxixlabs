import type { Metadata } from "next";
import Link from "next/link";
import { QUESTIONNAIRE_LAST_REVIEWED } from "@/lib/trust/securityQuestionnaire";
import { QuestionnaireAssistant } from "./QuestionnaireAssistant";

export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "Questionnaire assistant — V19 Trust Center",
  description: "Paste your own security questionnaire and get the closest answers V19 already publishes, with source links, as a CSV. Runs in your browser; it never writes new answers.",
};

export default function QuestionnaireAssistantPage() {
  return (
    <div className="relative z-10 mx-auto max-w-4xl px-6 md:px-10 pt-14 pb-16 text-[13px] text-zinc-300">
      <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-500">V19 · Trust Center</p>
      <h1 className="mt-3 text-3xl font-bold tracking-[-0.02em] text-white">Answer your security questionnaire from what we publish</h1>
      <p className="mt-3 max-w-2xl text-[14px] leading-relaxed text-zinc-400">
        Paste the questions from your own questionnaire. For each one you get the closest published answer, control, document or policy, with a link to check it, and a CSV to paste back into your sheet. It only re-finds what the{" "}
        <Link href="/trust" className="underline underline-offset-2 hover:text-white">Trust Center</Link> already says. It does not write new answers, and a question with no published answer is shown as unanswered.
      </p>
      <p className="mt-2 text-[12px] text-zinc-500">Answers last reviewed {QUESTIONNAIRE_LAST_REVIEWED}. Our own answers are self-assessed, not audited.</p>
      <div className="mt-8"><QuestionnaireAssistant /></div>
      <p className="mt-10 text-[12.5px] text-zinc-500">
        Prefer the full set? Download the{" "}
        <Link href="/trust/security-questionnaire.csv" className="underline underline-offset-2 hover:text-zinc-200">pre-filled questionnaire</Link> or the{" "}
        <Link href="/trust/review-pack.zip" className="underline underline-offset-2 hover:text-zinc-200">complete security review pack</Link>.
      </p>
    </div>
  );
}
