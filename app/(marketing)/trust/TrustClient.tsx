"use client";

import { createElement } from "react";
import { motion } from "framer-motion";
import Link from "next/link";
import { PageHero } from "@/components/marketing/PageHero";
import { HeroFigure } from "@/components/marketing/HeroFigure";
import { TrustScreens } from "@/components/marketing/ProductBento";
import { DataBoundaryDiagram } from "@/components/docs/DataBoundaryDiagram";
import { SECURITY_QUESTIONNAIRE, QUESTIONNAIRE_LAST_REVIEWED } from "@/lib/trust/securityQuestionnaire";
import { SOC2_SELF_ASSESSMENT, SOC2_SELF_ASSESSMENT_LAST_REVIEWED, soc2StatusLabel } from "@/lib/trust/soc2SelfAssessment";
import { ACCESSIBILITY_REPORT, ACCESSIBILITY_REPORT_LAST_REVIEWED, ACCESSIBILITY_REPORT_METHOD, ACCESSIBILITY_REPORT_SCOPE, accessibilityReportCounts, accessibilityResultLabel } from "@/lib/trust/accessibilityReport";
import { VENDOR_PROFILE, VENDOR_PROFILE_LAST_REVIEWED, vendorStatusText } from "@/lib/trust/vendorProfile";
import { REGULATION_PAGES } from "@/lib/marketing/regulationPages";
import { TRUST_LAST_REVIEWED } from "@/lib/trust/trustProfile";
import { CSA_STAR, CUSTOMER_CONNECTED_SERVICES, DISCLOSURE, SECURITY_POLICIES, SECURITY_POLICY_ADOPTED, SECURITY_POLICY_VERSION, SUBPROCESSORS, csaStarStatusText } from "@/lib/trust/trustCenter";
import { DPA_LAST_REVIEWED, DPA_VERSION } from "@/lib/trust/dpaTemplate";
import { controlCounts, CONTROL_LIBRARY_LAST_REVIEWED } from "@/lib/trust/controlLibrary";
import "@/lib/trust/openSeal.css";
import { buildOpenSeal } from "@/lib/trust/openSeal";
import { renderOpenSeal, type OsH } from "@/lib/trust/openSealRender";
import { PhoneCollapse } from "@/components/marketing/PhoneCollapse";
import { SHARED_RESPONSIBILITY } from "@/lib/trust/sharedResponsibility";
import { SUBPROCESSOR_NOTICE_DAYS, subprocessorStartDate } from "@/lib/trust/documentLibrary";
import { ControlBoard, DocumentLibrary, SecurityUpdatesLog, SubprocessorChangeLog, TrustLiveStatus, TrustSinceLastVisit, UpcomingSubprocessors, TrustSearch } from "./TrustOverview";

const SEAL_REVIEWED = new Date(`${CONTROL_LIBRARY_LAST_REVIEWED}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const CONTROL_COUNTS = controlCounts();

const CONTRACTS: ReadonlyArray<{ title: string; body: string; symbol: string }> = [
  {
    symbol: "✓",
    title: "Approval is not execution",
    body: "Review, approval, merge, workflow dispatch, environment approval and change tickets are separate permissions and separate steps. Infrastructure changes run in your CI, never on a laptop.",
  },
  {
    symbol: "△",
    title: "Typed workflow states",
    body: "Core roles, workflow states, severities, and trigger kinds use closed-union types so unknown values are rejected by application validation.",
  },
  {
    symbol: "◊",
    title: "Attributable evidence",
    body: "Governed actions record who acted, what was decided, why, when and what happened. Owners can verify the audit log in Trust tools and export it.",
  },
  {
    symbol: "○",
    title: "Human-confirmed AI output",
    body: "AI output is guidance until a person confirms it. When a model or provider is unavailable, V19 says so instead of pretending the step succeeded.",
  },
  {
    symbol: "▽",
    title: "Secret-aware handling",
    body: "Common secret formats are masked before they are stored or sent, and connector credentials are encrypted. Masking catches common formats, not every secret, so keep your own data-classification rules.",
  },
  {
    symbol: "◇",
    title: "Limits on every change",
    body: "Deployment rings, change windows and freezes limit how much changes at once. A step outside your configured limits is refused before it runs.",
  },
];

const ENTERPRISE: ReadonlyArray<{ title: string; body: string; href: string }> = [
  { title: "Company single sign-on", body: "OIDC and SAML per workspace, set up in the desktop app. Each email domain must be proven with a DNS record and a test sign-in must pass before activation. An owner can then require company sign-in for those domains; owners keep their usual sign-in so a broken IdP can't lock the workspace out.", href: "/docs/sso-setup" },
  { title: "SCIM provisioning", body: "Users and groups from Entra ID, Okta and other SCIM 2.0 directories. Deprovisioning signs the person out of every desktop session and suspends access at once. Provisioning never grants a role by itself: people join through an invite, and a group gives a role only after an owner maps it.", href: "/docs/members#scim" },
  { title: "Audit log for your SIEM", body: "A read-only API for Splunk, Microsoft Sentinel, Datadog and others, with exactly-once paging and NDJSON. Detail payloads are never exported.", href: "/docs/audit-logs#siem" },
  { title: "Managed desktop rollout", body: "Microsoft Store and winget, silent MSI for Intune and Configuration Manager, and the macOS disk image for Intune, Jamf and Kandji. Group Policy templates or a configuration profile can lock the app to your workspaces or your own V19 server and send people to company sign-in.", href: "/docs/enterprise-deployment" },
  { title: "Session length and company sign-in", body: "An owner can require company sign-in for verified domains and choose how long a browser sign-in lasts (8 hours to 30 days) before people must sign in again.", href: "/docs/members#sso" },
  { title: "Scoped, expiring API keys", body: "Each key carries only the scopes it needs, expires within 90 days, and is recorded with every action it takes.", href: "/docs/api-keys" },
  { title: "Two-person policy changes", body: "Policy-as-code changes proposed from Terraform or CI apply only after a different admin approves them; the proposer cannot approve their own change.", href: "/docs/governance-approvals" },
];


const AI_AGENT_ANSWERS = SECURITY_QUESTIONNAIRE.filter((q) => q.domain === "AI agents");

const AT_A_GLANCE: ReadonlyArray<{ title: string; status: string; body: string; href: string }> = [
  { title: "Security controls", status: `${CONTROL_COUNTS.in_place} of ${CONTROL_COUNTS.total} in place`, body: "Every control with its status, evidence and our SOC 2 and ISO 27001 mapping, searchable, with the gaps shown.", href: "#controls" },
  { title: "Document library", status: "Self-serve", body: "Questionnaires, policies, DPA and reports to download, and a one-click request for the rest.", href: "#documents" },
  { title: "Independent audits", status: "None yet", body: "No SOC 2 report, ISO 27001 certificate or third-party penetration test. We say so instead of showing badges.", href: "#assurance" },
  { title: "Self-assessments", status: "Published", body: "SOC 2 criteria, the CSA CAIQ v4.1 and WCAG 2.2 AA, each marked as our own assessment with its gaps.", href: "#soc2-self-assessment" },
  { title: "Security policies", status: `Version ${SECURITY_POLICY_VERSION}`, body: `Seven written policies adopted on ${SECURITY_POLICY_ADOPTED}, free to download.`, href: "#policies" },
  { title: "Data processing agreement", status: "Template", body: "Processor terms, security measures, breach notice and transfer clauses, ready for your counsel.", href: "#dpa" },
  { title: "Incident response", status: "72-hour notice", body: "A written response plan, not yet tested in a tabletop exercise. Notice within 72 hours of a confirmed incident affecting your data, every public incident from the last 12 months as a CSV, and the median time to our first public update over 90 days.", href: "/status#status-past" },
  { title: "AI agents", status: `${AI_AGENT_ANSWERS.length} answers`, body: "V19's Agent builds only on its own v19/ branches; merging, deploying and anything aimed at production wait for a person, also when it keeps working in the background. Background goals and command runs stay off until an admin turns them on. Governing third-party coding agents is Partial.", href: "/trust/summary#summary-ai-agents" },
  { title: "Subprocessors", status: `${SUBPROCESSORS.length} listed`, body: "Every vendor that handles customer data for the hosted service, with what it receives and where.", href: "#subprocessors" },
  { title: "Shared responsibility", status: `${SHARED_RESPONSIBILITY.length} areas`, body: "What V19 does, what your team does and what changes if you self-host, with the real status of each control behind it.", href: "/trust/responsibility" },
  { title: "Evidence for your audit", status: `${REGULATION_PAGES.length} frameworks`, body: "How V19's change records map to SOX, PCI DSS, HIPAA, DORA, SOC 2, ISO 27001, HITRUST and NIST SP 800-53, with the limits of each mapping. We hold none of these certifications.", href: "/change-safety/crosswalk" },
  { title: "How we protect your data", status: "Plain words", body: "What we keep and how it is encrypted, what is taken out before AI, when someone at V19 looks at your workspace, and deleting it yourself with a signed receipt.", href: "/trust/data" },
  { title: "If you leave V19", status: "Full export", body: "Every record as a ZIP with no row limit, 30 days to export after closing, refunds, and source-code escrow on request.", href: "/trust/leaving" },
  { title: "Vulnerability disclosure", status: "Open", body: "Scope, rules and good-faith safe harbor for security researchers, with a machine-readable security.txt.", href: "#report-vulnerability" },
];

const COMPLIANCE: ReadonlyArray<{ tag: string; status: "implemented" | "unverified" | "not_certified"; detail: string }> = [
  { tag: "Approval traceability", status: "implemented", detail: "Each approval records who asked, who decided and what happened. The audit log and workspace export include these records." },
  { tag: "Secret redaction", status: "implemented", detail: "Common secret formats (cloud keys, tokens, private keys) are masked before they are stored or sent in notifications." },
  { tag: "Tenant isolation", status: "unverified", detail: "Every request is checked against your workspace, and records are stored per workspace. This has not yet been tested by an independent party." },
  { tag: "Export, retention + deletion", status: "unverified", detail: "Owners can download every workspace record, with no row limit, as a ZIP from Audit & Security. Audit records are kept for the life of the workspace. Deleting a workspace is done on request through support; customer-configurable retention is not offered yet." },
  { tag: "SOC 2 / ISO 27001", status: "not_certified", detail: "No independent certification or active audit is claimed." },
  { tag: "CSA STAR", status: "unverified", detail: "Level 1 is a self-assessment: our CAIQ answers were submitted to the CSA STAR registry on 2026-12-03 and are not audited. No Level 2 certification or attestation." },
  { tag: "Customer compliance", status: "not_certified", detail: "Product controls can support a customer program; they do not make a customer compliant automatically." },
];

export function TrustClient() {
  return (
    <div className="public-detail-page public-trust-page">
      <section className="public-detail-header">
        <PageHero eyebrow="V19 · Trust Center" title="The safety contract" muted="is the product." lead="Everything a security or procurement review asks for, in one place: implemented product controls, where data goes, who processes it, our written policies and self-assessments, and the gaps. No certification badges we haven't earned."
          actions={<>
            <a href="/trust/review-pack.zip" download className="public-feature-action !mt-0">Download review pack</a>
            <Link href="/trust/summary" className="inline-flex min-h-11 items-center justify-center rounded-lg border border-white/12 px-5 text-sm font-medium text-zinc-200 hover:bg-white/5">One-page summary</Link>
            <Link href="/trust/questionnaire-assistant" className="inline-flex min-h-11 items-center justify-center rounded-lg border border-white/12 px-5 text-sm font-medium text-zinc-200 hover:bg-white/5">Answer a questionnaire</Link>
          </>}
          note="The review pack is every document, a README and a SHA-256 manifest in one ZIP. Self-assessed, not audited." />
        <HeroFigure kind="vault" />
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-6 md:px-10 pb-12" aria-labelledby="at-a-glance">
        <h2 id="at-a-glance" className="text-2xl md:text-3xl font-bold tracking-[-0.02em]">At a glance</h2>
        <p className="mt-2 text-zinc-400 text-[14px]">Last reviewed {TRUST_LAST_REVIEWED}.</p>
        <div className="mt-6 grid gap-3"><TrustSinceLastVisit /><TrustLiveStatus /></div>
        <div className="mt-6"><TrustSearch /></div>
        <div className="mt-6"><PhoneCollapse total={AT_A_GLANCE.length} noun="topics" limit={4}><div className="phone-collapse-items grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {AT_A_GLANCE.map((g) => (
            <a key={g.title} href={g.href} className="surface-glass rounded-2xl p-5 hover:border-white/20 transition-all">
              <span className="flex items-baseline gap-2"><span className="text-[14px] font-semibold text-white">{g.title}</span><span className="ml-auto text-[10px] font-mono uppercase tracking-wider text-zinc-400">{g.status}</span></span>
              <span className="mt-2 block text-[12.5px] text-zinc-400 leading-relaxed">{g.body}</span>
            </a>
          ))}
        </div></PhoneCollapse></div>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-6 md:px-10 py-12" aria-labelledby="controls">
        <h2 id="controls" className="text-2xl md:text-3xl font-bold tracking-[-0.02em]">Security controls</h2>
        <p className="mt-2 max-w-3xl text-zinc-400 text-[14px]">The controls V19 is run with, each with what exists today, where to check it and how it maps to SOC 2 and ISO 27001. Filter by area or status, or search for a criterion. <strong className="text-zinc-200">This is our own assessment, not an audit.</strong></p>
        <div className="craft-seal mt-6" data-palette="neutral">
          <div className="craft-seal-wide">{renderOpenSeal(createElement as unknown as OsH, buildOpenSeal(), { reviewed: SEAL_REVIEWED })}</div>
          <div className="craft-seal-compact">{renderOpenSeal(createElement as unknown as OsH, buildOpenSeal({ size: 280 }), { reviewed: SEAL_REVIEWED, maxGaps: 4 })}</div>
        </div>
        <div className="mt-6"><ControlBoard /></div>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-6 md:px-10 py-12" aria-labelledby="documents">
        <h2 id="documents" className="text-2xl md:text-3xl font-bold tracking-[-0.02em]">Document library</h2>
        <p className="mt-2 max-w-3xl text-zinc-400 text-[14px]">Everything a security or procurement review asks for. Most files download straight away with no form; the rest are one request away, and what doesn&apos;t exist yet is listed so you don&apos;t have to ask.</p>
        <div className="mt-6"><DocumentLibrary /></div>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-6 md:px-10 py-12" aria-labelledby="security-updates">
        <h2 id="security-updates" className="text-2xl md:text-3xl font-bold tracking-[-0.02em]">Security updates</h2>
        <p className="mt-2 max-w-3xl text-zinc-400 text-[14px]">Security and trust changes after they ship, newest first. Nothing planned is listed here. Subprocessor changes have their own <a href="#subprocessor-changes" className="underline underline-offset-2 hover:text-white">change log</a> and feed. Re-reviewing us? See <Link href="/trust/changes" className="underline underline-offset-2 hover:text-white">what changed since your last review</Link>, or subscribe to the <a href="/trust/changes.xml" className="underline underline-offset-2 hover:text-white">change feed</a>.</p>
        <div className="mt-6 max-w-3xl"><SecurityUpdatesLog /></div>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-6 md:px-10 pb-12">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {CONTRACTS.map((c, i) => (
            <motion.div
              key={c.title}
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.3 }}
              transition={{ duration: 0.5, delay: Math.min(i * 0.05, 0.3) }}
              whileHover={{ y: -3, transition: { duration: 0.2 } }}
              className="public-trust-reveal surface-glass rounded-2xl p-5 hover:border-white/12 transition-all"
            >
              <div className="text-2xl text-emerald-300 mb-2 font-mono">{c.symbol}</div>
              <p className="text-[14px] font-semibold text-white">{c.title}</p>
              <p className="mt-2 text-[12.5px] text-zinc-400 leading-relaxed">{c.body}</p>
            </motion.div>
          ))}
        </div>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-6 md:px-10 py-12" aria-labelledby="enterprise-controls">
        <h2 id="enterprise-controls" className="text-2xl md:text-3xl font-bold tracking-[-0.02em]">Enterprise controls</h2>
        <p className="mt-2 text-zinc-400 text-[14px]">What your security review will ask for, and where each one is documented.</p>
        <div className="mt-6"><PhoneCollapse total={ENTERPRISE.length} noun="controls" limit={3}><div className="phone-collapse-items grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {ENTERPRISE.map((c) => (
            <Link key={c.title} href={c.href} className="surface-glass rounded-2xl p-5 hover:border-white/20 transition-all">
              <p className="text-[14px] font-semibold text-white">{c.title}</p>
              <p className="mt-2 text-[12.5px] text-zinc-400 leading-relaxed">{c.body}</p>
            </Link>
          ))}
        </div></PhoneCollapse></div>
      </section>

      <div className="relative z-10 mx-auto max-w-6xl px-6 md:px-10"><TrustScreens /></div>

      <section className="relative z-10 mx-auto max-w-6xl px-6 md:px-10 py-12" aria-labelledby="data-flow">
        <h2 id="data-flow" className="text-2xl md:text-3xl font-bold tracking-[-0.02em]">Where your data goes</h2>
        <p className="mt-2 max-w-3xl text-zinc-400 text-[14px]">Every path data can take between the desktop app, the V19 service, AI models and the tools you connect. Choose a path to see what crosses it, or switch to offline AI to keep prompts on your own model server.</p>
        <div className="mt-6"><DataBoundaryDiagram /></div>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-6 md:px-10 py-12" aria-labelledby="subprocessors">
        <h2 id="subprocessors" className="text-2xl md:text-3xl font-bold tracking-[-0.02em]">Subprocessors</h2>
        <p className="mt-2 max-w-3xl text-zinc-400 text-[14px]">Services that process customer data for the hosted V19 service. A new subprocessor is added here before customer data flows to it; the <Link href="/trust/dpa#subprocessors" className="underline underline-offset-2">DPA</Link> gives {SUBPROCESSOR_NOTICE_DAYS} days&apos; notice. A self-hosted V19 server uses only the services you connect.</p>
        <div className="mt-6"><div className="md:overflow-x-auto md:rounded-2xl md:border md:border-white/8">
          <table className="phone-stack w-full text-left text-[13px]" aria-label="Subprocessors">
            <thead className="text-zinc-400"><tr><th scope="col" className="px-4 py-3 font-medium">Service</th><th scope="col" className="px-4 py-3 font-medium">Purpose</th><th scope="col" className="px-4 py-3 font-medium">Data</th><th scope="col" className="px-4 py-3 font-medium">Location</th></tr></thead>
            <tbody tabIndex={0} aria-label="Subprocessors, one card each" className="phone-swipe">{SUBPROCESSORS.map((p) => <tr key={p.name} className="border-t border-white/6 align-top max-md:rounded-2xl max-md:border max-md:border-white/10 max-md:bg-[#111111]"><td className="px-4 py-3 text-zinc-100">{p.name}</td><td className="px-4 py-3 text-zinc-300">{p.purpose}</td><td className="px-4 py-3 text-zinc-400">{p.data}</td><td className="px-4 py-3 text-zinc-400">{p.location}{subprocessorStartDate(p.name) ? <span className="mt-1 block text-zinc-300">Handles customer data from {subprocessorStartDate(p.name)}</span> : null}</td></tr>)}</tbody>
          </table>
        </div><p className="mt-2 text-[12px] text-zinc-500 md:hidden">Swipe for all {SUBPROCESSORS.length}.</p></div>
        <UpcomingSubprocessors />
        <h3 id="subprocessor-changes" className="mt-8 text-[15px] font-semibold text-white">Change log</h3>
        <div className="mt-3"><SubprocessorChangeLog /></div>
        <p className="mt-2 text-[12.5px] text-zinc-400">Checking only subprocessors since your last review? <Link href="/trust/changes?type=subprocessor" className="underline underline-offset-2 hover:text-white">Filter the change list to subprocessor changes</Link>.</p>
        <h3 className="mt-8 text-[15px] font-semibold text-white">Services you connect or sign in with</h3>
        <p className="mt-1 max-w-3xl text-zinc-400 text-[13px]">These receive data only because you choose them, under your own agreement with that service, so they are not V19 subprocessors.</p>
        <div className="mt-4"><PhoneCollapse total={CUSTOMER_CONNECTED_SERVICES.length} noun="services" limit={3}><ul className="phone-collapse-items grid grid-cols-1 gap-2 md:grid-cols-2">
          {CUSTOMER_CONNECTED_SERVICES.map((c) => <li key={c.name} className="rounded-2xl border border-white/8 px-4 py-3 text-[12.5px] leading-relaxed"><span className="block font-medium text-zinc-100">{c.name}</span><span className="text-zinc-400">{c.when}</span></li>)}
        </ul></PhoneCollapse></div>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-6 md:px-10 py-12" aria-labelledby="hosting-and-health-data">
        <h2 id="hosting-and-health-data" className="text-2xl md:text-3xl font-bold tracking-[-0.02em]">Hosting region and regulated data</h2>
        <dl className="mt-6 grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="surface-glass rounded-2xl p-5"><dt className="text-[14px] font-semibold text-white">Where it runs</dt><dd className="mt-2 text-[12.5px] leading-relaxed text-zinc-400">The hosted service API runs on Vercel in US East (Washington, D.C.), and the database is Neon PostgreSQL on AWS us-east-1. From December 21, 2026, V19-run servers and the sealed archive a workspace buys run on AWS us-east-2 (Ohio). There is no EU or other regional option yet.</dd></div>
          <div className="surface-glass rounded-2xl p-5"><dt className="text-[14px] font-semibold text-white">Health and other regulated data</dt><dd className="mt-2 text-[12.5px] leading-relaxed text-zinc-400">V19 is built for deployment records, not patient or cardholder data. It is not designed to store protected health information (PHI) and V19 does not sign business associate agreements (BAAs). Keep PHI out of prompts, tickets, release notes and connected repositories you point V19 at. Healthcare and payments teams can still use V19 to govern changes to their own systems: the regulator evidence pack maps those changes to the HIPAA Security Rule, HITRUST CSF or PCI DSS.</dd></div>
          <div className="surface-glass rounded-2xl p-5"><dt className="text-[14px] font-semibold text-white">Encryption</dt><dd className="mt-2 text-[12.5px] leading-relaxed text-zinc-400">Traffic uses TLS. Connector credentials, your own AI provider keys and V19 Secrets values are encrypted with AES-256-GCM before they are stored; the database is encrypted at rest by Neon. Customer-managed keys are not offered.</dd></div>
        </dl>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-6 md:px-10 py-12" aria-labelledby="policies">
        <h2 id="policies" className="text-2xl md:text-3xl font-bold tracking-[-0.02em]">Security policies</h2>
        <p className="mt-2 max-w-3xl text-zinc-400 text-[14px]">The written policies V19 is run under, version {SECURITY_POLICY_VERSION}, adopted on {SECURITY_POLICY_ADOPTED} and reviewed at least once a year. <strong className="text-zinc-200">Adopting a policy is not an audit:</strong> no independent party has checked that we follow them, and the first access review, restore test and tabletop exercise are still to be recorded.</p>
        <div className="mt-4 flex flex-wrap gap-3 text-[13px]">
          <a href="/trust/policies/all" download className="inline-flex items-center rounded-full bg-white px-4 py-2 font-medium text-zinc-950 hover:bg-zinc-200 transition">Download all seven (Markdown)</a>
        </div>
        <div className="mt-6"><PhoneCollapse total={SECURITY_POLICIES.length} noun="policies" limit={3}><ul className="phone-collapse-items overflow-hidden rounded-2xl border border-white/8">
          {SECURITY_POLICIES.map((p) => (
            <li key={p.id} className="grid grid-cols-1 gap-1 border-t border-white/6 px-4 py-3 first:border-t-0 md:grid-cols-[6rem_1fr_auto] md:items-center md:gap-4">
              <span className="text-[11px] font-mono text-zinc-400">{p.id}</span>
              <span className="text-[13px]"><span className="font-medium text-zinc-100">{p.title}</span><span className="block text-[12.5px] text-zinc-400">{p.summary}</span></span>
              <a href={`/trust/policies/${p.slug}`} download className="text-[12.5px] text-zinc-200 underline underline-offset-2 hover:text-white" aria-label={`Download ${p.title}`}>Download</a>
            </li>
          ))}
        </ul></PhoneCollapse></div>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-6 md:px-10 py-12" aria-labelledby="security-review">
        <h2 id="security-review" className="text-2xl md:text-3xl font-bold tracking-[-0.02em]">Security review pack</h2>
        <p className="mt-2 max-w-3xl text-zinc-400 text-[14px]">Answers to the questions a vendor review asks, drawn from SIG Lite and CAIQ. Download them as a spreadsheet to paste into your own questionnaire. &ldquo;No&rdquo; and &ldquo;Partial&rdquo; are real answers, not gaps we hide. Last reviewed {QUESTIONNAIRE_LAST_REVIEWED}.</p>
        <div className="mt-4 flex flex-wrap gap-3 text-[13px]">
          <a href="/trust/security-questionnaire.csv" download className="inline-flex items-center rounded-full bg-white px-4 py-2 font-medium text-zinc-950 hover:bg-zinc-200 transition">Download questionnaire (CSV)</a>
          <Link href="/docs/enterprise-deployment" className="inline-flex items-center rounded-full border border-white/10 px-4 py-2 text-zinc-200 hover:bg-white/6 transition">IT deployment guide</Link>
          <a href="#data-flow" className="inline-flex items-center rounded-full border border-white/10 px-4 py-2 text-zinc-200 hover:bg-white/6 transition">Data flow</a>
          <a href="#subprocessors" className="inline-flex items-center rounded-full border border-white/10 px-4 py-2 text-zinc-200 hover:bg-white/6 transition">Subprocessors</a>
        </div>
        <div className="mt-6"><PhoneCollapse total={SECURITY_QUESTIONNAIRE.length} noun="answers" limit={3}><div tabIndex={0} role="region" aria-label="Security questionnaire answers (scrollable)" className="overflow-x-auto rounded-2xl border border-white/8">
          <table className="phone-stack w-full text-left text-[13px]" aria-label="Security questionnaire answers">
            <thead className="text-zinc-400"><tr><th scope="col" className="px-4 py-3 font-medium">Question</th><th scope="col" className="px-4 py-3 font-medium">Answer</th><th scope="col" className="px-4 py-3 font-medium">Detail</th></tr></thead>
            <tbody>{SECURITY_QUESTIONNAIRE.map((q) => <tr key={q.id} className="border-t border-white/6 align-top"><td className="px-4 py-3 text-zinc-100"><span className="block text-[11px] font-mono text-zinc-400">{q.id} · {q.domain}</span>{q.question}</td><td className="px-4 py-3 font-semibold text-zinc-100">{q.answer}</td><td className="px-4 py-3 text-zinc-400"><Link href={q.reference} className="hover:text-zinc-200">{q.detail}</Link></td></tr>)}</tbody>
          </table>
        </div></PhoneCollapse></div>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-6 md:px-10 py-12" aria-labelledby="soc2-self-assessment">
        <h2 id="soc2-self-assessment" className="text-2xl md:text-3xl font-bold tracking-[-0.02em]">SOC 2 self-assessment</h2>
        <p className="mt-2 max-w-3xl text-zinc-400 text-[14px]">How V19&apos;s controls line up with the SOC 2 Trust Services Criteria for security, availability and confidentiality. <strong className="text-zinc-200">This is our own assessment, not a SOC 2 report:</strong> no CPA firm has audited these controls, and the gaps are listed as they are. Last reviewed {SOC2_SELF_ASSESSMENT_LAST_REVIEWED}.</p>
        <div className="mt-4 flex flex-wrap gap-3 text-[13px]">
          <a href="/trust/soc2-self-assessment.csv" download className="inline-flex items-center rounded-full border border-white/10 px-4 py-2 text-zinc-200 hover:bg-white/6 transition">Download self-assessment (CSV)</a>
        </div>
        <div className="mt-6"><PhoneCollapse total={SOC2_SELF_ASSESSMENT.length} noun="criteria" limit={3}><div tabIndex={0} role="region" aria-label="SOC 2 self-assessment (scrollable)" className="overflow-x-auto rounded-2xl border border-white/8">
          <table className="phone-stack w-full text-left text-[13px]" aria-label="SOC 2 self-assessment">
            <thead className="text-zinc-400"><tr><th scope="col" className="px-4 py-3 font-medium">Criterion</th><th scope="col" className="px-4 py-3 font-medium">Status</th><th scope="col" className="px-4 py-3 font-medium">In V19</th><th scope="col" className="px-4 py-3 font-medium">Known gaps</th></tr></thead>
            <tbody>{SOC2_SELF_ASSESSMENT.map((c) => <tr key={c.id} className="border-t border-white/6 align-top"><td className="px-4 py-3 text-zinc-100"><span className="block text-[11px] font-mono text-zinc-400">{c.id}</span>{c.title}</td><td className={`px-4 py-3 font-semibold ${c.status === "in_place" ? "text-emerald-300" : c.status === "partial" ? "text-zinc-200" : "text-zinc-500"}`}>{soc2StatusLabel(c.status)}</td><td className="px-4 py-3 text-zinc-400"><Link href={c.evidence} className="hover:text-zinc-200">{c.controls}</Link></td><td className="px-4 py-3 text-zinc-400">{c.gaps}</td></tr>)}</tbody>
          </table>
        </div></PhoneCollapse></div>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-6 md:px-10 py-12" aria-labelledby="csa-star">
        <h2 id="csa-star" className="text-2xl md:text-3xl font-bold tracking-[-0.02em]">CSA STAR self-assessment</h2>
        <p className="mt-2 max-w-3xl text-zinc-400 text-[14px]">We answered all {CSA_STAR.answers.total} questions of the Cloud Security Alliance&apos;s {CSA_STAR.questionnaire} for STAR {CSA_STAR.level}. <strong className="text-zinc-200">Level 1 is a self-assessment, not a certification or audit;</strong> CSA publishes the answers but does not verify them. {csaStarStatusText()}</p>
        <dl className="mt-6 grid grid-cols-3 gap-3 max-w-xl text-center">
          {([["Yes", CSA_STAR.answers.yes], ["No", CSA_STAR.answers.no], ["Not applicable", CSA_STAR.answers.notApplicable]] as const).map(([label, n]) => (
            <div key={label} className="surface-glass rounded-2xl p-4"><dt className="text-[12px] text-zinc-400">{label}</dt><dd className="mt-1 text-2xl font-semibold text-white tabular-nums">{n}</dd></div>
          ))}
        </dl>
        <p className="mt-4 max-w-3xl text-[13px] text-zinc-400">The {CSA_STAR.answers.no} &ldquo;No&rdquo; answers name controls a one-founder company does not have yet, such as formal key lifecycle management, supplier and endpoint management programs, central log monitoring, independent audits and penetration tests. Search for Vision XIX Labs on the <a href={CSA_STAR.registryUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">CSA STAR registry</a> once the listing is live, or ask us for the completed questionnaire.</p>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-6 md:px-10 py-12" aria-labelledby="accessibility">
        <h2 id="accessibility" className="text-2xl md:text-3xl font-bold tracking-[-0.02em]">Accessibility</h2>
        <p className="mt-2 max-w-3xl text-zinc-400 text-[14px]">Our accessibility conformance report against WCAG 2.2 level A and AA, laid out like the WCAG section of a VPAT. <strong className="text-zinc-200">It is our own evaluation, not a third-party audit,</strong> and criteria we have not tested yet are marked that way. Last reviewed {ACCESSIBILITY_REPORT_LAST_REVIEWED}.</p>
        <dl className="mt-4 grid gap-3 max-w-3xl text-[13px]">
          <div><dt className="text-zinc-200 font-medium">Scope</dt><dd className="text-zinc-400">{ACCESSIBILITY_REPORT_SCOPE}</dd></div>
          <div><dt className="text-zinc-200 font-medium">Method</dt><dd className="text-zinc-400">{ACCESSIBILITY_REPORT_METHOD}</dd></div>
          <div><dt className="text-zinc-200 font-medium">Summary</dt><dd className="text-zinc-400">{(() => { const n = accessibilityReportCounts(); return `${n.passed_checks} criteria passed our checks, ${n.not_evaluated} are not evaluated yet, ${n.not_applicable} do not apply.`; })()}</dd></div>
        </dl>
        <div className="mt-4 flex flex-wrap gap-3 text-[13px]">
          <a href="/trust/accessibility-report.csv" download className="inline-flex items-center rounded-full border border-white/10 px-4 py-2 text-zinc-200 hover:bg-white/6 transition">Download accessibility report (CSV)</a>
        </div>
        <details className="mt-6 rounded-2xl border border-white/8">
          <summary className="cursor-pointer px-4 py-3 text-[13px] text-zinc-200">Show all {ACCESSIBILITY_REPORT.length} criteria</summary>
          <div tabIndex={0} role="region" aria-label="Accessibility conformance report (scrollable)" className="overflow-x-auto">
            <table className="phone-stack w-full text-left text-[13px]" aria-label="Accessibility conformance report">
              <thead className="text-zinc-400"><tr><th scope="col" className="px-4 py-3 font-medium">Criterion</th><th scope="col" className="px-4 py-3 font-medium">Level</th><th scope="col" className="px-4 py-3 font-medium">Result</th><th scope="col" className="px-4 py-3 font-medium">Evidence</th></tr></thead>
              <tbody>{ACCESSIBILITY_REPORT.map((c) => <tr key={c.id} className="border-t border-white/6 align-top"><td className="px-4 py-3 text-zinc-100"><span className="block text-[11px] font-mono text-zinc-400">{c.id}</span>{c.name}</td><td className="px-4 py-3 text-zinc-400">{c.level}</td><td className={`px-4 py-3 font-semibold ${c.result === "passed_checks" ? "text-emerald-300" : "text-zinc-300"}`}>{accessibilityResultLabel(c.result)}</td><td className="px-4 py-3 text-zinc-400">{c.evidence}</td></tr>)}</tbody>
            </table>
          </div>
        </details>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-6 md:px-10 py-12" aria-labelledby="dpa">
        <h2 id="dpa" className="text-2xl md:text-3xl font-bold tracking-[-0.02em]">Data processing agreement</h2>
        <p className="mt-2 max-w-3xl text-zinc-400 text-[14px]">Our DPA template for the hosted service (version {DPA_VERSION}, last reviewed {DPA_LAST_REVIEWED}): V19 acts as your processor, follows your instructions, lists its subprocessors with 14 days&apos; notice of changes, tells you within 72 hours after confirming a breach of your data, deletes it after the agreement ends, and includes the EU Standard Contractual Clauses and UK addendum for transfers to the US. It is a template until both parties sign; if your company has its own DPA, send that instead.</p>
        <div className="mt-4 flex flex-wrap gap-3 text-[13px]">
          <Link href="/trust/dpa" className="inline-flex items-center rounded-full bg-white px-4 py-2 font-medium text-zinc-950 hover:bg-zinc-200 transition">Read the DPA template</Link>
          <a href="/trust/dpa.md" download className="inline-flex items-center rounded-full border border-white/10 px-4 py-2 text-zinc-200 hover:bg-white/6 transition">Download (Markdown)</a>
          <Link href="/contact?topic=security" className="inline-flex items-center rounded-full border border-white/10 px-4 py-2 text-zinc-200 hover:bg-white/6 transition">Request a signed copy</Link>
        </div>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-6 md:px-10 py-12" aria-labelledby="vendor-onboarding">
        <h2 id="vendor-onboarding" className="text-2xl md:text-3xl font-bold tracking-[-0.02em]">Vendor onboarding</h2>
        <p className="mt-2 max-w-3xl text-zinc-400 text-[14px]">What your procurement and accounts payable teams need to add Vision XIX Labs as a supplier. Anything we can&apos;t hand over yet is marked plainly. Last reviewed {VENDOR_PROFILE_LAST_REVIEWED}.</p>
        <div className="mt-6"><PhoneCollapse total={VENDOR_PROFILE.length} noun="items" limit={5}><dl className="phone-collapse-items overflow-hidden rounded-2xl border border-white/8">
          {VENDOR_PROFILE.map((v) => (
            <div key={v.label} className="grid grid-cols-1 gap-1 border-t border-white/6 px-4 py-3 first:border-t-0 md:grid-cols-[14rem_9rem_1fr] md:gap-4">
              <dt className="text-[13px] font-medium text-zinc-100">{v.label}</dt>
              <dd className={`text-[11px] font-mono uppercase tracking-wider ${v.status === "provided" ? "text-emerald-300" : v.status === "on_request" ? "text-zinc-200" : "text-zinc-500"}`}>{vendorStatusText(v.status)}</dd>
              <dd className="text-[12.5px] leading-relaxed text-zinc-400">{v.href ? <Link href={v.href} className="hover:text-zinc-200">{v.detail}</Link> : v.detail}</dd>
            </div>
          ))}
        </dl></PhoneCollapse></div>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-6 md:px-10 py-12" aria-labelledby="report-vulnerability">
        <h2 id="report-vulnerability" className="text-2xl md:text-3xl font-bold tracking-[-0.02em]">Report a vulnerability</h2>
        <p className="mt-2 max-w-3xl text-zinc-400 text-[14px]">Tell us through the <Link href="/contact?topic=security" className="underline underline-offset-2">contact page</Link> (the Security topic) with the steps to reproduce and the impact you saw. Our <a href="/.well-known/security.txt" className="underline underline-offset-2">security.txt</a> points here for automated tools.</p>
        <p className="mt-4 text-[13px] text-zinc-500 md:hidden">Swipe for scope, rules and what to expect.</p>
        <div tabIndex={0} aria-label="Vulnerability disclosure rules" className="phone-swipe mt-3 gap-3 md:mt-6 md:grid md:grid-cols-2">
          {([["In scope", DISCLOSURE.inScope], ["Out of scope", DISCLOSURE.outOfScope], ["Please", DISCLOSURE.rules], ["What to expect", DISCLOSURE.expectations]] as const).map(([title, list]) => (
            <div key={title} className="surface-glass rounded-2xl p-5">
              <h3 className="text-[14px] font-semibold text-white">{title}</h3>
              <ul className="mt-2 list-disc space-y-1.5 pl-5 text-[12.5px] leading-relaxed text-zinc-400">{list.map((item) => <li key={item}>{item}</li>)}</ul>
            </div>
          ))}
        </div>
        <p className="mt-4 max-w-3xl text-[13px] text-zinc-300"><strong className="text-white">Safe harbor.</strong> {DISCLOSURE.safeHarbor}</p>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-6 md:px-10 py-16">
        <motion.h2
          initial={{ opacity: 0, y: 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.3 }}
          id="assurance"
          className="public-trust-reveal text-2xl md:text-3xl font-bold tracking-[-0.02em]"
        >
          Control and assurance status
        </motion.h2>
        <p className="mt-2 text-zinc-400 text-[14px]">
          Product controls are separate from independent certifications and from each customer&apos;s own legal and compliance obligations.
        </p>
        <div className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-3">
          {COMPLIANCE.map((c) => {
            const tone =
              c.status === "implemented"
                ? "border-emerald-500/30 bg-emerald-500/6 text-emerald-200"
                : c.status === "unverified"
                ? "border-white/30 bg-white/6 text-zinc-200"
                : "border-white/6 bg-white/2 text-zinc-400";
            return (
              <div key={c.tag} className={`rounded-2xl border p-4 ${tone}`}>
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-semibold">{c.tag}</span>
                  <span className="ml-auto text-[10px] font-mono uppercase tracking-wider opacity-80">
                    {{ implemented: "In place", unverified: "Partly in place", not_certified: "Not certified" }[c.status]}
                  </span>
                </div>
                <p className="mt-1 text-[12.5px] opacity-90 leading-snug">{c.detail}</p>
              </div>
            );
          })}
        </div>
      </section>

      <section className="relative z-10 mx-auto max-w-3xl px-6 md:px-10 py-20 text-center">
        <h2 className="text-2xl md:text-3xl font-bold tracking-[-0.02em]">
          Review the evidence model.
        </h2>
        <p className="mt-3 text-zinc-400">
          The documentation describes the audit records the application is designed to preserve, along with workflow-specific limitations.
        </p>
        <div className="mt-6 flex items-center justify-center gap-3">
          <Link
            href="/status"
            className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/2 px-5 py-2.5 text-sm text-zinc-300 hover:bg-white/6 transition"
          >
            Public status
          </Link>
          <Link
            href="/docs/audit-logs"
            className="inline-flex items-center gap-2 rounded-full bg-emerald-500 px-5 py-2.5 text-sm font-medium text-zinc-950 shadow-[0_0_24px_rgba(52,211,153,0.45)] hover:bg-emerald-400 transition"
          >
            Read audit documentation →
          </Link>
        </div>
      </section>
    </div>
  );
}
