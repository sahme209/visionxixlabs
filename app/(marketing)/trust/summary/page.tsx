import type { Metadata } from "next";
import Link from "next/link";
import { CONTROL_CATEGORIES, CONTROL_LIBRARY_LAST_REVIEWED, TRUST_CONTROLS, controlCounts } from "@/lib/trust/controlLibrary";
import { SUBPROCESSOR_CHANGES, SUBPROCESSOR_NOTICE_DAYS, TRUST_DOCUMENTS, subprocessorObjectionDeadline } from "@/lib/trust/documentLibrary";
import { SUBPROCESSORS, SECURITY_POLICY_ADOPTED, SECURITY_POLICY_VERSION, csaStarStatusText } from "@/lib/trust/trustCenter";
import { VENDOR_PROFILE } from "@/lib/trust/vendorProfile";
import { REGULATION_PAGES } from "@/lib/marketing/regulationPages";
import { SHARED_RESPONSIBILITY, SHARED_RESPONSIBILITY_PATH } from "@/lib/trust/sharedResponsibility";
import { TRUST_CHANGES_FEED_PATH, TRUST_CHANGES_PATH } from "@/lib/trust/trustChanges";
import { CUSTOMER_NOTICE_HOURS } from "@/lib/trust/trustProfile";
import { INCIDENT_REGISTER_CSV_PATH, INCIDENT_REGISTER_DAYS } from "@/lib/status/incidentRegisterCsv";
import { SECURITY_QUESTIONNAIRE } from "@/lib/trust/securityQuestionnaire";
import { PrintSummaryButton } from "./PrintSummaryButton";

export const metadata: Metadata = {
  title: "Trust summary — V19",
  description: "A one-page summary of V19 security for a vendor review: company details, assurance status, control counts, known gaps, subprocessors and documents. Self-assessed, not audited.",
};

const SITE = "https://visionxixlabs.com";
const COMPANY_FIELDS = ["Legal name", "Entity type", "Business address", "Contacts"];

const PRINT_CSS = `
@media print {
  @page { size: A4; margin: 14mm; }
  body, .axiom-canvas { background: #fff !important; }
  header, nav, footer, .trust-summary-noprint { display: none !important; }
  .trust-summary, .trust-summary * { color: #111 !important; background: transparent !important; border-color: #bbb !important; box-shadow: none !important; }
  .trust-summary a { text-decoration: none !important; }
  .trust-summary section { break-inside: avoid; }
}`;

export default function TrustSummaryPage() {
  const counts = controlCounts();
  const company = VENDOR_PROFILE.filter((v) => COMPANY_FIELDS.includes(v.label));
  const gaps = TRUST_CONTROLS.filter((c) => c.status === "not_yet");
  const downloads = TRUST_DOCUMENTS.filter((d) => d.access === "download");
  const onRequest = TRUST_DOCUMENTS.filter((d) => d.access === "on_request");
  const incidentPlan = TRUST_CONTROLS.find((c) => c.id === "ENG-07");
  const planTested = incidentPlan?.status === "in_place";
  const aiAnswers = SECURITY_QUESTIONNAIRE.filter((q) => q.domain === "AI agents");
  return (
    <div className="trust-summary relative z-10 mx-auto max-w-4xl px-6 md:px-10 pt-14 pb-16 text-[13px] text-zinc-300">
      <style>{PRINT_CSS}</style>
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-500">V19 · Trust summary</p>
        <span className="ml-auto flex gap-2"><PrintSummaryButton /><Link href="/trust" className="trust-summary-noprint min-h-10 inline-flex items-center rounded-full border border-white/10 px-4 text-[12.5px] text-zinc-300 hover:bg-white/5">Full Trust Center</Link></span>
      </div>
      <h1 className="mt-3 text-3xl font-bold tracking-[-0.02em] text-white">Vision XIX Labs LLC — security at a glance</h1>
      <p className="mt-2 text-zinc-400">For vendor and procurement reviews. Every statement here is our own assessment, generated from the same source as {SITE}/trust; nothing on this page is a third-party audit. Controls last reviewed {CONTROL_LIBRARY_LAST_REVIEWED}.</p>

      <section aria-labelledby="summary-company" className="mt-8">
        <h2 id="summary-company" className="text-[15px] font-semibold text-white">Company</h2>
        <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-[10rem_1fr]">
          {company.map((v) => (<div key={v.label} className="contents"><dt className="text-zinc-500">{v.label}</dt><dd>{v.detail}</dd></div>))}
        </dl>
      </section>

      <section aria-labelledby="summary-assurance" className="mt-8">
        <h2 id="summary-assurance" className="text-[15px] font-semibold text-white">Assurance</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>Independent audits: none. No SOC 2 report, ISO/IEC 27001 certificate or third-party penetration test.</li>
          <li>Self-assessments published: SOC 2 Trust Services Criteria, CSA CAIQ v4.1 and WCAG 2.2 AA, each with its gaps.</li>
          <li>CSA STAR Level 1: {csaStarStatusText()}</li>
          <li>Written security policies: version {SECURITY_POLICY_VERSION}, seven policies adopted {SECURITY_POLICY_ADOPTED}. Adoption is not an audit.</li>
          <li>No uptime or support SLA is offered. Live status and 90-day history: {SITE}/status (history as CSV: {SITE}/status/history.csv; every incident from the last 12 months: {SITE}/status/incidents.csv; measured uptime badge for a runbook: {SITE}/status/uptime.svg).</li>
        </ul>
      </section>

      <section aria-labelledby="summary-controls" className="mt-8">
        <h2 id="summary-controls" className="text-[15px] font-semibold text-white">Security controls</h2>
        <p className="mt-1">{counts.in_place} of {counts.total} in place, {counts.partial} partly in place, {counts.not_yet} not in place yet.</p>
        <table className="mt-2 w-full text-left">
          <caption className="sr-only">Controls by area and status</caption>
          <thead><tr className="text-zinc-500"><th scope="col" className="py-1 font-normal">Area</th><th scope="col" className="py-1 font-normal">In place</th><th scope="col" className="py-1 font-normal">Partly</th><th scope="col" className="py-1 font-normal">Not yet</th></tr></thead>
          <tbody>
            {CONTROL_CATEGORIES.map((k) => {
              const inCat = TRUST_CONTROLS.filter((c) => c.category === k.id);
              const n = (s: string) => inCat.filter((c) => c.status === s).length;
              return <tr key={k.id} className="border-t border-white/8"><th scope="row" className="py-1 font-normal text-zinc-200">{k.label}</th><td className="py-1 tabular-nums">{n("in_place")}</td><td className="py-1 tabular-nums">{n("partial")}</td><td className="py-1 tabular-nums">{n("not_yet")}</td></tr>;
            })}
          </tbody>
        </table>
        <h3 className="mt-4 text-[13px] font-semibold text-white">Known gaps</h3>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          {gaps.map((c) => <li key={c.id}><span className="font-mono text-[11px] text-zinc-500">{c.id}</span> {c.title}: {c.detail}</li>)}
        </ul>
      </section>

      <section aria-labelledby="summary-incidents" className="mt-8">
        <h2 id="summary-incidents" className="text-[15px] font-semibold text-white">Incident response</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>Customer notice within {CUSTOMER_NOTICE_HOURS} hours of confirming a security incident affecting your data (DPA section 7): {SITE}/trust/dpa#incidents.</li>
          <li>Written response plan POL-04 with severity levels: {SITE}/trust/policies/pol-04. {planTested ? "It has been tested in a tabletop exercise." : "It has not been tested in a tabletop exercise yet, so we list it as partly in place (ENG-07)."}</li>
          <li>Every incident from the last {Math.round(INCIDENT_REGISTER_DAYS / 30.4)} months, with who opened it, how long it lasted and how soon the first public update went out: {SITE}{INCIDENT_REGISTER_CSV_PATH}. Only the incidents since your last review: add ?since=YYYY-MM-DD. The median time to the first public update over the last 90 days is on {SITE}/status#status-past.</li>
        </ul>
      </section>

      {aiAnswers.length > 0 && (
        <section aria-labelledby="summary-ai-agents" className="mt-8">
          <h2 id="summary-ai-agents" className="text-[15px] font-semibold text-white">AI agents</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {aiAnswers.map((q) => (
              <li key={q.id}>{q.id} · {q.question} <span className="font-semibold text-white">{q.answer}.</span> {SITE}{q.reference}</li>
            ))}
          </ul>
          <p className="mt-2 text-zinc-500">The full answers are in the security questionnaire: {SITE}/trust#security-review.</p>
        </section>
      )}

      <section aria-labelledby="summary-your-role" className="mt-8">
        <h2 id="summary-your-role" className="text-[15px] font-semibold text-white">Your audit and your part</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>Change-management evidence for your own audit, mapped to {REGULATION_PAGES.length} frameworks: {REGULATION_PAGES.map((p) => p.short).join(", ")}. Our mapping for your auditor to confirm; Vision XIX Labs holds none of these certifications or authorizations. Crosswalk: {SITE}/change-safety/crosswalk.</li>
          <li>Readiness self-check: each framework page asks one question per control, for example {SITE}/change-safety/sox#readiness. Answers stay in your browser and can be saved as a CSV made on your device; it is a self-check, not an assessment.</li>
          <li>Shared responsibility: {SHARED_RESPONSIBILITY.length} security areas, each with what V19 does and what your team does: {SITE}{SHARED_RESPONSIBILITY_PATH}.</li>
          <li>Staying current: every security update, subprocessor change and document revision at {SITE}{TRUST_CHANGES_PATH}, or as a feed at {SITE}{TRUST_CHANGES_FEED_PATH}.</li>
        </ul>
      </section>

      <section aria-labelledby="summary-subprocessors" className="mt-8">
        <h2 id="summary-subprocessors" className="text-[15px] font-semibold text-white">Subprocessors</h2>
        <ul className="mt-2 space-y-1">
          {SUBPROCESSORS.map((s) => {
            const added = SUBPROCESSOR_CHANGES.find((c) => c.kind === "added" && c.subprocessors.includes(s.name) && c.inUseFrom);
            const deadline = added ? subprocessorObjectionDeadline(added) : null;
            return <li key={s.name}><span className="text-zinc-100">{s.name}</span> — {s.purpose} ({s.location}){added ? `. Announced ${added.date}, handles customer data from ${added.inUseFrom}${deadline ? `; objections by ${deadline}` : ""}.` : ""}</li>;
          })}
        </ul>
        <p className="mt-2">A new subprocessor is announced at least {SUBPROCESSOR_NOTICE_DAYS} days before it handles customer data (DPA section 5), with its start date and the last day to object. Changes: {SITE}/trust#subprocessor-changes, or as a feed at {SITE}/trust/subprocessors.xml.</p>
      </section>

      <section aria-labelledby="summary-documents" className="mt-8">
        <h2 id="summary-documents" className="text-[15px] font-semibold text-white">Documents</h2>
        <p className="mt-1">Download with no sign-up:</p>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          {downloads.map((d) => <li key={d.id}><a href={d.href} className="underline underline-offset-2 hover:text-white">{d.title}</a> <span className="text-zinc-500">{SITE}{d.href}</span></li>)}
        </ul>
        <p className="mt-2">On request through {SITE}/contact (Security topic): {onRequest.map((d) => d.title).join("; ")}.</p>
      </section>

      <p className="mt-10 text-[11.5px] text-zinc-500">Self-assessed by Vision XIX Labs LLC; not audited. This summary does not change the Terms of Service or any signed agreement. Security questions and vulnerability reports: {SITE}/contact?topic=security.</p>
    </div>
  );
}
