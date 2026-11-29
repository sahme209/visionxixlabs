"use client";

import { motion } from "framer-motion";
import Link from "next/link";
import { PageHero } from "@/components/marketing/PageHero";
import { TrustScreens } from "@/components/marketing/ProductBento";
import { DataBoundaryDiagram } from "@/components/docs/DataBoundaryDiagram";

const CONTRACTS: ReadonlyArray<{ title: string; body: string; symbol: string }> = [
  {
    symbol: "✓",
    title: "Approval is not execution",
    body: "The product model keeps review, approval, merge, workflow dispatch, environment approval, and change management distinct. Current desktop builds keep local infrastructure apply disabled.",
  },
  {
    symbol: "△",
    title: "Typed workflow states",
    body: "Core roles, workflow states, severities, and trigger kinds use closed-union types so unknown values are rejected by application validation.",
  },
  {
    symbol: "◊",
    title: "Attributable evidence",
    body: "Supported workflows preserve actor, action, rationale, timestamp, and outcome records. Hash utilities exist, but export and integrity coverage remain workflow-specific.",
  },
  {
    symbol: "○",
    title: "Human-confirmed AI output",
    body: "AI output is guidance until a person confirms it. Uncertainty and unavailable providers must stay visible rather than falling back to simulated production success.",
  },
  {
    symbol: "▽",
    title: "Secret-aware handling",
    body: "Redaction utilities protect supported input and logging paths. This does not make every record safe to share; operators must still apply tenant and data-classification policy.",
  },
  {
    symbol: "◇",
    title: "Bounded planning kernel",
    body: "The orchestration kernel splits oversized resource groups and rejects steps outside configured limits. Enforcement against a released live cloud mutation path is not yet verified.",
  },
];

const ENTERPRISE: ReadonlyArray<{ title: string; body: string; href: string }> = [
  { title: "Company single sign-on", body: "OIDC and SAML per workspace. Each email domain must be proven with a DNS record, a test sign-in must pass before activation, and a company IdP can never take over an account outside its workspace.", href: "/docs/members#sso" },
  { title: "SCIM provisioning", body: "Entra ID, Okta and other SCIM 2.0 directories. Deprovisioning signs the person out of every desktop session and suspends access at once; provisioning never grants a role by itself.", href: "/docs/members#scim" },
  { title: "Audit log for your SIEM", body: "A read-only API for Splunk, Microsoft Sentinel, Datadog and others, with exactly-once paging and NDJSON. Detail payloads are never exported.", href: "/docs/audit-logs#siem" },
  { title: "Managed and air-gapped desktop", body: "Silent MSI, MSIX and signed macOS installs for Intune, SCCM and Jamf. An IT policy file can lock the app to your workspaces or to your own self-hosted V19 server.", href: "/docs/desktop-install#enterprise" },
  { title: "Scoped, expiring API keys", body: "Each key carries only the scopes it needs, expires within 90 days, and is recorded with every action it takes.", href: "/docs/api-keys" },
  { title: "Two-person policy changes", body: "Policy-as-code changes proposed from Terraform or CI apply only after a different admin approves them; the proposer cannot approve their own change.", href: "/docs/governance-approvals" },
];

const SUBPROCESSORS: ReadonlyArray<{ name: string; purpose: string; data: string }> = [
  { name: "Vercel", purpose: "Hosting of the website and service API", data: "Request data in transit, application logs" },
  { name: "Neon", purpose: "Managed PostgreSQL database", data: "Workspace records, audit log, encrypted connector credentials" },
  { name: "Stripe", purpose: "Billing and payments", data: "Billing contact and payment details (held by Stripe)" },
  { name: "Resend", purpose: "Transactional email", data: "Recipient email address and message content" },
  { name: "AI model providers (directly or through Vercel AI Gateway)", purpose: "Agent and analysis features you choose to use", data: "The prompt and context you send; workspaces can select or restrict the provider" },
  { name: "GitHub", purpose: "Hosting of desktop release files", data: "Download requests" },
];

const COMPLIANCE: ReadonlyArray<{ tag: string; status: "implemented" | "unverified" | "not_certified"; detail: string }> = [
  { tag: "Approval traceability", status: "implemented", detail: "Actor, decision, and outcome models exist in supported workflows; end-to-end export coverage varies." },
  { tag: "Secret redaction", status: "implemented", detail: "Application utilities redact supported secret patterns before selected storage and notification paths." },
  { tag: "Tenant isolation", status: "unverified", detail: "Organization identifiers and access checks exist; every service and restore path still needs deployment-specific verification." },
  { tag: "Retention + deletion", status: "unverified", detail: "Requirements are tracked, but consistent customer-configurable retention and deletion are not verified across every store." },
  { tag: "SOC 2 / ISO 27001", status: "not_certified", detail: "No independent certification or active audit is claimed." },
  { tag: "Customer compliance", status: "not_certified", detail: "Product controls can support a customer program; they do not make a customer compliant automatically." },
];

export function TrustClient() {
  return (
    <div className="public-detail-page public-trust-page">
      <section className="public-detail-header">
        <PageHero eyebrow="V19 · Trust and safety" title="The safety contract" muted="is the product." lead="These are implemented product controls and explicit limitations—not certification badges. Each control still depends on configuration, permissions, and verification of the exact workflow being used." />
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
              className="public-trust-reveal surface-glass rounded-2xl p-5 hover:border-brand-coral/25 transition-all"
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
        <div className="mt-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {ENTERPRISE.map((c) => (
            <Link key={c.title} href={c.href} className="surface-glass rounded-2xl p-5 hover:border-white/20 transition-all">
              <p className="text-[14px] font-semibold text-white">{c.title}</p>
              <p className="mt-2 text-[12.5px] text-zinc-400 leading-relaxed">{c.body}</p>
            </Link>
          ))}
        </div>
      </section>

      <div className="relative z-10 mx-auto max-w-6xl px-6 md:px-10"><TrustScreens /></div>

      <section className="relative z-10 mx-auto max-w-6xl px-6 md:px-10 py-12" aria-labelledby="data-flow">
        <h2 id="data-flow" className="text-2xl md:text-3xl font-bold tracking-[-0.02em]">Where your data goes</h2>
        <p className="mt-2 max-w-3xl text-zinc-400 text-[14px]">Every path data can take between the desktop app, the V19 service, AI models and the tools you connect. Choose a path to see what crosses it, or switch to offline AI to keep prompts on your own model server.</p>
        <div className="mt-6"><DataBoundaryDiagram /></div>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-6 md:px-10 py-12" aria-labelledby="subprocessors">
        <h2 id="subprocessors" className="text-2xl md:text-3xl font-bold tracking-[-0.02em]">Subprocessors</h2>
        <p className="mt-2 text-zinc-400 text-[14px]">Services that process customer data for the hosted V19 service. A self-hosted V19 server uses only the services you connect.</p>
        <div className="mt-6 overflow-x-auto rounded-2xl border border-white/8">
          <table className="w-full text-left text-[13px]">
            <thead className="text-zinc-400"><tr><th scope="col" className="px-4 py-3 font-medium">Service</th><th scope="col" className="px-4 py-3 font-medium">Purpose</th><th scope="col" className="px-4 py-3 font-medium">Data</th></tr></thead>
            <tbody>{SUBPROCESSORS.map((p) => <tr key={p.name} className="border-t border-white/6"><td className="px-4 py-3 text-zinc-100">{p.name}</td><td className="px-4 py-3 text-zinc-300">{p.purpose}</td><td className="px-4 py-3 text-zinc-400">{p.data}</td></tr>)}</tbody>
          </table>
        </div>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-6 md:px-10 py-12" aria-labelledby="report-vulnerability">
        <h2 id="report-vulnerability" className="text-2xl md:text-3xl font-bold tracking-[-0.02em]">Report a vulnerability</h2>
        <p className="mt-2 max-w-3xl text-zinc-400 text-[14px]">Tell us through the <Link href="/contact?intent=security" className="underline underline-offset-2">contact page</Link> (the Security topic). Please include steps to reproduce and do not access other customers&apos; data. Our <a href="/.well-known/security.txt" className="underline underline-offset-2">security.txt</a> has the same details for automated tools.</p>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-6 md:px-10 py-16">
        <motion.h2
          initial={{ opacity: 0, y: 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.3 }}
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
                    {c.status.replace("_", " ")}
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
