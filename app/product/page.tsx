import type { Metadata } from "next";
import { ShortFilmsSection } from "@/components/marketing/V19Films";
import { HeroAppDemo } from "@/components/marketing/v19demo/HeroAppDemo";
import { DemoStage } from "@/components/marketing/v19demo/DemoStage";
import { ScreenShowcase } from "@/components/marketing/ScreenShowcase";
import { TiltShot } from "@/components/marketing/TiltShot";
import Image from "next/image";
import Link from "next/link";
import { Footer } from "@/components/Footer";
import { Navigation } from "@/components/Navigation";
import { WorkflowEvidenceMap } from "@/components/marketing/WorkflowEvidenceMap";
import { CinematicAxiomDemo } from "@/components/marketing/CinematicAxiomDemo";
import { PublicFeaturePanel } from "@/components/marketing/PublicFeaturePanel";
import { PageHero } from "@/components/marketing/PageHero";
import { ControlPlaneModel } from "@/components/marketing/ControlPlaneModel";
import { ProductTour } from "@/components/marketing/ProductTour";
import { OpenWaterSample } from "@/components/marketing/OpenWaterSample";
import { PageSectionNav } from "@/components/marketing/PageSectionNav";
import { ArchitectureMap } from "@/components/docs/ArchitectureMap";
import { GovernedDeploymentModel } from "@/components/marketing/GovernedDeploymentModel";
import { GovernanceAssembly } from "@/components/marketing/GovernanceAssembly";
import { ConfigPromotionDemo } from "@/components/marketing/ConfigPromotionDemo";
import { CheckGateDemo } from "@/components/marketing/CheckGateDemo";
import { PolicyChangeDemo } from "@/components/marketing/PolicyChangeDemo";
import { ReleaseFlowDiagram } from "@/components/marketing/ReleaseFlowDiagram";
import { ProductChapters } from "@/components/marketing/ProductChapters";
import { ProductDisclosure } from "@/components/marketing/ProductDisclosure";
import { OperateScreens } from "@/components/marketing/ProductBento";

export const metadata: Metadata = {
  title: "V19 product",
  description: "One system for the whole release: deploys, change tickets, approvals and audit evidence, in place of a separate tool for each. Your code and CI jobs stay where they are.",
};

const BOUNDARIES = [
  ["GitHub", "Where your code and deployment workflows live. V19 reads each repository through a repository-scoped app and dispatches a workflow only after its gates pass."],
  ["Desktop app", "Where people work day to day: deployments, tickets, the Agent, repositories and batches. Every consequential action waits for the right approval."],
  ["Web cockpit", "The same workspace in the browser: governance, runs, variables, checks, members, billing and audit. Owners and admins set the rules here."],
];

const PILLARS = [
  ["AI", "Ask about a selected repository and inspect proposed actions. Tools and permissions depend on your version and workflow."],
  ["Governance", "The exact proposal, an independent review, a separate deployment step and the recorded outcome, all kept in view and in the audit log."],
  ["Integrations", "GitHub, your CI, Jira or ServiceNow, Airflow and your monitoring tools feed each release decision. Each integration page says whether it is live or still in preview."],
];

export default function ProductPage() {
  return (
    <div className="axiom-canvas min-h-screen text-zinc-100">
      <Navigation />
      <main className="overflow-hidden pt-16">
        <section className="border-b border-white/[0.07] px-5 pb-14 pt-16 sm:px-8 sm:pt-24 lg:px-10 lg:pb-20">
          <div className="mx-auto max-w-[1200px]">
            <PageHero eyebrow="One system for every release" title="Deployment decisions." muted="Clear from the start." lead="The deploy, the change ticket, the approval and the evidence live in one place, in the desktop app and the web cockpit, where you used to run a separate tool for each. Free to start." actions={<>
              <Link href="/download" className="orbit-primary">Download V19</Link>
              <Link href="/docs/approval-workflow" className="orbit-secondary">Read the workflow guide <span aria-hidden="true">↗</span></Link>
            </>} />
            <DemoStage caption={<>Try the two-person rule: approve as yourself, then as a second admin. Sample data; nothing is deployed.</>}><HeroAppDemo initialTab="deployments" initialApproval="requested" autoplay={false} /></DemoStage>
            <div role="group" aria-labelledby="workflow-overview" className="mt-20">
              <h2 id="workflow-overview" className="sr-only">Conceptual release workflow</h2>
              <WorkflowEvidenceMap />
            </div>
          </div>
        </section>

        <PageSectionNav items={[
          { href: "#surfaces", label: "Surfaces" },
          { href: "#short-films-title", label: "Films" },
          { href: "#release-flow", label: "How it is governed" },
          { href: "#change-windows", label: "Change windows" },
          { href: "#scripted-preview", label: "Try it" },
          { href: "#product-needs-title", label: "Needs you" },
          { href: "#operate-screens-title", label: "Screens" },
        ]} />

        <section id="surfaces" className="public-feature-section public-product-features" aria-label="Product surfaces and agent governance">
          <PublicFeaturePanel eyebrow="Intentional boundaries" title="The right surface for each job." headingLevel="h2" visualLabel="Product surfaces · explanatory diagram"
            copy="One workspace, two ways in. The desktop app is where releases happen; the web cockpit is where owners and admins set the rules and review the record."
            visual={<div className="public-boundary-list">{BOUNDARIES.map(([title, detail]) => <div key={title}><h3>{title}</h3><p>{detail}</p></div>)}</div>}
            action={{ href: "/docs/surfaces", label: "Compare product surfaces" }} />
          <PublicFeaturePanel reverse eyebrow="Agent governance gateway" title="Govern any AI agent, not just ours." titleId="govern-any-agent" headingLevel="h2" visualLabel="Cooperative workflow · explanatory diagram"
            copy="Add V19 to Cursor, Claude Code, Codex or your own agent as an MCP server. Before a consequential action, the agent asks; a person approves the exact change; the outcome is recorded."
            visual={<ol aria-label="How an agent asks V19" className="public-boundary-list">
              {[
                ["Check", "The agent describes the action. V19 answers allow, needs approval or deny, with reasons."],
                ["Request", "Deploys, merges, infrastructure, migrations and secrets wait for a workspace admin."],
                ["Approve", "Someone other than the key's creator approves the exact change. It expires in 24 hours."],
                ["Record", "The agent reports what happened. Each step lands in the audit log."],
              ].map(([title, detail], i) => <li key={title}><span>{String(i + 1).padStart(2, "0")}</span><h3>{title}</h3><p>{detail}</p></li>)}
            </ol>}
            action={{ href: "/docs/agent-gateway", label: "Read the gateway guide" }}>
            <p className="public-feature-note">Agents report their own actions, so this is a cooperative control point, not a sandbox. Requires an API key with governance scopes.</p>
          </PublicFeaturePanel>
        </section>

        <ProductDisclosure id="deployment-model" title="Inspect deployment scenarios and stages">
          <p>Explore sample approved, blocked, rejected, unknown and recovery paths. Sample data; nothing here touches a real system.</p>
          <GovernedDeploymentModel />
        </ProductDisclosure>
        <ProductDisclosure id="decision-records" title="Inspect the records behind a decision">
          <p>Follow scope, proposal, independent review, separate execution and recorded evidence, shown with sample records.</p>
          <section aria-label="Inside a deployment decision" className="px-5 pb-8 sm:px-8"><GovernanceAssembly /></section>
        </ProductDisclosure>

        <ShortFilmsSection />
        <ControlPlaneModel />
        <ProductTour heading="Walk through the desktop app" />
        <section aria-label="How V19 fits together" className="mx-auto max-w-[1080px] px-5 pt-12 sm:px-8"><ArchitectureMap /></section>
        <ProductChapters label="How a release is governed" chapters={[
          { id: "release-flow", label: "Stages" },
          { id: "config-promotion", label: "Configuration" },
          { id: "deployment-checks", label: "Checks" },
          { id: "change-windows", label: "Change windows" },
          { id: "two-person-policy", label: "Policy changes" },
        ]}>
          <section aria-labelledby="release-flow" className="mx-auto max-w-[1080px] px-5 pt-16 sm:px-8">
            <h2 id="release-flow" className="text-2xl font-medium tracking-[-0.03em] text-zinc-100">What happens at each stage of a release</h2>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Choose a stage to see what V19 records, who signs off and which gates apply. The same gates apply whether a person or an AI agent starts the release.</p>
            <ReleaseFlowDiagram />
          </section>
          <section aria-labelledby="config-promotion" className="mx-auto max-w-[1080px] px-5 pt-16 sm:px-8">
            <h2 id="config-promotion" className="text-2xl font-medium tracking-[-0.03em] text-zinc-100">Configuration and promotion you can review</h2>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Set configuration once with per-environment overrides and compare environments before promoting. Every desktop deployment records the configuration fingerprint it used, and Governance shows each repository&apos;s promotion order with any gaps.</p>
            <div className="mt-6 grid gap-5 md:grid-cols-2">
              {[
                { src: "/docs/cockpit/variables.webp", alt: "Variables page with workspace defaults, environment overrides and a missing-value warning", caption: "Variables: defaults, overrides, fingerprints and gaps", href: "/docs/workspaces#variables" },
                { src: "/docs/cockpit/lifecycles.webp", alt: "Promotion lifecycles showing Development to Staging to Production and a production gap warning", caption: "Promotion lifecycles with gap warnings", href: "/docs/governance-approvals#lifecycles" },
              ].map((f) => (
                <figure key={f.src} className="overflow-hidden rounded-xl border border-white/10 bg-[#111111]">
                  <Image src={f.src} alt={f.alt} width={1600} height={1000} sizes="(min-width: 768px) 520px, 100vw" className="h-auto w-full" />
                  <figcaption className="flex items-center justify-between gap-3 px-4 py-3 text-xs text-zinc-400"><span>{f.caption}. Sample data.</span><Link href={f.href} className="shrink-0 text-zinc-200 underline underline-offset-4">Read the guide</Link></figcaption>
                </figure>
              ))}
            </div>
            <ConfigPromotionDemo />
          </section>
          <section aria-labelledby="deployment-checks" className="mx-auto max-w-[1080px] px-5 pt-16 sm:px-8">
            <h2 id="deployment-checks" className="text-2xl font-medium tracking-[-0.03em] text-zinc-100">Checks that gate each release stage</h2>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Attach smoke tests, health checks, migration dry runs, repository scripts and manual checklists to release stages. They run in your CI, never in V19, and report back as evidence tied to the exact commit. Before a deployment is dispatched, every blocking check for an earlier stage must have passed for that commit.</p>
            <figure className="mt-6 overflow-hidden rounded-xl border border-white/10 bg-[#111111]">
              <Image src="/docs/cockpit/checks.webp" alt="Deployment checks page with per-stage counts and checks at Validate, Deploy and Verify" width={1600} height={1000} sizes="(min-width: 1080px) 1040px, 100vw" className="h-auto w-full" />
              <figcaption className="flex items-center justify-between gap-3 px-4 py-3 text-xs text-zinc-400"><span>Deployment checks per stage. Sample data.</span><Link href="/docs/releaseops#deployment-checks" className="shrink-0 text-zinc-200 underline underline-offset-4">Read the guide</Link></figcaption>
            </figure>
            <CheckGateDemo />
          </section>
          <section aria-labelledby="change-windows" className="mx-auto max-w-[1080px] px-5 pt-16 sm:px-8">
            <h2 id="change-windows" className="text-2xl font-medium tracking-[-0.03em] text-zinc-100">When changes can go out</h2>
            <p className="mt-3 max-w-3xl text-sm leading-7 text-zinc-400">One band per environment across a week. Light stretches are open change windows, dark ones are closed and solid blocks are freezes. Each mark is a release that went out or one V19 turned away, exactly where it happened.</p>
            <p className="mt-2 text-[13px] text-zinc-500 md:hidden">Swipe sideways to see the whole week.</p>
            <div className="mt-6"><OpenWaterSample /></div>
            <p className="mt-3 text-xs leading-5 text-zinc-500">Sample data. In your workspace the bands come from the same rule the release gate uses.</p>
          </section>
          <section aria-labelledby="two-person-policy" className="mx-auto max-w-[1080px] px-5 pt-16 sm:px-8">
            <h2 id="two-person-policy" className="text-2xl font-medium tracking-[-0.03em] text-zinc-100">Two people for every policy change</h2>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Policy rules live in a file you can version in Git. One owner or admin requests a change; a different one approves it; it applies only if the rules have not changed since the request. Changes that loosen governance are called out first.</p>
            <PolicyChangeDemo />
          </section>
        </ProductChapters>

        <section aria-labelledby="scripted-preview" className="mx-auto max-w-[1280px] px-5 pt-12 sm:px-8 lg:px-10">
          <h2 id="scripted-preview" className="text-xl font-medium tracking-[-0.03em] text-zinc-100">Scripted interactive preview</h2>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Sample data illustrates the workflow. Nothing in this preview connects to a real account.</p>
          <CinematicAxiomDemo variant="hero" />
        </section>


        <section className="border-y border-white/[0.07] bg-brand-ink px-5 py-16 sm:px-8 lg:px-10">
          <div className="mx-auto max-w-[1200px]">
            <p className="text-[10px] uppercase tracking-[0.22em] text-zinc-400">AI · Governance · Integrations</p>
            <h2 className="mt-4 max-w-2xl text-3xl font-medium tracking-[-0.045em] text-zinc-100 sm:text-4xl">Context for the agent. Control for your team.</h2>
            <div className="mt-10 grid gap-3 md:grid-cols-3">{PILLARS.map(([title, detail]) => <article key={title} className="rounded-xl border border-white/8 bg-white/2.5 p-6 sm:p-7"><h3 className="text-lg font-medium tracking-[-0.02em] text-zinc-100">{title}</h3><p className="mt-3 text-sm leading-6 text-zinc-400">{detail}</p></article>)}</div>
          </div>
        </section>



        <section aria-labelledby="product-needs-title" className="mx-auto max-w-[1280px] px-5 py-20 sm:px-8 lg:px-10">
          <div className="mx-auto mb-12 max-w-2xl text-center">
            <p className="text-[11px] uppercase tracking-[0.16em] text-zinc-400">Needs you</p>
            <h2 id="product-needs-title" className="mt-3 text-3xl font-medium tracking-[-0.04em] text-zinc-100 sm:text-[44px] sm:leading-[1.08]">Everything waiting on you, in one place.</h2>
            <p className="mt-4 text-sm leading-7 text-zinc-400">A failed run and two approvals: the number on the tab and the bell say the same thing, and each row opens the exact item.</p>
          </div>
          <TiltShot src="/images/app/desktop-deployments-needs.webp" width={1600} height={612} priority={false} alt="The Deployments tab in the V19 desktop app with a Needs you panel listing a failed deploy and two approvals waiting." caption="Desktop app, sample workspace." />
        </section>

        <ScreenShowcase />
        <OperateScreens />
        <section className="mx-auto max-w-[1280px] px-5 py-16 sm:px-8 lg:px-10"><div className="rounded-xl border border-white/10 bg-white/2.5 p-7 sm:p-10"><p className="text-[10px] uppercase tracking-[0.22em] text-zinc-400">Choose your next step</p><div className="mt-5 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between"><div><h2 className="text-3xl font-medium tracking-[-0.045em] text-zinc-100 sm:text-4xl">Try it on your next release.</h2><p className="mt-4 max-w-2xl text-sm leading-6 text-zinc-400">Download the desktop app, connect GitHub and run a governed deployment to a test environment first. The setup guide walks through each step.</p></div><Link href="/docs/getting-started" className="shrink-0 rounded-lg bg-zinc-100 px-5 py-3 text-center text-sm font-semibold text-zinc-950 transition hover:bg-white">Read the setup guide</Link></div><div className="mt-7 flex flex-wrap gap-x-6 gap-y-3 text-sm text-zinc-300"><Link href="/docs/approval-workflow" className="underline underline-offset-4">Read the approval guide</Link><Link href="/integrations" className="underline underline-offset-4">Explore integrations</Link><Link href="/demo" className="underline underline-offset-4">Explore the scripted demo</Link></div></div></section>
      </main>
      <Footer showCta={false} />
    </div>
  );
}
