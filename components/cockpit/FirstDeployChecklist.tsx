import Link from "next/link";
import { STARTING_POINTS, type FirstDeployStep } from "@/lib/onboarding/firstDeploySteps";
import { orderActionFirst } from "@/lib/ui/actionFirst";

/** Getting-started steps on Overview, each marked done only from real workspace records. */
/** sampleDone: true or false from the workspace audit record, null when it could not be read (shown as not done). */
export function FirstDeployChecklist({ steps, sampleDone = null }: { steps: readonly FirstDeployStep[]; sampleDone?: boolean | null }) {
  const done = steps.filter((s) => s.done).length;
  // Balance: open steps share one full row and finished steps share the next, so no tile sits half empty beside a taller one.
  const span = (count: number) => (count === 1 ? "md:col-span-6" : count === 3 ? "md:col-span-2" : "md:col-span-3");
  const openSpan = span(steps.length - done);
  const doneSpan = span(done);
  return (
    <section aria-labelledby="first-deploy-heading" className="cockpit-card mt-6">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="first-deploy-heading" className="text-sm font-medium">Get set up</h2>
        <span className="flex items-baseline gap-3 text-xs text-zinc-400"><span className="tabular-nums">{done} of {steps.length} done</span><Link href="/control/setup" className="text-zinc-200 underline underline-offset-4">Open the setup guide</Link></span>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.04] p-4">
        <div className="min-w-0">
          <h3 className="text-[13px] text-zinc-100">See it work first: a sample deploy in 2 minutes{sampleDone === true && <span className="ml-2 text-xs text-zinc-400">Done</span>}</h3>
          <p className="mt-1 text-xs leading-5 text-zinc-400">Sample service and people. Request production, watch your own approval get refused, approve as a second person and get a receipt. Nothing is deployed.</p>
        </div>
        <Link href="/control/first-deploy" className="cockpit-btn cockpit-btn-primary shrink-0">{sampleDone === true ? "Run it again" : "Try the sample deploy"}</Link>
      </div>
      <ol className="mt-4 grid gap-3 md:grid-cols-6">
        {/* Open steps first, keeping their step numbers; finished ones move to the bottom. */}
        {orderActionFirst(steps.map((s, i) => ({ s, i })), ({ s }) => s.done ? "done" : "needs_action").map(({ s, i }) => (
          <li key={s.id} className={`flex gap-3 rounded-xl bg-white/[0.03] ${s.done ? `items-center px-4 py-3 ${doneSpan}` : `p-4 ${openSpan}`}`}>
            <span aria-hidden="true" className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[12px] ${s.done ? "bg-zinc-200 text-zinc-900" : "border border-white/20 text-zinc-400"}`}>{s.done ? "✓" : i + 1}</span>
            <div className="min-w-0">
              <h3 className={`text-[13px] ${s.done ? "text-zinc-400 line-through" : "text-zinc-100"}`}>{s.title}<span className="sr-only">{s.done ? " (done)" : " (to do)"}</span></h3>
              {!s.done && <p className="mt-1 text-xs leading-5 text-zinc-400">{s.detail}</p>}
              {!s.done && <Link href={s.href} className="mt-2 inline-flex text-xs text-zinc-200 underline underline-offset-4">{s.action}</Link>}
            </div>
          </li>
        ))}
      </ol>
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
