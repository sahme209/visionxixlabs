/**
 * /handbook — the engineering handbook.
 *
 * Long-form essays on the technical choices behind V19. Not blog
 * posts (those are timely + product-focused). Handbook entries are
 * timeless practice notes — the things a new engineer would read on
 * day one to understand how we work.
 */

import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRightIcon } from "@heroicons/react/24/outline";
import { Navigation } from "@/components/Navigation";
import { Footer } from "@/components/Footer";
import { SectionRail } from "@/components/motion/SectionRail";
import { PageHero } from "@/components/marketing/PageHero";
import { BuildScreens } from "@/components/marketing/ProductBento";

export const metadata: Metadata = {
  title: "Engineering Handbook — VisionXIXLabs",
  description:
    "How we build V19. Long-form notes on closed-union safety, approval-gated deploys, audit trails as a feature, and the engineering practices a small team uses to ship serious AI ops software.",
};

interface Section {
  num: string;
  topic: string;
  title: string;
  body: string;
  bullets?: readonly string[];
}

const SECTIONS: readonly Section[] = [
  {
    num: "01",
    topic: "Type safety",
    title: "Closed unions over runtime checks.",
    body: "Every state machine, every event payload, every outcome lives in a closed-union TypeScript type. The compiler is the first reviewer — if a switch statement doesn't cover every case, the build fails. This is the cheapest insurance against the most common production bug: an unexpected category we forgot to handle.",
    bullets: [
      "`type DraftStatus = \"drafted\" | \"in_review\" | \"approved\" | ...`",
      "Exhaustive switch + `assertNever()` helper at every endpoint",
      "No `any` in production code. `unknown` at boundaries, then narrowed",
    ],
  },
  {
    num: "02",
    topic: "Architecture",
    title: "Pure kernels + thin IO boundary.",
    body: "Decision logic lives in pure functions with no side effects — easy to test, easy to reason about, no need to mock anything. Database calls, network requests, file I/O all live in a single thin file per feature that composes the pure kernel with the outside world. When something breaks, it's almost always in the IO file.",
    bullets: [
      "The rule that decides whether a deploy may go ahead is a pure function",
      "One small file per feature reads the database and calls out to GitHub or the cloud",
      "Unit tests cover the decision. Integration tests cover the boundary",
    ],
  },
  {
    num: "03",
    topic: "Observability",
    title: "Best-effort audit. Never blocking.",
    body: "Every business event writes an audit entry. Side records such as usage counters and outgoing webhooks never block the event itself: if one of them is briefly unavailable, the approval still goes through and the gap is visible.",
    bullets: [
      "Audit action names are a closed union, so a typo is a compile error",
      "Audit entries are only added, never edited through the product",
      "Retention and export are set per workspace under Audit & security",
    ],
  },
  {
    num: "04",
    topic: "Deployment",
    title: "Several independent gates before production.",
    body: "A production deploy needs the environment's approval rule to be met, its checks to pass, and the exact build that was approved. Independent gates: if any one is missing, the deploy returns a typed refusal that says which, and the attempt is recorded. Defense in depth — no single switch, person or mistake ships a change on its own.",
  },
  {
    num: "05",
    topic: "Defaults",
    title: "Safe defaults. Loud opt-outs.",
    body: "Paid extras are off until someone turns them on. New Agent connectors can only read until an admin allows more. Scheduled jobs refuse to run without their secret. The system starts in the most conservative state and gets more permissive only through an explicit, audited choice. Production safety is a property of the default, not the carefulness of the operator.",
  },
  {
    num: "06",
    topic: "Schema",
    title: "Migrations as the source of truth.",
    body: "The Prisma schema file is the design surface; the migrations directory is the contract with the production database. We never edit production tables manually. If a schema change isn't in a migration file checked into source control, it didn't happen. (We learned this the hard way.)",
  },
  {
    num: "07",
    topic: "Hallmarks",
    title: "Hallmarks of code we'd merge.",
    body: "Tight scope. Comments explain WHY, not WHAT. No dead code. No commented-out blocks. No `// TODO` markers older than the sprint. Names that disambiguate from neighbors, not just describe their referent. Functions short enough that the entire signature fits on one line.",
  },
];

export default function HandbookPage() {
  return (
    <div className="axiom-canvas min-h-screen bg-[#0a0908] text-zinc-100">
      <Navigation />

      <SectionRail items={SECTIONS.map((s) => ({ id: `hb-${s.num}`, label: s.topic, num: s.num }))} />

      <main className="public-reading-marketing-page">
        <PageHero
          eyebrow="Engineering handbook"
          title="How we"
          muted="build it."
          lead={<>
          Seven practices a small team uses to ship serious AI-operations software.
          Not theory &mdash; what&apos;s in source control, what we&apos;ll defend in
          a PR review, what we&apos;ve learned to do (sometimes the hard way).
        </>}
        />

        <div className="space-y-20">
          {SECTIONS.map((s) => (
            <article key={s.num} id={`hb-${s.num}`} tabIndex={-1} className="relative scroll-mt-6">
              <div className="mb-10 h-px bg-white/[0.08]" />
              <p className="mono-label mb-5 inline-flex items-center gap-3">
                <span className="text-zinc-400 tabular-nums text-[11px]">{s.num}</span>
                <span className="h-px w-6 bg-white/10" />
                <span className="text-zinc-400">{s.topic}</span>
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-medium text-white leading-[1.06] tracking-[-0.035em] mb-5">
                {s.title}
              </h2>
              <p className="text-[16px] text-zinc-300 leading-[1.78] mb-6">{s.body}</p>
              {s.bullets && s.bullets.length > 0 && (
                <ul className="rounded-xl border border-white/[0.08] bg-[#171615] p-5 space-y-2.5">
                  {s.bullets.map((b) => (
                    <li key={b} className="flex items-start gap-3 text-[13.5px] text-zinc-300 leading-relaxed">
                      <span className="text-zinc-500 mt-1 shrink-0">·</span>
                      <span dangerouslySetInnerHTML={{ __html: b.replace(/`([^`]+)`/g, '<code class="font-mono text-zinc-400 bg-white/4 px-1.5 py-0.5 rounded-sm text-[12.5px]">$1</code>') }} />
                    </li>
                  ))}
                </ul>
              )}
            </article>
          ))}
        </div>

        <div className="mt-32 pt-12 border-t border-white/6 grid sm:grid-cols-2 gap-6">
          <div>
            <p className="mono-label mb-2">Companion pieces</p>
            <p className="font-display text-xl font-semibold text-white mb-3 leading-tight">More of the same posture.</p>
            <ul className="space-y-1.5 text-[13.5px] text-zinc-300">
              <li><Link href="/manifesto" className="hover:text-white transition-colors">/manifesto &mdash; what we believe →</Link></li>
              <li><Link href="/principles" className="hover:text-white transition-colors">/principles &mdash; how we make visual decisions →</Link></li>
              <li><Link href="/team" className="hover:text-white transition-colors">/team &mdash; how we work →</Link></li>
            </ul>
          </div>
          <div className="flex flex-col items-start sm:items-end justify-end gap-3">
            <Link
              href="/docs"
              className="inline-flex border border-white/15 bg-white/[0.02] hover:bg-white/[0.05] items-center gap-2 px-5 py-3 rounded-full text-[13.5px] font-medium tracking-tight"
            >
              Read the product docs
              <ArrowRightIcon className="h-3.5 w-3.5" />
            </Link>
            <Link
              href="/download"
              className="text-[12px] text-zinc-400 hover:text-white transition-colors"
            >
              Download the desktop app →
            </Link>
          </div>
        </div>
        <div className="mt-24"><BuildScreens /></div>
      </main>

      <Footer />
    </div>
  );
}
