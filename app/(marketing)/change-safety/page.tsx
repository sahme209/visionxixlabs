import type { Metadata } from "next";
import Link from "next/link";
import { RoiCalculator } from "./RoiCalculator";
import "@/components/marketing/phone-collapse.css";
import { BlastFieldSample } from "@/components/marketing/BlastFieldSample";
import { HeroFigure } from "@/components/marketing/HeroFigure";

export const metadata: Metadata = {
  title: "Change safety for regulated companies — V19",
  alternates: { canonical: "/change-safety" },
  description:
    "The outages that cost millions often skip the release pipeline. V19 puts config, flag, policy, database, IAM and AI agent changes through the same staged rollout, approvals and evidence as code, and flags production changes made outside it.",
};

const signInTo = (path: string) => `/auth/signin?callbackUrl=${encodeURIComponent(path)}`;

/** Public figures only, each with its source on the page. */
const INCIDENTS = [
  { who: "CrowdStrike, July 2024", what: "A content update went to every customer machine at once.", cost: "$5.4B", note: "estimated Fortune 500 losses (Parametrix)" },
  { who: "Knight Capital, August 2012", what: "New code was deployed incorrectly to an order router.", cost: "$460M", note: "lost in 45 minutes (SEC)" },
  { who: "TSB Bank, April 2018", what: "A platform migration failed for a large share of 5.2 million customers.", cost: "£48.65M", note: "in fines, plus £32.7M customer redress (FCA)" },
  { who: "Cloudflare, November 2025", what: "A permission change doubled a generated file that was then published to the whole network.", cost: "~6 hours", note: "of global impact (Cloudflare)" },
];

const PILLARS = [
  {
    title: "One path for every change",
    body: "Config files, feature flags, policy records, database, IAM, network and infrastructure changes go through the same gates as a deployment: change windows, freezes, the Jira or ServiceNow ticket, approvals raised by risk, and the two-person emergency bypass. You send them to V19's API from the system that makes them.",
  },
  {
    title: "Staged blast radius in production",
    body: "A production change reaches at most 10% of the fleet first and bakes for 15 minutes before it can widen, unless the environment sets its own limits. A health regression reported for a stage halts the change. Pushing to everything at once needs two people.",
  },
  {
    title: "Changes made outside V19 are flagged",
    body: "Send AWS CloudTrail, Azure Activity Log, Google Cloud audit and Kubernetes audit events to V19. A production change with no matching governed change or deployment is marked unexplained and raises an alert.",
  },
  {
    title: "Evidence instead of a weekly board",
    body: "Low-risk changes with full evidence can be approved by rule; risky ones go to the people you name. Every decision lands in a sealed audit log, and the regulator pack measures how many changes met each control.",
  },
];

const FRAMEWORKS = [
  { name: "EU DORA", ref: "ICT change management, Delegated Regulation (EU) 2024/1774, Article 17", href: "/change-safety/dora" },
  { name: "SOX", ref: "IT general controls for program change", href: "/change-safety/sox" },
  { name: "SOC 2", ref: "CC8.1 change management", href: "/change-safety/soc-2" },
  { name: "PCI DSS v4.0.1", ref: "6.5.1 change procedures and 6.5.4 separation of duties", href: "/change-safety/pci-dss" },
  { name: "HIPAA Security Rule", ref: "Audit controls and activity review, 45 CFR 164.308 and 164.312", href: "/change-safety/hipaa" },
  { name: "ISO/IEC 27001:2022", ref: "Annex A 8.32 change management", href: "/change-safety/iso-27001" },
  { name: "HITRUST CSF", ref: "10.k change control and 09.aa audit logging", href: "/change-safety/hitrust" },
  { name: "NIST SP 800-53 Rev. 5", ref: "CM-3 configuration change control, for FedRAMP and federal systems", href: "/change-safety/nist-800-53" },
];

const SOURCES = [
  { label: "Parametrix via Axios", href: "https://www.axios.com/2024/07/24/fortune-500-crowdstrike-outage-impact" },
  { label: "SEC press release 2013-222", href: "https://www.sec.gov/news/press-release/2013-222" },
  { label: "FCA, TSB fined £48.65m", href: "https://www.fca.org.uk/news/press-releases/tsb-fined-48m-operational-resilience-failings" },
  { label: "Cloudflare, 18 November 2025 outage", href: "https://blog.cloudflare.com/18-november-2025-outage/" },
  { label: "ITIC 2024 hourly cost of downtime", href: "https://itic-corp.com/itic-2024-hourly-cost-of-downtime-report/" },
];

export default function ChangeSafetyPage() {
  return (
    <main className="relative isolate overflow-hidden">
      <section className="mx-auto max-w-[1080px] px-5 pb-12 pt-16 sm:px-8 sm:pt-24">
        <p className="text-sm text-zinc-400">For banks, insurers, payment companies and other regulated teams</p>
        <h1 className="mt-5 max-w-3xl text-[clamp(2.25rem,5vw,4rem)] font-medium leading-[1.05] tracking-tighter text-zinc-100">
          The outages that cost millions skip your pipeline.
        </h1>
        <p className="mt-6 max-w-2xl text-base leading-7 text-zinc-400">
          Release tools govern code. The costliest recent outages came from content files, generated config, policy data
          and automation pushed to everything at once. V19 puts every production change through one staged, approved and
          recorded path, and flags the ones that went around it.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href={signInTo("/control")} className="inline-flex min-h-11 items-center rounded-full bg-zinc-100 px-5 text-sm font-semibold text-zinc-950 hover:bg-white">Start free</Link>
          <Link href="/check" className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-5 text-sm text-zinc-200 hover:bg-white/5">Check your last 90 days, free</Link>
          <a href="#estimate" className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-5 text-sm text-zinc-200 hover:bg-white/5">Estimate your saving</a>
        </div>
        <HeroFigure kind="gate" />
      </section>

      <section aria-labelledby="cs-incidents" className="mx-auto max-w-[1080px] px-5 pb-16 sm:px-8">
        <h2 id="cs-incidents" className="text-xl font-medium tracking-tight text-zinc-100">What one change has cost</h2>
        <p className="mt-2 text-[13px] text-zinc-500 md:hidden">Swipe for all {INCIDENTS.length}.</p>
        <ul tabIndex={0} aria-label="What one change has cost" className="phone-swipe mt-4 gap-3 md:mt-6 md:block md:divide-y md:divide-white/8 md:border-y md:border-white/8">
          {INCIDENTS.map((i) => (
            <li key={i.who} className="grid content-start gap-2 rounded-2xl border border-white/8 bg-[#111111] p-5 md:rounded-none md:border-0 md:bg-transparent md:px-0 md:py-5 md:grid-cols-[1fr_1.6fr_auto] md:items-baseline md:gap-6">
              <span className="text-sm font-medium text-zinc-200">{i.who}</span>
              <span className="text-sm leading-6 text-zinc-400">{i.what}</span>
              <span className="order-first md:order-none md:text-right">
                <span className="block whitespace-nowrap text-2xl font-medium tabular-nums text-zinc-100">{i.cost}</span>
                <span className="block text-xs text-zinc-500">{i.note}</span>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-4 max-w-2xl text-sm leading-6 text-zinc-400">
          Over 90% of mid-size and large companies put one hour of downtime above $300,000, and 41% put it at $1 million or more (ITIC, 2024).
        </p>
      </section>

      <section aria-labelledby="cs-how" className="border-y border-white/8 bg-[var(--public-surface)]">
        <div className="mx-auto max-w-[1080px] px-5 py-16 sm:px-8">
          <h2 id="cs-how" className="text-xl font-medium tracking-tight text-zinc-100">How V19 closes the gap</h2>
          <p className="mt-2 text-[13px] text-zinc-500 md:hidden">Swipe for all {PILLARS.length}.</p>
          <ul tabIndex={0} aria-label="How V19 closes the gap" className="phone-swipe mt-4 grid gap-4 md:mt-6 md:grid-cols-2">
            {PILLARS.map((p) => (
              <li key={p.title} className="rounded-2xl border border-white/8 bg-[#111111] p-6">
                <h3 className="text-base text-zinc-100">{p.title}</h3>
                <p className="mt-2 text-sm leading-6 text-zinc-400">{p.body}</p>
              </li>
            ))}
          </ul>
          <div className="mt-10">
            <h3 className="text-base font-medium text-zinc-100">A change reaches a small part of the fleet first</h3>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">
              Each dot is a share of the fleet. The first stage must be small, each stage is watched before the next,
              and a request that is too wide is refused at the gate.
            </p>
            <div className="mt-5"><BlastFieldSample /></div>
            <p className="mt-3 text-xs leading-5 text-zinc-500">Sample data. In your workspace this picture follows your own staged changes.</p>
          </div>
          <p className="mt-6 max-w-3xl text-xs leading-5 text-zinc-500">
            V19 governs the changes it is told about and the audit events it receives. It does not run your config or flag
            system for you, and it sees changes made elsewhere only when those audit logs are delivered to it.
          </p>
        </div>
      </section>

      <section id="estimate" aria-labelledby="cs-estimate" className="mx-auto max-w-[1080px] scroll-mt-24 px-5 py-16 sm:px-8">
        <h2 id="cs-estimate" className="text-xl font-medium tracking-tight text-zinc-100">Estimate your saving</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">Example figures are filled in. Replace them with yours.</p>
        <div className="mt-8">
          <RoiCalculator />
        </div>
      </section>

      <section aria-labelledby="cs-audit" className="mx-auto max-w-[1080px] px-5 pb-16 sm:px-8">
        <h2 id="cs-audit" className="text-xl font-medium tracking-tight text-zinc-100">What your auditor gets</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">
          The regulator pack lists, for a date range, how many changes met each control and which did not, mapped to
          the eight frameworks below. Open one to see the mapping control by control:
        </p>
        <ul tabIndex={0} aria-label="Frameworks" className="phone-swipe mt-6 gap-3 md:grid md:grid-cols-2">
          {FRAMEWORKS.map((f) => (
            <li key={f.name}>
              <Link href={f.href} className="block h-full rounded-2xl border border-white/8 p-4 hover:bg-white/5 sm:p-5">
                <p className="text-base text-zinc-100">{f.name} <span aria-hidden="true" className="text-zinc-500">→</span></p>
                <p className="mt-1 text-sm text-zinc-400">{f.ref}</p>
              </Link>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-zinc-500 md:hidden">Swipe for all {FRAMEWORKS.length}.</p>
        <p className="mt-4 text-sm text-zinc-400">
          <Link href="/change-safety/crosswalk" className="underline underline-offset-4 hover:text-zinc-200">See all eight frameworks side by side</Link> in the crosswalk, or download it as a spreadsheet.
        </p>
        <p className="mt-4 max-w-2xl text-xs leading-5 text-zinc-500">
          The mapping is V19&apos;s reading of each framework. Coverage is measured, not certified: your auditor decides
          whether each control is effective. V19 does not make you compliant.
        </p>
      </section>

      <section aria-labelledby="cs-start" className="mx-auto max-w-[1080px] px-5 pb-16 sm:px-8">
        <h2 id="cs-start" className="text-xl font-medium tracking-tight text-zinc-100">Start without a sales call</h2>
        <ul className="mt-6 grid gap-x-10 gap-y-4 text-sm leading-6 text-zinc-400 md:grid-cols-2">
          <li><strong className="font-medium text-zinc-200">Free to start.</strong> Users, projects, environments and deployments are never charged.</li>
          <li><strong className="font-medium text-zinc-200">Coming from Harness or Octopus?</strong> <Link href="/switch" className="underline underline-offset-4 hover:text-zinc-200">Paste a pipeline</Link> and V19 creates your environments.</li>
          <li><strong className="font-medium text-zinc-200">Security review.</strong> Answers, data handling and retention are on the <Link href="/trust" className="underline underline-offset-4 hover:text-zinc-200">trust page</Link>.</li>
          <li><strong className="font-medium text-zinc-200">Look back first.</strong> <Link href="/check" className="underline underline-offset-4 hover:text-zinc-200">Check the last 90 days</Link> of your AWS, Azure or Google Cloud audit log in your browser, with no account, and see which changes no pipeline made.</li>
          <li><strong className="font-medium text-zinc-200">Watch first.</strong> Send your audit logs (one template on AWS or Azure, no code) and see your unexplained production changes before you gate anything. <Link href="/docs/audit-logs#changes-outside-v19" className="underline underline-offset-4 hover:text-zinc-200">How to set it up</Link>.</li>
        </ul>
      </section>

      <section aria-labelledby="cs-sources" className="mx-auto max-w-[1080px] px-5 pb-24 sm:px-8">
        <h2 id="cs-sources" className="text-sm font-medium text-zinc-300">Sources</h2>
        <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-xs text-zinc-500">
          {SOURCES.map((s) => (
            <li key={s.href}><a href={s.href} className="underline underline-offset-4 hover:text-zinc-300">{s.label}</a></li>
          ))}
        </ul>
      </section>
    </main>
  );
}
