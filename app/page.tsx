import Link from "next/link";
import type { ReactNode } from "react";
import {
  ArrowRightIcon,
  ClockIcon,
  DocumentCheckIcon,
  EyeIcon,
  FingerPrintIcon,
  LinkIcon,
  ShieldCheckIcon,
} from "@heroicons/react/24/outline";
import { Navigation } from "@/components/Navigation";
import { Footer } from "@/components/Footer";
import { HomeFaq } from "@/components/marketing/HomeFaq";
import { HomepageMediaShowcase } from "@/components/marketing/HomepageMediaShowcase";
import { CinematicAxiomDemo } from "@/components/marketing/CinematicAxiomDemo";
import { AxiomPublicHero } from "@/components/marketing/AxiomPublicHero";
import { PublicFeatureSection } from "@/components/marketing/PublicFeatureSection";
import { PublicFeaturePanel } from "@/components/marketing/PublicFeaturePanel";
import { ReplacesBand } from "@/components/marketing/ReplacesBand";
import { WorksWithStrip } from "@/components/marketing/WorksWithStrip";
import { ScrollStory } from "@/components/marketing/ScrollStory";
import { GroundTruthSample } from "@/components/marketing/GroundTruthSample";
import { LaunchFilmSection } from "@/components/marketing/V19Films";

const phases = ["Window", "Scope", "Execution", "Validation", "Recovery"];

/** Why a regulated team picks V19, in the order a buyer asks. Full answers live on /why. */
const reasons = [
  { icon: ShieldCheckIcon, title: "One gate for every change", copy: "Code deploys, config files, feature flags, database, IAM and AI agent actions follow the same change windows, tickets, approvals and staged rollout." },
  { icon: EyeIcon, title: "The changes nobody approved", copy: "V19 reads your AWS, Azure, Google Cloud and Kubernetes audit logs. A production change with no approval behind it is flagged and counted." },
  { icon: FingerPrintIcon, title: "Approved means exactly this", copy: "The approval is tied to the exact commit and image that ship. Nobody approves their own deploy, and an emergency bypass needs a second owner." },
  { icon: DocumentCheckIcon, title: "Evidence your auditor can check", copy: "For any period, the regulator pack lists each control's coverage and every exception. It never marks a control passed; your auditor decides." },
  { icon: LinkIcon, title: "Little to trust on day one", copy: "No agent in your network. Deploys run in your own GitHub Actions, and watch-only mode changes nothing while you see what V19 finds." },
  { icon: ClockIcon, title: "Faster than a change board", copy: "Low-risk changes with full evidence can be approved by rule. Only risky ones wait for the people you name." },
];

// Public and static. Signed-in visitors are redirected to /control per request in proxy.ts.
export default function Home() {
  return (
    <div className="axiom-canvas min-h-screen text-white">
      <Navigation />
      {/* The hero frame's painting is the largest thing in the first view. It is a CSS
          background, so the browser only finds it after the stylesheet; these hints start it early. */}
      <link rel="preload" as="image" type="image/avif" fetchPriority="high" href="/images/marketing/axiom-painted-basin-compact-v1.avif" media="(max-width: 900px)" />
      <link rel="preload" as="image" type="image/avif" fetchPriority="high" href="/images/marketing/axiom-painted-basin-v1.avif" media="(min-width: 901px)" />
      <main>
        <AxiomPublicHero />

        <WorksWithStrip />

        <ReplacesBand />

        {/* One story, in the order a buyer asks: why it matters, how a change
            moves, what gets recorded, try it, watch it. More screens and the
            walkthrough videos live on /product. */}
        <section className="px-5 py-24 sm:px-8 lg:px-10" aria-labelledby="public-benefits-title">
          <div className="mx-auto max-w-[1080px]">
            <div className="public-section-intro"><p>Why V19</p><h2 id="public-benefits-title">Your tools show what they approved.<br/><span>V19 shows what nobody did.</span></h2></div>
            <div className="mt-10"><GroundTruthSample /></div>
            <p className="mt-3 text-[13px] leading-6 text-zinc-500">Sample data. Top: what your cloud&apos;s audit log says happened. Bottom: what was approved in V19. A change with no line down to an approval is the one nobody approved.</p>
            <div className="mt-10 grid gap-4 md:grid-cols-3">
              {reasons.map((r) => <EvidenceCard key={r.title} icon={<r.icon className="h-5 w-5" />} title={r.title} detail={r.copy} />)}
            </div>
            <p className="mt-8 text-sm leading-6 text-zinc-400"><Link href="/check" className="underline underline-offset-4 hover:text-zinc-200">See it for your own cloud in five minutes</Link>: a free 90-day check that runs in your browser, no account. <Link href="/why" className="underline underline-offset-4 hover:text-zinc-200">Every follow-up question, answered</Link>, including what V19 does not do yet. <Link href="/proof" className="underline underline-offset-4 hover:text-zinc-200">Our own release record</Link>: V19 ships V19.</p>
          </div>
        </section>

        <ScrollStory />

        <PublicFeatureSection labelledBy="public-features-title">
          <div className="public-section-intro"><p>Inside the workflow</p><h2 id="public-features-title">Frame the request.<br/><span>Follow the evidence.</span></h2></div>
          <p className="max-w-3xl text-sm leading-6 text-zinc-400">Illustrations with sample data. A recorded approval shows a person agreed; the deployment result and health checks are recorded separately, so you can tell what was approved from what actually happened.</p>
          <PublicFeaturePanel
            eyebrow="01 · Intake"
            action={{ href: "/docs/execution-plans", label: "Explore execution plans" }}
            title="Every request, fully framed."
            copy="Window, scope, execution, validation and recovery are captured before review. Recorded fields alone do not make a change ready."
            visual={<StageBoard />}
          />
          <PublicFeaturePanel
            reverse
            eyebrow="02 · History"
            action={{ href: "/docs/audit-logs", label: "Understand audit history" }}
            title="Every revision, kept."
            copy="Who changed what, and every earlier revision, stays visible for comparison and audit."
            visual={<HistoryBoard />}
          />
          <PublicFeaturePanel
            eyebrow="03 · Validation"
            action={{ href: "/docs/releaseops/readiness", label: "Read the readiness guide" }}
            title="Green is not the same as validated."
            copy="Trigger, execution, technical and functional checks, rollback and closure are judged separately. A passing workflow alone does not verify the outcome."
            visual={<ValidationBoard />}
          />
        </PublicFeatureSection>
        <div className="public-feature-followup">
          <Link href="/product#deployment-model" className="inline-flex min-h-11 items-center gap-2 text-sm text-zinc-300 underline underline-offset-4 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-4">Inspect deployment scenarios and stages <span aria-hidden="true">↗</span></Link>
        </div>

        <section aria-labelledby="workspace-preview-title" className="mx-auto max-w-[1280px] px-5 py-16 sm:px-8 lg:px-10">
          <div className="mb-8 max-w-2xl">
            <p className="text-[11px] uppercase tracking-[0.16em] text-zinc-400">Try it yourself</p>
            <h2 id="workspace-preview-title" className="mt-3 text-3xl font-medium tracking-[-0.04em] text-zinc-100 sm:text-[40px] sm:leading-[1.1]">See the workflow in context.</h2>
            <p className="mt-4 text-sm leading-7 text-zinc-400">Pick a scenario and step through it the way you would in the app. Everything here is sample data; nothing is connected and nothing runs. <Link href="/product" className="underline underline-offset-4 hover:text-zinc-200">More screens and walkthrough videos</Link> are on the product page.</p>
          </div>
          <HomepageMediaShowcase fallback={<CinematicAxiomDemo variant="hero" />} />
        </section>

        <LaunchFilmSection />

        <HomeFaq />

        <section className="mx-auto max-w-[1128px] px-6 py-24 text-center">
          <div className="craft-closing rounded-xl bg-[#171615] px-6 py-16">
            <h2 className="text-4xl leading-tight">Start with your next release.</h2>
            <p className="mx-auto mt-5 max-w-xl text-base leading-6 text-zinc-400">Free to start, no card. Install the app, connect GitHub and run your first governed deployment in about ten minutes.</p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-6">
              <Link href="/start" className="orbit-primary">Start free <ArrowRightIcon className="ml-2 h-4 w-4" /></Link>
              <Link href="/plans" className="orbit-secondary">See plans <ArrowRightIcon className="h-4 w-4" /></Link>
            </div>
          </div>
        </section>
      </main>
      <Footer showCta={false} />
    </div>
  );
}


function StageBoard() { return <div className="mx-auto max-w-xl overflow-hidden rounded-xl border border-white/10 bg-[#0a0908]/95 text-zinc-200"><div className="border-b border-white/[0.07] px-5 py-4 text-sm">Request completeness</div>{phases.map((phase, index) => <div key={phase} className="flex items-center gap-3 border-b border-white/6 px-5 py-4 last:border-0"><span className={`h-2 w-2 rounded-full ${index < 4 ? 'bg-zinc-300' : 'bg-zinc-600'}`} /><span className="text-sm">{phase}</span><span className="ml-auto text-xs text-zinc-400">{index < 4 ? 'Recorded' : 'Review required'}</span></div>)}</div>; }
function HistoryBoard() { return <div className="mx-auto max-w-xl rounded-xl border border-white/10 bg-[#0a0908]/95 p-5 text-zinc-200"><p className="text-sm font-medium">Immutable history</p>{[4,3,2].map((version, index) => <div key={version} className="mt-4 rounded-lg border border-white/[0.07] bg-white/2.5 p-4"><div className="flex justify-between"><span className="text-sm">Revision {version}</span><span className="text-xs text-zinc-400">{index === 0 ? 'Current record' : 'Superseded'}</span></div><p className="mt-2 text-xs text-zinc-400">Actor recorded · changed field names only · SHA-256 digest</p></div>)}</div>; }
function ValidationBoard() { return <div className="mx-auto grid max-w-2xl gap-px overflow-hidden rounded-xl border border-white/10 bg-black/35 text-zinc-200 sm:grid-cols-2">{[["Trigger","Workflow accepted"],["Execution","No result yet"],["Technical validation","Required"],["Functional validation","Required"],["Rollback","Instruction recorded"],["Closure","Blocked until evidence"]].map(([label,value]) => <div key={label} className="bg-[#0a0908]/95 p-5"><p className="text-xs text-zinc-400">{label}</p><p className="mt-2 text-sm">{value}</p></div>)}</div>; }
function EvidenceCard({ icon, title, detail, eyebrow }: { icon: ReactNode; title: string; detail: string; eyebrow?:string }) { return <article className="rounded-xl border border-white/6 bg-[#171615] p-7"><span className="text-zinc-400">{icon}</span>{eyebrow&&<p className="mt-5 text-sm text-zinc-400">{eyebrow}</p>}<h3 className="mt-5 text-xl font-normal leading-6">{title}</h3><p className="mt-3 text-base leading-relaxed text-zinc-400">{detail}</p></article>; }
