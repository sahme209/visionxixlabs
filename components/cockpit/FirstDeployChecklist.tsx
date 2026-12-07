import Link from "next/link";
import { FIRST_DEPLOY_STEP_MINUTES, nextFirstDeployStep, STARTING_POINTS, type FirstDeployStep } from "@/lib/onboarding/firstDeploySteps";

/**
 * Getting-started on Overview, each step marked done only from real workspace records.
 * One next step leads with the only primary button; the rest is a compact progress rail.
 * sampleDone: true or false from the workspace audit record, null when it could not be read (shown as not done).
 */
export function FirstDeployChecklist({ steps, sampleDone = null }: { steps: readonly FirstDeployStep[]; sampleDone?: boolean | null }) {
  const done = steps.filter((s) => s.done).length;
  const next = nextFirstDeployStep(steps);
  const nextIndex = next ? steps.indexOf(next) : -1;
  const left = steps.filter((s) => !s.done).reduce((m, s) => m + FIRST_DEPLOY_STEP_MINUTES[s.id], 0);
  return (
    <section aria-labelledby="first-deploy-heading" className="cockpit-card mt-6">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="first-deploy-heading" className="text-sm font-medium">Get set up</h2>
        <span className="flex items-baseline gap-3 text-xs text-zinc-400">
          <span className="tabular-nums">{done} of {steps.length} done{left > 0 && ` · about ${left} min left`}</span>
          <Link href="/control/setup" className="text-zinc-200 underline underline-offset-4">Open the setup guide</Link>
        </span>
      </div>
      {/* Progress rail: one segment per step, so where you are reads at a glance. */}
      <ol aria-label="Setup steps" className="mt-3 grid gap-2" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
        {steps.map((s, i) => (
          <li key={s.id} className="min-w-0">
            <span aria-hidden="true" className={`block h-1 rounded-full ${s.done ? "bg-zinc-200" : i === nextIndex ? "bg-white/40" : "bg-white/10"}`} />
            {s.done
              ? <span className="mt-1.5 block truncate text-[11px] text-zinc-500">✓ {s.title}<span className="sr-only"> (done)</span></span>
              : <Link href={s.href} aria-current={i === nextIndex ? "step" : undefined} className={`mt-1.5 block truncate text-[11px] hover:underline ${i === nextIndex ? "text-zinc-100" : "text-zinc-400"}`}>{i + 1}. {s.title}<span className="sr-only"> (to do)</span></Link>}
          </li>
        ))}
      </ol>
      {next && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-white/12 bg-white/[0.05] p-4">
          <div className="min-w-0 max-w-2xl">
            <p className="text-[11px] uppercase tracking-[0.08em] text-zinc-400">Next · step {nextIndex + 1} of {steps.length} · about {FIRST_DEPLOY_STEP_MINUTES[next.id]} min</p>
            <h3 className="mt-1 text-[15px] font-medium text-zinc-100">{next.title}</h3>
            <p className="mt-1 text-xs leading-5 text-zinc-400">{next.detail}</p>
          </div>
          <Link href={next.href} className="cockpit-btn cockpit-btn-primary shrink-0">{next.action}</Link>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white/[0.03] px-4 py-3">
        <p className="min-w-0 text-xs leading-5 text-zinc-400">
          <span className="text-zinc-200">{sampleDone === true ? "Sample deploy done." : "Not ready to connect anything yet?"}</span>{" "}
          {sampleDone === true ? "Run it again any time to show a colleague." : "See it work first in 2 minutes with a sample service and two sample people. Nothing is deployed."}
        </p>
        <Link href="/control/first-deploy" className="cockpit-btn shrink-0">{sampleDone === true ? "Run it again" : "Try the sample deploy"}</Link>
      </div>
      <h3 className="mt-4 text-xs font-normal text-zinc-400">Or start with what matters most to you</h3>
      <ul aria-label="Starting points" className="mt-2 grid gap-3 md:grid-cols-3">
        {STARTING_POINTS.map((p) => (
          <li key={p.id} className="rounded-xl bg-white/[0.03] p-4">
            <Link href={p.href} className="text-[13px] text-zinc-100 underline-offset-4 hover:underline">{p.title}</Link>
            <p className="mt-1 text-xs leading-5 text-zinc-400">{p.detail}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
