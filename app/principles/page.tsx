/**
 * /principles — design principles surface. Companion to /manifesto.
 *
 * /manifesto = what we believe about the product.
 * /principles = how we make visual + interaction decisions.
 *
 * Declarative content. Each principle is a single
 * statement with a brief explanation. No bordered cards on the
 * statements themselves — only the example screenshots get framed.
 */

import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRightIcon } from "@heroicons/react/24/outline";
import { Navigation } from "@/components/Navigation";
import { Footer } from "@/components/Footer";
import { SectionRail } from "@/components/motion/SectionRail";
import { PageHero } from "@/components/marketing/PageHero";
import { DesignScreens } from "@/components/marketing/ProductBento";

export const metadata: Metadata = {
  title: "Design Principles — VisionXIXLabs",
  description:
    "How VisionXIXLabs makes visual and interaction decisions. Eight design principles — restraint, repetition, materials, hierarchy, motion, color, density, honesty.",
};

interface Principle {
  num: string;
  title: string;
  rule: string;
  detail: string;
  example?: string;
}

const PRINCIPLES: readonly Principle[] = [
  {
    num: "01",
    title: "Restraint",
    rule: "Remove what doesn't earn its place.",
    detail: "Every accent, every animation, every gradient is asked: 'what would the page lose if this were gone?' If the answer is 'not much', it goes. The first edit is almost always a subtraction.",
  },
  {
    num: "02",
    title: "Repetition",
    rule: "Brand consistency is design discipline at scale.",
    detail: "Every page hero shares the same typography and spacing. Every card uses a consistent neutral surface. Every primary CTA uses the same physics. Nothing is bespoke unless bespoke is the point — and bespoke is almost never the point.",
  },
  {
    num: "03",
    title: "Materials",
    rule: "Opaque surfaces. Clear edges.",
    detail: "Use near-black opaque panels, restrained borders, and clear spacing to establish depth. Reading surfaces stay quiet and legible. Blur and layered glass are not the default material for the public website.",
  },
  {
    num: "04",
    title: "Hierarchy",
    rule: "Few sizes, few weights, three greys.",
    detail: "A headline, a lead and body text, with nothing under 12 pixels. Weights 400, 500 and 600 only. Text uses three greys: primary, secondary and quiet. Labels are sentence case in the same typeface, never tracked capitals or code type.",
  },
  {
    num: "05",
    title: "Motion",
    rule: "Quick, quiet, and only when asked.",
    detail: "Hover answers in 120 ms, menus and panels in 180 ms, layout changes in 240 ms, all on one easing curve. Motion answers what a person did. Nothing moves on its own except one hero moment, and reduced motion turns that off.",
  },
  {
    num: "06",
    title: "Color",
    rule: "Neutral by default.",
    detail: "The public interface uses near-black structure, white primary text, and warm neutral secondary text. Original artwork can retain its color. Labels and icons must explain state; color alone is never the only way to identify success, warning, or failure.",
  },
  {
    num: "07",
    title: "Density",
    rule: "Balanced, on one spacing scale.",
    detail: "Spacing comes from one scale: 4, 8, 12, 16, 24, 32 and 48 pixels. Columns line up, grids fill their last row and neither side of a two-column section is left empty. Balance beats extra whitespace.",
  },
  {
    num: "08",
    title: "Honesty",
    rule: "Design must tell the truth about state.",
    detail: "A live thing shows a small status dot, a disabled one is greyed and says why, a loading one shows its shape. Don't disguise an inactive feature as active just because it looks better. The product page should accurately reflect what shipped.",
  },
];

export default function PrinciplesPage() {
  return (
    <div className="axiom-canvas min-h-screen bg-[#0a0908] text-zinc-100">
      <Navigation />

      <SectionRail items={PRINCIPLES.map((p) => ({ id: `principle-${p.num}`, label: p.title, num: p.num }))} />

      <main className="public-reading-marketing-page">
        <PageHero
          eyebrow="Design principles"
          title="How we make"
          muted="visual decisions."
          lead={<>
          Eight principles &mdash; the rules behind every page, every component,
          every animation. Companion to{" "}
          <Link href="/manifesto" className="text-zinc-300 underline underline-offset-4 hover:text-zinc-100">
            our manifesto
          </Link>
          : that one is what we believe about the product; this one is how we
          decide what to ship.
        </>}
        />

        <div className="space-y-24">
          {PRINCIPLES.map((p) => (
            <article key={p.num} id={`principle-${p.num}`} tabIndex={-1} className="relative scroll-mt-6">
              <div className="mb-10 h-px bg-white/[0.08]" />
              <p className="mono-label mb-5 inline-flex items-center gap-3">
                <span className="text-zinc-400 tabular-nums text-[11px]">{p.num}</span>
                <span className="h-px w-6 bg-white/10" />
                <span className="text-zinc-400">{p.title}</span>
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-medium text-white leading-[1.06] tracking-[-0.035em] mb-5">
                {p.rule}
              </h2>
              <p className="text-[16px] text-zinc-300 leading-[1.78] max-w-2xl">
                {p.detail}
              </p>
            </article>
          ))}
        </div>

        <div className="mt-32 pt-16 border-t border-white/6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div>
            <p className="mono-label mb-2">Companion piece</p>
            <p className="font-display text-xl font-semibold text-white">Our manifesto: what we believe about the product.</p>
          </div>
          <Link
            href="/manifesto"
            className="inline-flex border border-white/15 bg-white/[0.02] hover:bg-white/[0.05] items-center gap-2 px-5 py-3 rounded-full text-[13.5px] font-medium tracking-tight shrink-0"
          >
            Read the manifesto
            <ArrowRightIcon className="h-3.5 w-3.5" />
          </Link>
        </div>
        <div className="mt-24"><DesignScreens /></div>
      </main>

      <Footer />
    </div>
  );
}
