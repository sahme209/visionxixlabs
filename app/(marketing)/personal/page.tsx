import type { Metadata } from "next";
import Link from "next/link";
import { EARLY_SIGNUP_RULE, SERVICE_PRICING } from "@/lib/billing/servicePricing";
import { STARTER, STARTER_LABEL, starterLaneConfigured } from "@/lib/billing/starterActions";
import { STARTING_POINTS } from "@/lib/onboarding/firstDeploySteps";
import { HeroFigure } from "@/components/marketing/HeroFigure";

export const metadata: Metadata = {
  title: "Free for personal projects — V19",
  alternates: { canonical: "/personal" },
  description:
    "Use V19 free on your own projects: hold production changes from you or your AI coding agent until you approve them, roll back in one step, and see cloud changes made outside your pipeline.",
};

/** What a one-person workspace gets, each an existing V19 capability. */
const INCLUDED = [
  "Readiness checks and a receipt for every deployment, and one-step rollback",
  "The agent gateway for Cursor, Claude Code, GitHub Copilot, Codex or your own agent",
  "A guard for Claude Code, Cursor and GitHub Copilot on your Mac or Linux machine: deploys, infrastructure changes, migrations and deletes wait for your approval",
  "Cloud access for your agent without a stored key: after you approve, it gets one 10-minute token for that action",
  "Change watch for an AWS, Azure or Google Cloud account, set up without code",
  "Unlimited projects, environments and deployments through your own runner",
  `${SERVICE_PRICING.freeServices} production services free forever. ${EARLY_SIGNUP_RULE}`,
  "Help from V19's AI support and the full documentation",
];

/** What companies add on the same workspace as they grow. */
const AT_WORK = [
  "Invite your team; users are always free",
  "Single sign-on, SCIM and audit export to your SIEM",
  "Regulator evidence packs mapped to SOX, DORA, SOC 2 and PCI DSS controls",
  "A second approver for production, so no one approves their own change",
  "A free evaluation with $100 of AI credit, for a verified company email",
];

export default function PersonalPage() {
  const starter = starterLaneConfigured();
  return (
    <main className="relative isolate overflow-hidden">
      <section className="mx-auto max-w-[1080px] px-5 pb-12 pt-16 sm:px-8 sm:pt-24">
        <p className="text-sm text-zinc-400">Free for personal projects</p>
        <h1 className="mt-5 max-w-3xl text-[clamp(2.25rem,5vw,4rem)] font-medium leading-[1.05] tracking-tighter text-zinc-100">
          Nothing reaches production until you say so.
        </h1>
        <p className="mt-6 max-w-2xl text-base leading-7 text-zinc-400">
          The same change safety V19 is built to give regulated teams like banks and insurers, for your own side projects. Your AI coding agent asks before
          a production change and you approve the exact action. Your own deployments get readiness checks and a receipt, and
          any of them goes back in one step if it goes wrong.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/download" className="inline-flex min-h-11 items-center rounded-full bg-zinc-100 px-5 text-sm font-semibold text-zinc-950 hover:bg-white">Download V19, free</Link>
          <a href="#start" className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-5 text-sm text-zinc-200 hover:bg-white/5">Pick a starting point</a>
        </div>
        <p className="mt-3 text-xs text-zinc-500">No card. Create a free account, choose Just me, and download the desktop app.</p>
        <HeroFigure kind="padlock" />
      </section>

      <section id="start" aria-labelledby="personal-start" className="scroll-mt-24 border-y border-white/8 bg-[var(--public-surface)]">
        <div className="mx-auto max-w-[1080px] px-5 py-16 sm:px-8">
          <h2 id="personal-start" className="text-xl font-medium tracking-tight text-zinc-100">Start with what worries you most</h2>
          <ul className="mt-6 grid gap-4 md:grid-cols-3">
            {STARTING_POINTS.map((p) => (
              <li key={p.id} className="flex flex-col rounded-2xl border border-white/8 bg-[#111111] p-6">
                <h3 className="text-base text-zinc-100">{p.title}</h3>
                <p className="mt-2 text-sm leading-6 text-zinc-400">{p.detail}</p>
                <Link href={p.href} className="mt-auto pt-4 text-sm text-zinc-200 underline underline-offset-4 hover:text-white">Read the guide</Link>
              </li>
            ))}
          </ul>
          <p className="mt-6 max-w-3xl text-xs leading-5 text-zinc-500">
            The agent gateway is a control point for agents that ask it first, not a sandbox: it cannot stop an agent that
            ignores it, so keep your cloud keys least-privilege too. In a one-person workspace you approve your own agent&apos;s
            requests, and V19 marks each of those decisions in the request and the audit log. Requiring approval for your own
            deployments needs a second owner or admin, because nobody approves their own deployment.
          </p>
        </div>
      </section>

      <section aria-labelledby="personal-included" className="mx-auto grid max-w-[1080px] gap-10 px-5 py-16 sm:px-8 md:grid-cols-2">
        <div>
          <h2 id="personal-included" className="text-xl font-medium tracking-tight text-zinc-100">Free for your own projects</h2>
          <ul className="mt-5 space-y-3 text-sm leading-6 text-zinc-300">
            {INCLUDED.map((line) => <li key={line}>{line}</li>)}
            {starter && <li>{STARTER.bankActions} free AI actions to start, plus {STARTER.monthlyActions} a month, on {STARTER_LABEL}, while this offer lasts</li>}
          </ul>
          <p className="mt-4 text-xs leading-5 text-zinc-500">
            For AI at no cost, run the free V19 AI model on your own computer (<Link href="/docs/offline-ai#free-local-model" className="underline underline-offset-4">Free starter AI on this device</Link>).
            V19's hosted AI is prepaid, from $10, and the cost is shown before each action. Your CI and cloud providers bill you
            for their own services. There is no personal subscription and no uptime promise.
          </p>
        </div>
        <div>
          <h2 className="text-xl font-medium tracking-tight text-zinc-100">Using it at work?</h2>
          <p className="mt-5 text-sm leading-6 text-zinc-400">
            It is the same product. Companies bring their projects into a workspace and add:
          </p>
          <ul className="mt-3 space-y-3 text-sm leading-6 text-zinc-300">
            {AT_WORK.map((line) => <li key={line}>{line}</li>)}
          </ul>
          <p className="mt-3 text-sm leading-6 text-zinc-400">
            They pay as they grow, for production services above the free ones and for AI, from a prepaid balance.
          </p>
          <p className="mt-4 text-sm leading-6 text-zinc-400">
            See <Link href="/change-safety" className="underline underline-offset-4 hover:text-zinc-200">change safety for regulated companies</Link> and{" "}
            <Link href="/plans" className="underline underline-offset-4 hover:text-zinc-200">plans</Link>. No sales call needed.
          </p>
        </div>
      </section>

      <section aria-labelledby="personal-why" className="mx-auto max-w-[1080px] px-5 pb-24 sm:px-8">
        <h2 id="personal-why" className="text-xl font-medium tracking-tight text-zinc-100">Why not just your Git host?</h2>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">
          On GitHub&apos;s Free plan, environment protection rules such as required reviewers and wait timers apply only to public
          repositories (<a href="https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments" className="underline underline-offset-4 hover:text-zinc-200">GitHub docs</a>).
          V19 holds production deployments from private repositories too, and also covers changes your AI agent or your cloud
          console make outside a deployment.
        </p>
      </section>
    </main>
  );
}
