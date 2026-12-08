import type { Metadata } from "next";
import Link from "next/link";
import { SWITCH_CREDIT } from "@/lib/billing/switchCredit";
import { IMPORT_GRACE_MONTHS } from "@/lib/import/importPlan";
import { SERVICE_PRICING } from "@/lib/billing/servicePricing";
import { CREDIT_INVOICE } from "@/lib/billing/creditInvoiceTerms";
import { BYOK } from "@/lib/ai/workspaceByokPolicy";
import { HeroFigure } from "@/components/marketing/HeroFigure";

export const metadata: Metadata = {
  title: "Moving from Harness or Octopus — V19",
  alternates: { canonical: "/switch" },
  description: "Paste a Harness pipeline or an Octopus deployment process and V19 creates your environments. Production services are free for 6 months after your first import, and companies earn up to $2,500 of AI credit for switching.",
};

const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const SERVICE_CHARGES_START = new Date(`${SERVICE_PRICING.chargingStarts}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const signInTo = (path: string) => `/auth/signin?callbackUrl=${encodeURIComponent(path)}`;

const STEPS = [
  { title: "Paste your pipeline", body: "Copy a Harness pipeline's YAML or an Octopus deployment process JSON. V19 reads it in memory and never stores the file." },
  { title: "Review what V19 found", body: "Each environment with its tier, which ones had an approval, how every step maps to a V19 template, and anything to set up by hand." },
  { title: "Create the environments", body: "One click creates the environments you don't have yet. Then connect GitHub or GitLab and run your first deployment from the desktop app." },
];

/** What the importer carries over, row by row. Each line matches lib/import/importPlan.ts. */
const MOVES = [
  { before: "Stages and lifecycle phases", examples: "Harness deployment stages, Octopus phases", now: "Environments with a tier", detail: "V19 names each environment, gives it a tier such as staging or production, and creates the ones you don't have yet." },
  { before: "Approval stages and manual interventions", examples: "Including how many approvers each one asked for", now: "Approval kept on the same environments", detail: "An environment that sat behind an approval still needs one in V19, with the number of approvers it asked for, up to five. Named approver groups are listed for you to recreate." },
  { before: "Deployment steps", examples: "Kubernetes, Amazon ECS, serverless, scripts", now: "The closest V19 template", detail: "Every step is shown beside the V19 template it maps to, so you see the whole release before anything is created." },
  { before: "Custom plugins and one-off scripts", examples: "Anything V19 has no template for", now: "A short list to set up by hand", detail: "V19 does not guess. What it could not map is listed plainly, with what to do about it." },
];

export default function SwitchPage() {
  const offers = [
    { value: `${IMPORT_GRACE_MONTHS} months`, label: "of free production services", body: `Your first import that deploys somewhere waives production service charges for ${IMPORT_GRACE_MONTHS} months, counted from the import or from ${SERVICE_CHARGES_START} when service charges start, whichever is later. That is on top of the ${SERVICE_PRICING.freeServices} services that are always free.` },
    { value: usd(SWITCH_CREDIT.monthlyCents * SWITCH_CREDIT.maxGrants), label: "of AI credit for switching", body: `Each month you run ${SWITCH_CREDIT.minProductionServices} or more production services, V19 adds ${usd(SWITCH_CREDIT.monthlyCents)} of AI credit, up to ${SWITCH_CREDIT.maxGrants} times. It's automatic for a company email domain, with no form to fill in.` },
    { value: "$0", label: "per user", body: "Users, projects, environments and deployments are never charged. You prepay only for AI and, later, for production services above your free ones." },
  ];
  return (
    <main className="relative isolate overflow-hidden">
      <section className="mx-auto max-w-[1080px] px-5 pb-12 pt-16 sm:px-8 sm:pt-24">
        <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-zinc-400">Moving from Harness or Octopus</p>
        <h1 className="mt-5 max-w-3xl text-[clamp(2.25rem,5vw,4rem)] font-medium leading-[1.05] tracking-tighter text-zinc-100">Bring your pipelines.<br /><span className="text-zinc-400">Keep your approvals.</span></h1>
        <p className="mt-6 max-w-2xl text-base leading-7 text-zinc-400">Paste a pipeline and V19 sets up your environments, shows where your approvals were, and maps each step to a V19 template. Then deploy with an approval and a receipt for every change.</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href={signInTo("/control/import")} className="inline-flex min-h-11 items-center rounded-full bg-zinc-100 px-5 text-sm font-semibold text-zinc-950 hover:bg-white">Start an import</Link>
          <Link href="/docs/usage-billing" className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-5 text-sm text-zinc-200 hover:bg-white/5">How billing works</Link>
          <Link href="/compare/harness" className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-5 text-sm text-zinc-200 hover:bg-white/5">V19 instead of Harness</Link>
          <Link href="/compare/octopus-deploy" className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-5 text-sm text-zinc-200 hover:bg-white/5">V19 instead of Octopus</Link>
        </div>
        <HeroFigure kind="branches" />
      </section>

      <section aria-labelledby="switch-offers" className="mx-auto max-w-[1080px] px-5 pb-14 sm:px-8">
        <h2 id="switch-offers" className="sr-only">What you get for switching</h2>
        <ul className="grid gap-4 md:grid-cols-3">
          {offers.map((o) => (
            <li key={o.label} className="rounded-2xl border border-white/8 bg-[#111111] p-6">
              <p className="text-3xl font-medium tabular-nums text-zinc-100">{o.value}</p>
              <p className="mt-1 text-sm text-zinc-300">{o.label}</p>
              <p className="mt-4 text-xs leading-5 text-zinc-400">{o.body}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="switch-steps" className="mx-auto max-w-[1080px] px-5 pb-14 sm:px-8">
        <h2 id="switch-steps" className="text-xl font-medium tracking-tight text-zinc-100">Three steps</h2>
        <ol className="mt-6 grid gap-4 md:grid-cols-3">
          {STEPS.map((s, i) => (
            <li key={s.title} className="rounded-2xl border border-white/8 p-6">
              <span className="text-xs tabular-nums text-zinc-500">{i + 1}</span>
              <h3 className="mt-2 text-base text-zinc-100">{s.title}</h3>
              <p className="mt-2 text-sm leading-6 text-zinc-400">{s.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="switch-moves" className="craft-replaces mx-auto max-w-[1080px] px-5 pb-14 sm:px-8">
        <h2 id="switch-moves" className="text-xl font-medium tracking-tight text-zinc-100">What moves over</h2>
        <ol className="craft-replaces-rows craft-moves-rows">
          {MOVES.map((m) => (
            <li key={m.before}>
              <div className="craft-replaces-before"><p><span className="sr-only">From: </span>{m.before}</p><p>{m.examples}</p></div>
              <span className="craft-replaces-arrow" aria-hidden="true" />
              <div className="craft-replaces-now"><h3>{m.now}</h3><p>{m.detail}</p></div>
            </li>
          ))}
        </ol>
        <p className="mt-6 max-w-[72ch] text-sm leading-6 text-zinc-400"><strong className="font-medium text-zinc-200">What the importer reads today.</strong> Harness NextGen pipeline YAML (deployment and approval stages, step groups, parallel stages) and Octopus deployment processes as Config-as-Code OCL or API JSON (steps, manual interventions, lifecycle phases). It also reads a GitHub Actions workflow, .gitlab-ci.yml or Jenkinsfile to set up the same environments. Custom plugins and scripts are listed for you to set up by hand.</p>
      </section>

      <section aria-labelledby="switch-procurement" className="mx-auto max-w-[1080px] px-5 pb-24 sm:px-8">
        <h2 id="switch-procurement" className="text-xl font-medium tracking-tight text-zinc-100">Built for how companies buy</h2>
        <ul className="mt-6 grid gap-x-10 gap-y-4 text-sm leading-6 text-zinc-400 md:grid-cols-3">
          <li><strong className="font-medium text-zinc-200">Pay by invoice.</strong> From your first purchase, get an invoice with your purchase order number and the credit lands when it is paid. After 3 months of payments, add credit now and pay a 30-day invoice, up to {usd(CREDIT_INVOICE.maxOutstandingCents)} at a time.</li>
          <li><strong className="font-medium text-zinc-200">Your own AI contract.</strong> Use your Anthropic or OpenAI key and pay V19 {Math.round(BYOK.feeRate * 100)}% of the provider&apos;s list price.</li>
          <li><strong className="font-medium text-zinc-200">Annual commitments.</strong> Prepay $5,000, $25,000 or $100,000 a year with bonus credit, by click-through terms. No contract to negotiate.</li>
        </ul>
      </section>
    </main>
  );
}
