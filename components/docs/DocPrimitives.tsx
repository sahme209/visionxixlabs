import Image from "next/image";
import type { ReactNode } from "react";
import Link from "next/link";
import { DocSequenceNav } from "./DocSequenceNav";
import {
  CheckCircleIcon,
  ExclamationTriangleIcon,
  InformationCircleIcon,
  LightBulbIcon,
  ShieldCheckIcon,
  ArrowRightIcon,
} from "@heroicons/react/24/outline";

type CalloutVariant = "info" | "safe" | "warning" | "tip";

const CALLOUT_CONFIG: Record<
  CalloutVariant,
  { icon: typeof InformationCircleIcon; iconClass: string; bgClass: string; borderClass: string; labelClass: string; label: string }
> = {
  info: { icon: InformationCircleIcon, iconClass: "text-blue-400", bgClass: "bg-blue-500/4", borderClass: "border-blue-500/15", labelClass: "text-blue-400", label: "Info" },
  safe: { icon: ShieldCheckIcon, iconClass: "text-emerald-400", bgClass: "bg-emerald-500/4", borderClass: "border-emerald-500/15", labelClass: "text-emerald-400", label: "Safe by default" },
  warning: { icon: ExclamationTriangleIcon, iconClass: "text-zinc-400", bgClass: "bg-white/4", borderClass: "border-white/15", labelClass: "text-zinc-400", label: "Heads up" },
  tip: { icon: LightBulbIcon, iconClass: "text-zinc-300", bgClass: "bg-white/2", borderClass: "border-white/9", labelClass: "text-zinc-300", label: "Tip" },
};

/** Inline trust/info/warning/tip callout used throughout docs. */
export function Callout({
  variant = "info",
  title,
  children,
}: {
  variant?: CalloutVariant;
  title?: string;
  children: ReactNode;
}) {
  const c = CALLOUT_CONFIG[variant];
  const Icon = c.icon;
  return (
    <div className={`rounded-xl border ${c.borderClass} ${c.bgClass} p-4 my-5`}>
      <div className="flex items-start gap-3">
        <Icon className={`h-4 w-4 ${c.iconClass} mt-0.5 shrink-0`} />
        <div className="flex-1 min-w-0">
          <p className={`text-[10px] font-semibold ${c.labelClass} uppercase tracking-wider mb-1`}>
            {title ?? c.label}
          </p>
          <div className="text-sm text-zinc-300 leading-relaxed [&_a]:text-white [&_a]:underline [&_a:hover]:text-zinc-300 [&_code]:font-mono [&_code]:text-[12px] [&_code]:bg-black/40 [&_code]:border [&_code]:border-white/6 [&_code]:rounded-sm [&_code]:px-1.5 [&_code]:py-0.5">
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Section block with anchored h2 heading. */
export function DocSection({ id, title, kicker, children, focusHeading = false }: {
  id?: string;
  title: string;
  kicker?: string;
  children: ReactNode;
  focusHeading?: boolean;
}) {
  return (
    <section id={focusHeading ? undefined : id} className="mb-12 scroll-mt-24">
      {kicker && (
        <p className="text-[10px] font-semibold text-zinc-300 uppercase tracking-widest mb-2">{kicker}</p>
      )}
      <h2 id={focusHeading ? id : undefined} tabIndex={focusHeading ? -1 : undefined}
        className="scroll-mt-24 text-2xl md:text-3xl font-medium text-zinc-100 tracking-[-0.04em] mb-5">
        {title}
      </h2>
      <div className="space-y-4 text-zinc-300 leading-relaxed">{children}</div>
    </section>
  );
}

/** A step number + title + body, for procedural docs. */
export function Step({ id, number, title, children }: { id?: string; number: number; title: string; children: ReactNode }) {
  return (
    <div className="relative pl-12 mb-6">
      <div className="absolute left-0 top-0 w-9 h-9 rounded-xl bg-white/5 border border-white/12 flex items-center justify-center font-mono font-bold text-sm text-zinc-300">
        {number}
      </div>
      <h3 id={id} className={`text-base font-bold text-white mb-2 mt-0.5${id ? " scroll-mt-24" : ""}`}>{title}</h3>
      <div className="text-sm text-zinc-400 leading-relaxed space-y-3 [&_p]:leading-relaxed">{children}</div>
    </div>
  );
}

/** Mono code block for shell snippets or config examples. */
export function CodeBlock({ language, children }: { language?: string; children: string }) {
  return (
    <pre tabIndex={0} role="region" aria-label={language ? `${language} example` : "Code example"} className="rounded-lg bg-black/40 border border-white/6 p-4 overflow-x-auto text-[12px] leading-relaxed text-zinc-200 my-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-zinc-300">
      {language && (
        <span className="block text-[9px] text-zinc-400 uppercase tracking-widest mb-2 font-sans not-italic">
          {language}
        </span>
      )}
      <code className="font-mono whitespace-pre-wrap wrap-anywhere">{children}</code>
    </pre>
  );
}

/** Standard top of every doc page — Axiom-style: numbered eyebrow + coral
 *  underline on the title's last word + soft coral aurora behind the
 *  header. Cascades to every /docs/* page.
 */
export function DocHeader({
  kicker,
  title,
  summary,
  number,
}: {
  kicker?: string;
  title: string;
  summary: string;
  /** Optional Axiom-style index marker — "01", "02", etc. Falls back to "—". */
  number?: string;
}) {
  return (
    <header className="public-doc-header relative mb-12">
      {kicker && (
        <p className="mb-4 inline-flex items-center gap-3 text-[11px] font-medium uppercase tracking-[0.18em] text-zinc-400">
          <span className="tabular-nums text-zinc-400">{number ?? "—"}</span>
          <span className="h-px w-6 bg-white/15" />
          {kicker}
        </p>
      )}
      <h1 className="mb-5 text-4xl font-medium leading-[1.05] tracking-[-0.045em] text-zinc-100 sm:text-5xl">
        {title}
      </h1>
      <p className="max-w-3xl text-base leading-7 text-zinc-400">{summary}</p>
    </header>
  );
}

/** Trust-question grid that appears on most product flow docs. */
export function TrustGrid({
  items,
}: {
  items: { question: string; answer: string }[];
}) {
  return (
    <div className="grid sm:grid-cols-2 gap-3 my-6">
      {items.map((item) => (
        <div key={item.question} className="rounded-xl border border-white/6 bg-white/2 p-4">
          <p className="text-[10px] font-semibold text-emerald-400 uppercase tracking-widest mb-2 inline-flex items-center gap-1.5">
            <CheckCircleIcon className="h-3 w-3" />
            {item.question}
          </p>
          <p className="text-sm text-zinc-300 leading-relaxed">{item.answer}</p>
        </div>
      ))}
    </div>
  );
}

/** Bottom-of-page navigation showing previous and next doc pages. */
/** Previous/Next links. The order comes from the docs sidebar, so every guide's neighbours agree. */
export function DocFooterNav(_legacy?: { prev?: { href: string; label: string }; next?: { href: string; label: string } }) {
  return <DocSequenceNav />;
}

/** Bottom "Was this page helpful?" + contact card. */
export function DocFeedback() {
  return (
    <div className="mt-8 rounded-xl border border-white/6 bg-white/2 p-4 flex items-center justify-between flex-wrap gap-3">
      <div>
        <p className="text-sm font-semibold text-white mb-0.5">Still blocked?</p>
        <p className="text-xs text-zinc-400">Include the failed step and error. Never send a password, token, or cloud secret.</p>
      </div>
      <Link
        href="/contact"
        className="inline-flex items-center gap-2 px-4 py-2 border border-white/10 text-zinc-300 rounded-full text-xs font-semibold hover:bg-white/5 hover:border-white/20 transition-colors"
      >
        Open support request
        <ArrowRightIcon className="h-3.5 w-3.5" />
      </Link>
    </div>
  );
}

/** Product screenshot with honest labelling: captures use synthetic example records. */
export function DocFigure({ src, alt, caption, width = 1600, height = 1067 }: { src: string; alt: string; caption: string; width?: number; height?: number }) {
  return (
    <figure className="my-6">
      <Image src={src} width={width} height={height} sizes="(min-width: 1024px) 760px, 100vw" className="h-auto w-full rounded-lg border border-white/10" alt={alt} />
      <figcaption className="mt-2 text-xs text-zinc-400">{caption}</figcaption>
    </figure>
  );
}

/**
 * Short product clip with a still poster. Never autoplays: the reader starts it,
 * so reduced-motion preferences and data budgets are respected. Captures use sample records.
 */
export function DocVideo({ src, poster, label, caption, width = 1280, height = 800 }: { src: string; poster: string; label: string; caption: string; width?: number; height?: number }) {
  return (
    <figure className="my-6">
      <video src={src} poster={poster} width={width} height={height} controls muted loop playsInline preload="none" aria-label={label} className="h-auto w-full rounded-lg border border-white/10 bg-black" />
      <figcaption className="mt-2 text-xs text-zinc-400">{caption}</figcaption>
    </figure>
  );
}

/**
 * The four answers a reader wants before the details: where it lives, who can use it, what it will never do,
 * and what it costs. One quiet strip under the header; each guide fills it from its own facts.
 */
export function DocGlance({ items }: { items: { label: string; text: ReactNode }[] }) {
  return (
    <dl className="doc-glance my-8 grid gap-px overflow-hidden rounded-xl border border-white/8 bg-white/6 sm:grid-cols-2 lg:grid-cols-4">
      {items.map((item) => (
        <div key={item.label} className="bg-[#111111] p-4">
          <dt className="text-xs font-medium text-zinc-400">{item.label}</dt>
          <dd className="mt-1.5 text-sm leading-6 text-zinc-200">{item.text}</dd>
        </div>
      ))}
    </dl>
  );
}
