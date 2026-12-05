import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRightIcon } from "@heroicons/react/24/outline";
import Image from "next/image";
import { DocHeader, Callout, DocFeedback } from "@/components/docs/DocPrimitives";
import { DocsApiDemo } from "@/components/docs/DocsApiDemo";

export const metadata: Metadata = {
  title: "Documentation — V19",
  alternates: { canonical: "/docs" },
  description: "Find setup guides, task instructions, control references and recovery guidance for V19. Check each guide's version and availability.",
};

const PATHS = [
  { title: "Get started", description: "Set up your workspace, then check what is ready.", items: [
    ["/docs/getting-started", "Start with V19", "Understand the setup sequence and prerequisites."],
    ["/docs/desktop-install", "Install the desktop app", "Check platform and installation guidance."],
    ["/docs/quickstart-checklist", "Follow the quickstart checklist", "Separate installation from workflow readiness."],
  ] },
  { title: "Complete a task", description: "Find the workflow, its access requirements and its outcome.", items: [
    ["/docs/approval-workflow", "Understand approval and execution", "Check review and execution steps for your version."],
    ["/docs/releaseops", "Explore ReleaseOps", "Inspect the release workflow and its boundaries."],
    ["/docs/integration-setup", "Set up an integration", "Check connection-specific setup and permissions."],
    ["/docs/source-modes", "Choose a source mode", "Understand where repository context comes from."],
  ] },
  { title: "Look up a control", description: "Understand permissions, plans, surfaces and saved records.", items: [
    ["/docs/permissions-model", "Check the permissions model", "Understand roles and operation-specific access."],
    ["/docs/execution-plans", "Read about execution plans", "Distinguish a recorded plan from an authorized action."],
    ["/docs/surfaces", "Find the right product surface", "Compare where a workflow is presented."],
    ["/docs/glossary", "Look up a term", "Find the vocabulary used in the guides."],
    ["/docs/audit-logs", "Inspect recorded activity", "Understand the scope of saved outcome records."],
  ] },
  { title: "Resolve a problem", description: "Inspect the current state before deciding what to do next.", items: [
    ["/docs/troubleshooting", "Find troubleshooting guidance", "Start with the symptom and inspect existing records."],
    ["/docs/break-glass", "Ship safely when V19 is down", "The fallback rule, break-glass steps and the record they leave."],
    ["/docs/faq", "Read frequently asked questions", "Find answers about setup and product behavior."],
    ["/docs/releaseops/readiness", "Understand release readiness", "Check readiness signals and their limitations."],
  ] },
] as const;

const VISUAL_GUIDES = [
  ["/docs/getting-started", "/docs/cockpit/overview.webp", "Your first workspace", "From sign-in to a first governed deploy."],
  ["/docs/governance-approvals", "/docs/cockpit/governance.webp", "Approvals and policy", "Who can approve what, and where it is recorded."],
  ["/docs/integration-setup", "/docs/cockpit/integrations.webp", "Connect your tools", "GitHub, clouds, alerting and identity."],
  ["/docs/audit-logs", "/docs/cockpit/audit-security.webp", "Audit history", "Read every decision with who, when and why."],
] as const;

export default function DocsIndexPage() {
  return <>
    <DocHeader number="01" kicker="V19 documentation" title="Find your next step."
      summary="Set up, follow a task, check a control or investigate an outcome. Pick the guide for the work in front of you." />
    <Callout variant="info" title="Version and scope">
      Some guides cover features in preview and say so. What you can do also depends on your installed version and your role in the workspace.
    </Callout>
    <div className="v19-doc-visuals" aria-label="Visual guides">
      {VISUAL_GUIDES.map(([href, src, title, text]) => <Link key={href} href={href} prefetch={false} className="v19-doc-visual focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-coral">
        <span className="v19-doc-visual-shot"><Image src={src} alt="" width={1600} height={1000} sizes="(min-width: 1024px) 320px, 90vw" /></span>
        <span className="v19-doc-visual-title">{title}</span>
        <span className="v19-doc-visual-text">{text}</span>
      </Link>)}
    </div>
    <div className="v19-doc-api">
      <div>
        <p className="v19-doc-api-eyebrow">Ship from CI in one call</p>
        <h2 className="v19-doc-api-title">Ask for a deploy. V19 decides who has to agree.</h2>
        <p className="v19-doc-api-lead">The same request works from curl, the SDKs or the GitHub Action. Run the sample to see each answer the API gives along the way.</p>
      </div>
      <DocsApiDemo />
    </div>
    <div className="public-doc-paths my-12">
      {PATHS.map((group,index)=><section key={group.title} aria-labelledby={`docs-path-${index}`} className="grid gap-6 py-8 xl:grid-cols-[minmax(0,0.75fr)_minmax(0,1.25fr)] xl:gap-10">
        <div>
          <p aria-hidden="true" className="mb-3 font-mono text-[11px] tracking-widest text-brand-coral">0{index+1}</p>
          <h2 id={`docs-path-${index}`} className="text-xl font-semibold tracking-tight text-white">{group.title}</h2>
          <p className="mt-2 max-w-sm text-sm leading-6 text-zinc-400">{group.description}</p>
        </div>
        <ul className="min-w-0 space-y-1">{group.items.map(([href,label,description])=><li key={href}>
          <Link href={href} prefetch={false} className="group flex items-start justify-between gap-4 rounded-lg px-3 py-3 -mx-3 transition-colors hover:bg-white/4 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-coral focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950">
            <span><span className="block text-sm font-medium text-zinc-200 group-hover:text-white">{label}</span><span className="mt-1 block text-sm leading-6 text-zinc-400">{description}</span></span>
            <ArrowRightIcon aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 text-zinc-500 group-hover:text-brand-coral" />
          </Link>
        </li>)}</ul>
      </section>)}
    </div>
    <Callout variant="warning" title="When an outcome is unknown">
      Do not resend an uncertain or consumed action. Use the workflow’s read-only history or recovery guidance to inspect the original request. An approval, dispatch acknowledgment or saved plan does not prove a successful deployment, application health or verified rollback.
    </Callout>
    <DocFeedback />
  </>;
}
