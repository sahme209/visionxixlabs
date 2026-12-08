import type { Metadata } from "next";
import Link from "next/link";
import { START_JOURNEY } from "@/lib/onboarding/startJourney";

export const metadata: Metadata = {
  title: "Start free — V19",
  alternates: { canonical: "/start" },
  description: "From download to your first governed production deploy in about ten minutes. Free to start, no card.",
};

/** Shown when a visitor arrived from a sign-up link that only works inside the app. */
function SignupNotice() {
  return (
    <p role="status" className="mt-6 max-w-2xl rounded-2xl border border-white/10 bg-white/4 px-4 py-3 text-sm leading-6 text-zinc-300">
      Accounts are created from the V19 app, so your first sign-in is tied to your own device. Install it below and choose Create account. It takes about a minute.
    </p>
  );
}

export default async function StartPage({ searchParams }: { searchParams?: Promise<{ from?: string | string[] }> }) {
  const from = (await searchParams)?.from;
  const fromSignup = (Array.isArray(from) ? from[0] : from) === "/auth/signup";
  return (
    <main className="relative isolate overflow-hidden">
      <section className="mx-auto max-w-[1080px] px-5 pb-12 pt-16 sm:px-8 sm:pt-24">
        <p className="text-sm text-zinc-400">Get started</p>
        <h1 className="mt-5 max-w-3xl text-[clamp(2.25rem,5vw,4rem)] font-medium leading-[1.05] tracking-tighter text-zinc-100">
          Your first governed deploy in about ten minutes.
        </h1>
        <p className="mt-6 max-w-2xl text-base leading-7 text-zinc-400">
          Free to start, no card. Install the app, create your account, and V19 walks you through connecting GitHub,
          creating Staging and Production, and your first deploy with an approval and a receipt.
        </p>
        {fromSignup && <SignupNotice />}
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/download" className="inline-flex min-h-11 items-center rounded-full bg-zinc-100 px-5 text-sm font-semibold text-zinc-950 hover:bg-white">Download V19</Link>
          <Link href="/demo/first-deploy" className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-5 text-sm text-zinc-200 hover:bg-white/5">Try it first, no install</Link>
        </div>
        <p className="mt-3 text-xs text-zinc-500">
          Already have an account? <Link href="/auth/signin" className="text-zinc-300 underline underline-offset-2 hover:text-white">Sign in</Link>
        </p>
      </section>

      <section aria-labelledby="start-steps" className="border-y border-white/8 bg-[var(--public-surface)]">
        <div className="mx-auto max-w-[1080px] px-5 py-16 sm:px-8">
          <h2 id="start-steps" className="text-xl font-medium tracking-tight text-zinc-100">What happens, step by step</h2>
          <ol className="mt-6 grid gap-4 md:grid-cols-2">
            {START_JOURNEY.map((step, index) => (
              <li key={step.id} className="flex flex-col rounded-2xl border border-white/8 bg-[#111111] p-6">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-xs text-zinc-500">Step {index + 1}</span>
                  <span className="text-xs text-zinc-500">{step.minutes === null ? "When a teammate is ready" : `About ${step.minutes} min`}</span>
                </div>
                <h3 className="mt-2 text-base text-zinc-100">{step.title}</h3>
                <p className="mt-2 text-sm leading-6 text-zinc-400">{step.detail}</p>
                <Link href={step.href} className="mt-auto pt-4 text-sm text-zinc-200 underline underline-offset-4 hover:text-white">{step.action}</Link>
              </li>
            ))}
          </ol>
          <p className="mt-6 max-w-3xl text-xs leading-5 text-zinc-500">
            Times assume you already have a GitHub repository with a deployment workflow. Users are always free, so invite
            your approver at any point.
          </p>
        </div>
      </section>

      <section aria-labelledby="start-options" className="mx-auto max-w-[1080px] px-5 py-16 sm:px-8">
        <h2 id="start-options" className="text-xl font-medium tracking-tight text-zinc-100">If your situation is different</h2>
        <ul className="mt-6 grid gap-4 md:grid-cols-2">
          <li className="rounded-2xl border border-white/8 p-6">
            <h3 className="text-base text-zinc-100">Check your own cloud first, no account needed</h3>
            <p className="mt-2 text-sm leading-6 text-zinc-400">Run one read-only command on AWS, Azure or Google Cloud and see the last 90 days of changes nobody approved. It runs in your browser and nothing is uploaded.</p>
            <Link href="/check" className="mt-3 inline-block text-sm text-zinc-200 underline underline-offset-4 hover:text-white">Run the free check</Link>
          </li>
          <li className="rounded-2xl border border-white/8 p-6">
            <h3 className="text-base text-zinc-100">Can&apos;t install software at work yet?</h3>
            <p className="mt-2 text-sm leading-6 text-zinc-400">Run the whole first deploy in the browser with sample data. Nothing is created in a real workspace.</p>
            <Link href="/demo/first-deploy" className="mt-3 inline-block text-sm text-zinc-200 underline underline-offset-4 hover:text-white">Open the sandbox</Link>
          </li>
          <li className="rounded-2xl border border-white/8 p-6">
            <h3 className="text-base text-zinc-100">Your IT or security team needs to review it</h3>
            <p className="mt-2 text-sm leading-6 text-zinc-400">Signed installers, managed rollout, single sign-on, data handling and our security policies, in one place.</p>
            <Link href="/enterprise-readiness" className="mt-3 inline-block text-sm text-zinc-200 underline underline-offset-4 hover:text-white">Send them the readiness page</Link>
          </li>
          <li className="rounded-2xl border border-white/8 p-6">
            <h3 className="text-base text-zinc-100">Want to know the cost first?</h3>
            <p className="mt-2 text-sm leading-6 text-zinc-400">Users are free. You pay for production services and AI credits you choose to use, and the price shows before you buy.</p>
            <Link href="/plans" className="mt-3 inline-block text-sm text-zinc-200 underline underline-offset-4 hover:text-white">See plans</Link>
          </li>
        </ul>
      </section>
    </main>
  );
}
