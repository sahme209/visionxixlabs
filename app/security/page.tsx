import type { Metadata } from "next";
import Link from "next/link";
import { Navigation } from "@/components/Navigation";
import { Footer } from "@/components/Footer";
import { BotAiDataFlow } from "@/components/marketing/BotAiDataFlow";
import { PipeFlow } from "@/components/marketing/pipeKit/PipeFlow";
import { DataBoundaryDiagram } from "@/components/docs/DataBoundaryDiagram";
import { SECURITY_ASSESSMENT_STAGES } from "@/lib/marketing/securityAssessmentModel";
import { PublicFeaturePanel } from "@/components/marketing/PublicFeaturePanel";
import { PageHero } from "@/components/marketing/PageHero";
import { SecurityScreens } from "@/components/marketing/ProductBento";

export const metadata: Metadata = {
  title: "Security and governance",
  description: "Understand V19's access, review, credential and outcome boundaries, with explicit verification limits.",
  alternates: { canonical: "/security" },
};
const AREAS = [
  {title:"Identity and current permissions",detail:"Sign-in hands off from the browser to a scoped desktop session. The service checks roles and actions; seeing a button never grants authority.",href:"/docs/permissions-model",label:"Read the permissions model"},
  {title:"Credentials and stored content",detail:"Custody differs by connector. Session-vault and redaction code exist; packaged storage, scopes, revocation and recovery are verified separately.",href:"/docs/security-model",label:"Read the security model"},
  {title:"Review and execution boundaries",detail:"Review, execution and platform checks depend on the operation and version. Full Governance Intelligence coverage and activation are not complete.",href:"/docs/approval-workflow",label:"Understand the approval workflow"},
  {title:"Recorded outcomes and audit context",detail:"Supported paths record who acted, what was decided and what happened. A record or a green workflow alone does not prove health or recovery.",href:"/docs/audit-logs",label:"Understand recorded activity"},
] as const;
const LIMITS = [
  "Signing, installation, sessions and update trust vary by release and platform. Check the download facts.",
  "AWS validation needs the broker and your IAM setup; analysis is preview-grade. Azure and GCP live paths are still being verified.",
  "Local Terraform apply is disabled. A generated plan is for review, not proof a change ran.",
  "Tenant isolation, retention, backup, incident response and permission paths need a deployment-specific assessment.",
];
export default function SecurityPage(){
 return <div className="axiom-canvas min-h-screen text-zinc-100"><Navigation/>
  <main className="public-reading-marketing-page">
   <PageHero eyebrow="V19 · Security" title="Know the boundary." muted="Verify the workflow." lead="Understand the access, decision and evidence behind an action. Assess the exact workflow and version instead of relying on a badge or a broad promise." note="This page describes source-level controls and known limits. It is not a completed security assessment or proof that every deployment path is qualified." />
   <section aria-labelledby="action-assessment"><h2 id="action-assessment" className="text-xl font-medium tracking-tight">How to assess an action</h2><p className="mt-3 max-w-3xl text-[15px] leading-7 text-zinc-400">One action moves through five checks. Each one confirms something specific and passes it to the next. If a check fails, the action stops there.</p><div className="mt-6"><PipeFlow stages={SECURITY_ASSESSMENT_STAGES} label="How to assess an action" /></div></section>
   <SecurityScreens />
   <section aria-label="Where your data goes"><DataBoundaryDiagram /></section>
   <section aria-labelledby="control-areas" className="public-security-controls"><div className="public-section-intro"><p>// Control boundaries</p><h2 id="control-areas">Inspect a specific control.</h2><p className="mt-3 max-w-2xl text-sm leading-7 text-zinc-400">Implementation notes are not independent assurance. Follow the relevant guide, then verify the configured operation.</p></div>{AREAS.map((area,index)=><PublicFeaturePanel key={area.title} eyebrow={`0${index+1} / Control area`} title={area.title} copy={area.detail} reverse={index%2===1} visualLabel="Control boundary · explanatory diagram" action={{href:area.href,label:area.label}} visual={<ol className="public-security-boundary" aria-label={`${area.title} boundary`}>{[
     ["Browser sign-in", "Scoped desktop session", "Current roles and actions"],
     ["Connector-specific custody", "Scopes and revocation", "Separate recovery verification"],
     ["Exact proposal", "Independent review", "Separate execution"],
     ["Who acted", "What was decided", "What happened"],
   ][index].map((label,step)=><li key={label}><span aria-hidden="true">{String(step+1).padStart(2,"0")}</span><p>{label}</p></li>)}</ol>}/>)}</section>
   <section aria-labelledby="ai-data-boundary" className="public-boundary-section border-t border-white/10 pt-7"><h2 id="ai-data-boundary" className="text-xl font-medium">Data and AI boundaries</h2><p className="mt-3 max-w-3xl text-sm leading-7 text-zinc-400">Before sharing context with an AI provider, verify the selected provider, data sent and applicable policy. This page makes no guarantee about provider retention or model training. Hosted V19 AI sends requests to a cloud model provider; if you need AI that stays on your own computer, use the free local V19 AI model described in the offline AI guide. A fully offline enterprise deployment is not offered yet.</p><p className="mt-3 max-w-3xl text-sm leading-7 text-zinc-400">Redaction utilities on selected paths are not proof that arbitrary input is free of secrets. Do not include credentials or sensitive execution data in a support request.</p><BotAiDataFlow/></section>
   <section aria-labelledby="current-security-limits" className="public-limits-panel rounded-2xl border border-white/15 bg-white/2.5 p-6"><h2 id="current-security-limits" className="text-xl font-medium">Current limits</h2><ul className="mt-5 space-y-3 text-sm leading-7 text-zinc-400">{LIMITS.map(x=><li key={x} className="flex gap-3"><span aria-hidden="true">—</span><span>{x}</span></li>)}</ul><p className="mt-5 border-t border-white/10 pt-5 text-sm leading-7 text-zinc-400">No independent certification is claimed. Product design principles are not SOC 2, ISO 27001, HIPAA, CMMC or FedRAMP assurance, a customer risk assessment, or a guarantee against vulnerabilities. Required agreements, vendor review and independent evidence remain deployment-specific.</p></section>
   <section className="flex flex-col items-start justify-between gap-5 border-t border-white/10 pt-7 sm:flex-row"><div><h2 className="text-xl font-medium">Need a boundary explained?</h2><p className="mt-2 max-w-xl text-sm leading-6 text-zinc-400">Read the security guide or use the published contact route. Share the affected surface and version without sending secrets.</p></div><Link href="/contact" className="inline-flex min-h-11 shrink-0 items-center rounded-lg border border-white/20 px-4 text-sm focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-orange-300">Contact the team →</Link></section>
  </main><Footer/>
 </div>;
}
