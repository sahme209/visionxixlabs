import type { Metadata } from "next";
import Link from "next/link";
import {
  DATA_PROTECTION_LAST_REVIEWED,
  DATA_PROTECTION_NOT_PROMISED,
  DATA_PROTECTION_SECTIONS,
} from "@/lib/trust/dataProtection";

export const metadata: Metadata = {
  title: "How V19 protects your data — V19 Trust Center",
  description: "In plain words: what V19 keeps and how it is encrypted, what is taken out before anything reaches an AI model, when someone at V19 looks at your workspace, and how to delete it yourself with a signed receipt.",
};

export default function DataProtectionPage() {
  return (
    <div className="relative z-10 mx-auto max-w-4xl px-6 md:px-10 pt-14 pb-20 text-[14px] leading-relaxed text-zinc-300">
      <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-500">V19 · Trust Center</p>
      <h1 className="mt-3 text-3xl md:text-4xl font-bold tracking-[-0.02em] text-white">How V19 protects your data</h1>
      <p className="mt-3 max-w-2xl text-zinc-400">
        The short version, without jargon: what we keep, how it is locked, what never reaches an AI model, when we look at it and how you take it back. Last reviewed {DATA_PROTECTION_LAST_REVIEWED}.
      </p>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Link href="/trust#controls" className="public-feature-action !mt-0">See every control</Link>
        <Link href="/contact?topic=security" className="min-h-10 inline-flex items-center rounded-full border border-white/10 px-4 text-[13px] text-zinc-300 hover:bg-white/5">Ask a security question</Link>
      </div>

      {DATA_PROTECTION_SECTIONS.map((section) => (
        <section key={section.id} aria-labelledby={section.id} className="mt-12">
          <h2 id={section.id} className="scroll-mt-24 text-xl font-semibold text-white">{section.heading}</h2>
          <p className="mt-2 text-zinc-400">{section.intro}</p>
          <ul className="mt-4 space-y-4">
            {section.points.map((p) => (
              <li key={p.id} id={p.id} className="scroll-mt-24 rounded-2xl border border-white/10 bg-white/[0.02] p-5">
                <h3 className="text-[15px] font-semibold text-white">{p.title}</h3>
                <p className="mt-1.5 text-zinc-400">{p.body}</p>
                {p.href ? <Link href={p.href} className="mt-2 inline-block text-[13px] text-zinc-200 underline underline-offset-2 hover:text-white">{p.linkText}</Link> : null}
              </li>
            ))}
          </ul>
        </section>
      ))}

      <section aria-labelledby="data-not-promised" className="mt-12">
        <h2 id="data-not-promised" className="text-xl font-semibold text-white">What we don&apos;t promise</h2>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-zinc-400">
          {DATA_PROTECTION_NOT_PROMISED.map((line) => <li key={line}>{line}</li>)}
        </ul>
      </section>
    </div>
  );
}
