import type { Metadata } from "next";
import { HeroAppDemo } from "@/components/marketing/v19demo/HeroAppDemo";
import { DemoStage } from "@/components/marketing/v19demo/DemoStage";
import Link from "next/link";
import { Navigation } from "@/components/Navigation";
import { Footer } from "@/components/Footer";
import { BotAiDataFlow } from "@/components/marketing/BotAiDataFlow";
import { PipeFlow } from "@/components/marketing/pipeKit/PipeFlow";
import { DataBoundaryDiagram } from "@/components/docs/DataBoundaryDiagram";
import { SECURITY_ASSESSMENT_STAGES } from "@/lib/marketing/securityAssessmentModel";
import { PublicFeaturePanel } from "@/components/marketing/PublicFeaturePanel";
import { PageHero } from "@/components/marketing/PageHero";
import { BorrowedTimeSample } from "@/components/marketing/BorrowedTimeSample";
import { CustodyThreadSample } from "@/components/marketing/CustodyThreadSample";
import { custodySampleRecord } from "@/lib/marketing/custodySample";
import { PageSectionNav } from "@/components/marketing/PageSectionNav";
import { SecurityScreens } from "@/components/marketing/ProductBento";
import { TamperDemo } from "@/components/marketing/TamperDemo";

export const metadata: Metadata = {
  title: "Security and governance",
  description: "Understand V19's access, review, credential and outcome boundaries, with explicit verification limits.",
  alternates: { canonical: "/security" },
};
const AREAS = [
  {title:"Identity and current permissions",detail:"You sign in through your browser, which hands a scoped session to the desktop app. The server checks your role on every action; seeing a button never grants authority.",href:"/docs/permissions-model",label:"Read the permissions model"},
  {title:"Credentials and stored content",detail:"Connector credentials are encrypted and scoped to your workspace; the desktop app keeps your session in the system keychain. Common secret formats are masked before they are stored or sent in notifications.",href:"/docs/security-model",label:"Read the security model"},
  {title:"Review and execution boundaries",detail:"The exact change is proposed, someone other than the requester reviews it, and it runs as a separate step. Approvals expire, and production rules come from your workspace policy.",href:"/docs/approval-workflow",label:"Understand the approval workflow"},
  {title:"Recorded outcomes and audit context",detail:"Each governed action records who acted, what was decided and what happened. A green workflow alone is not treated as a healthy release; verification checks are recorded too.",href:"/docs/audit-logs",label:"Understand recorded activity"},
] as const;
const LIMITS = [
  "Installers are signed per platform; the download page lists how each one is signed and how to verify it.",
  "AWS connects through an IAM role you create; its inventory and security views are in preview. Azure and Google Cloud connections are in preview.",
  "Terraform runs in your CI, never in V19. V19 verifies the saved plan and records the result.",
  "Workspace isolation has not yet been tested by an independent party. Retention, backup and incident response are described on the Trust page.",
];
export default function SecurityPage(){
 return <div className="axiom-canvas min-h-screen text-zinc-100"><Navigation/>
  <main className="public-reading-marketing-page">
   <PageHero eyebrow="V19 · Security" title="Know the boundary." muted="Verify the workflow." lead="See who can do what, what gets reviewed and what gets recorded, for every governed action." note="This page describes how V19's controls work and their known limits. It is not an independent security assessment; the Trust page has the self-assessment and vendor-review documents." />
   <DemoStage className="v19-stage-inline" caption={<>See a boundary hold: the Agent builds freely on its own branch, then production waits for a second person. Sample data; nothing is deployed.</>}><HeroAppDemo /></DemoStage>
   <PageSectionNav items={[{href:"#action-assessment",label:"Five checks"},{href:"#custody-thread",label:"One release"},{href:"#borrowed-access",label:"Temporary access"},{href:"#tamper-test",label:"Audit trail test"},{href:"#data-flow",label:"Where data goes"},{href:"#control-areas",label:"Control areas"},{href:"#ai-data-boundary",label:"Data and AI"},{href:"#current-security-limits",label:"Current limits"}]} />
   <section aria-labelledby="action-assessment"><h2 id="action-assessment" className="text-xl font-medium tracking-tight">How to assess an action</h2><p className="mt-3 max-w-3xl text-[15px] leading-7 text-zinc-400">One action moves through five checks. Each one confirms something specific and passes it to the next. If a check fails, the action stops there.</p><div className="mt-6"><PipeFlow stages={SECURITY_ASSESSMENT_STAGES} label="How to assess an action" /></div></section>
   <SecurityScreens />
   <section aria-labelledby="custody-thread"><h2 id="custody-thread" className="text-xl font-medium tracking-tight">One release, from request to sealed record</h2><p className="mt-3 max-w-3xl text-[15px] leading-7 text-zinc-400">Each row is a person. The line is the change. The person who asked cannot turn the production key, two other people do, and the finished record is sealed into the audit chain.</p><p className="mt-2 text-[13px] text-zinc-500 md:hidden">Swipe sideways to follow the release.</p><div className="mt-6"><CustodyThreadSample record={custodySampleRecord()} /></div><p className="mt-3 text-xs leading-5 text-zinc-500">Sample data. In your workspace this picture is drawn from a release&apos;s own evidence.</p></section>
   <section aria-labelledby="borrowed-access"><h2 id="borrowed-access" className="text-xl font-medium tracking-tight">Higher access is lent, then taken back</h2><p className="mt-3 max-w-3xl text-[15px] leading-7 text-zinc-400">Each line is one person holding a higher role for a set time. The thick part is the time still left. The line stops where V19 takes the role back, with nobody having to remember.</p><p className="mt-2 text-[13px] text-zinc-500 md:hidden">Swipe sideways to see the whole day.</p><div className="mt-6"><BorrowedTimeSample /></div><p className="mt-3 text-xs leading-5 text-zinc-500">Sample data. In your workspace this picture is drawn from your own access requests. <Link href="/docs/permissions-model" className="underline underline-offset-4">Read the permissions model</Link>.</p></section>
   <section aria-labelledby="tamper-test" className="v19-tamper-section"><div className="public-section-intro"><p>Try it</p><h2 id="tamper-test">Try to edit the audit trail.</h2><p className="mt-3 max-w-2xl text-sm leading-7 text-zinc-400">V19 seals each hour of audit events and links every seal to the one before it. Pick a change below and watch where the chain stops verifying.</p></div><TamperDemo /></section>
   <section id="data-flow" aria-label="Where your data goes"><DataBoundaryDiagram /></section>
   <section aria-labelledby="control-areas" className="public-security-controls"><div className="public-section-intro"><p>Control boundaries</p><h2 id="control-areas">Inspect a specific control.</h2><p className="mt-3 max-w-2xl text-sm leading-7 text-zinc-400">Each area links to the guide that explains it in detail.</p></div>{AREAS.map((area,index)=><PublicFeaturePanel key={area.title} eyebrow={`0${index+1} / Control area`} title={area.title} copy={area.detail} reverse={index%2===1} visualLabel="Control boundary · explanatory diagram" action={{href:area.href,label:area.label}} visual={<ol className="public-security-boundary" aria-label={`${area.title} boundary`}>{[
     ["Browser sign-in", "Scoped desktop session", "Current roles and actions"],
     ["Connector-specific custody", "Scopes and revocation", "Separate recovery verification"],
     ["Exact proposal", "Independent review", "Separate execution"],
     ["Who acted", "What was decided", "What happened"],
   ][index].map((label,step)=><li key={label}><span aria-hidden="true">{String(step+1).padStart(2,"0")}</span><p>{label}</p></li>)}</ol>}/>)}</section>
   <section aria-labelledby="ai-data-boundary" className="public-boundary-section border-t border-white/10 pt-7"><h2 id="ai-data-boundary" className="text-xl font-medium">Data and AI boundaries</h2><p className="mt-3 max-w-3xl text-sm leading-7 text-zinc-400">Before sharing context with an AI provider, verify the selected provider, data sent and applicable policy. This page makes no guarantee about provider retention or model training. Hosted V19 AI sends requests to a cloud model provider; if you need AI that stays on your own computer, use the free local V19 AI model described in the offline AI guide. A fully offline enterprise deployment is not offered yet.</p><p className="mt-3 max-w-3xl text-sm leading-7 text-zinc-400">Redaction utilities on selected paths are not proof that arbitrary input is free of secrets. Do not include credentials or sensitive execution data in a support request.</p><BotAiDataFlow/></section>
   <section aria-labelledby="current-security-limits" className="public-limits-panel rounded-2xl border border-white/15 bg-white/2.5 p-6"><h2 id="current-security-limits" className="text-xl font-medium">Current limits</h2><ul className="mt-5 space-y-3 text-sm leading-7 text-zinc-400">{LIMITS.map(x=><li key={x} className="flex gap-3"><span aria-hidden="true">—</span><span>{x}</span></li>)}</ul><p className="mt-5 border-t border-white/10 pt-5 text-sm leading-7 text-zinc-400">No independent certification is claimed. Product design principles are not SOC 2, ISO 27001, HIPAA, CMMC or FedRAMP assurance, a customer risk assessment, or a guarantee against vulnerabilities. Required agreements, vendor review and independent evidence remain deployment-specific.</p></section>
   <section className="flex flex-col items-start justify-between gap-5 border-t border-white/10 pt-7 sm:flex-row"><div><h2 className="text-xl font-medium">Need a boundary explained?</h2><p className="mt-2 max-w-xl text-sm leading-6 text-zinc-400">Read the security guide or use the published contact route. Share the affected surface and version without sending secrets.</p></div><Link href="/contact" className="inline-flex min-h-11 shrink-0 items-center rounded-lg border border-white/20 px-4 text-sm focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-white/40">Contact the team →</Link></section>
  </main><Footer/>
 </div>;
}
