import Link from "next/link";
import { STARTING_POINTS, type FirstDeployStep } from "@/lib/onboarding/firstDeploySteps";

/** Getting-started steps on Overview, each marked done only from real workspace records. */
export function FirstDeployChecklist({ steps }: { steps: readonly FirstDeployStep[] }) {
  const done = steps.filter((s) => s.done).length;
  return (
    <section aria-labelledby="first-deploy-heading" className="mt-6 rounded-2xl bg-[#111111] p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="first-deploy-heading" className="text-sm font-medium">Get to your first deployment</h2>
        <span className="text-xs tabular-nums text-zinc-400">{done} of {steps.length} done</span>
      </div>
      <ol className="mt-4 grid gap-3 md:grid-cols-2">
        {steps.map((s, i) => (
          <li key={s.id} className="flex gap-3 rounded-xl bg-white/[0.03] p-4">
            <span aria-hidden="true" className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] ${s.done ? "bg-zinc-200 text-zinc-900" : "border border-white/20 text-zinc-400"}`}>{s.done ? "✓" : i + 1}</span>
            <div className="min-w-0">
              <h3 className={`text-[13px] ${s.done ? "text-zinc-400 line-through" : "text-zinc-100"}`}>{s.title}<span className="sr-only">{s.done ? " (done)" : " (to do)"}</span></h3>
              {!s.done && <p className="mt-1 text-xs leading-5 text-zinc-400">{s.detail}</p>}
              {!s.done && <Link href={s.href} className="mt-2 inline-flex text-xs text-zinc-200 underline underline-offset-4">{s.action}</Link>}
            </div>
          </li>
        ))}
      </ol>
      <h3 className="mt-5 text-xs font-normal text-zinc-400">Or start with what matters most to you</h3>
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
