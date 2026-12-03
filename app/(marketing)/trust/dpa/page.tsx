import type { Metadata } from "next";
import Link from "next/link";
import { DPA_ANNEXES, DPA_INTRO, DPA_LAST_REVIEWED, DPA_SECTIONS, DPA_SIGNING_NOTE, DPA_VERSION, type DpaSection } from "@/lib/trust/dpaTemplate";

export const metadata: Metadata = {
  title: "Data Processing Agreement template — V19",
  description: "The data processing agreement template for the hosted V19 service: processor terms, security measures, subprocessors, breach notice and international transfers.",
};

function Block({ section }: { section: DpaSection }) {
  return (
    <section id={section.id} aria-labelledby={`${section.id}-heading`} className="mt-8">
      <h2 id={`${section.id}-heading`} className="text-lg font-semibold text-white">{section.title}</h2>
      {section.paragraphs.map((p) => <p key={p.slice(0, 40)} className="mt-3 text-[14px] leading-relaxed text-zinc-300">{p}</p>)}
      {section.items && <ul className="mt-3 list-disc space-y-2 pl-5 text-[14px] leading-relaxed text-zinc-300">{section.items.map((i) => <li key={i.slice(0, 40)}>{i}</li>)}</ul>}
    </section>
  );
}

export default function DpaTemplatePage() {
  return (
    <div className="public-reading-page mx-auto max-w-3xl px-6 pb-20 pt-16 md:px-10">
      <p className="text-[12px] font-mono uppercase tracking-wider text-zinc-400"><Link href="/trust#dpa" className="hover:text-zinc-200">Trust Center</Link> · Template version {DPA_VERSION} · Last reviewed {DPA_LAST_REVIEWED}</p>
      <h1 className="mt-3 text-3xl font-bold tracking-[-0.02em] md:text-4xl">Data Processing Agreement</h1>
      <p className="mt-4 rounded-2xl border border-white/10 bg-white/3 p-4 text-[13.5px] leading-relaxed text-zinc-200">{DPA_SIGNING_NOTE}</p>
      <div className="mt-4 flex flex-wrap gap-3 text-[13px]">
        <a href="/trust/dpa.md" download className="inline-flex items-center rounded-full bg-white px-4 py-2 font-medium text-zinc-950 transition hover:bg-zinc-200">Download template (Markdown)</a>
        <Link href="/contact?intent=security" className="inline-flex items-center rounded-full border border-white/10 px-4 py-2 text-zinc-200 transition hover:bg-white/6">Request a signed copy</Link>
        <Link href="/trust#subprocessors" className="inline-flex items-center rounded-full border border-white/10 px-4 py-2 text-zinc-200 transition hover:bg-white/6">Current subprocessors</Link>
      </div>
      <p className="mt-8 text-[14px] leading-relaxed text-zinc-300">{DPA_INTRO}</p>
      {DPA_SECTIONS.map((s) => <Block key={s.id} section={s} />)}
      {DPA_ANNEXES.map((s) => <Block key={s.id} section={s} />)}
    </div>
  );
}
