import { PANEL_FOR_STEP, type CodePath, type PathStep } from "@/lib/integrations/forgejo/codePath";

/**
 * The V19 Code page's path: four steps in the order a team goes, each saying what is true now, with
 * the one next action where the eye lands first. Server-rendered from V19's own records
 * (lib/integrations/forgejo/codePath.ts); the actions are plain links to the panel below that does it.
 */

/** Where each step's action takes the person. */
export function stepHref(step: PathStep): string {
  if (step.id === "hold" && step.state === "next") return "/control/governance#branch-rules-heading";
  return `#${PANEL_FOR_STEP[step.id]}`;
}

const STATE_TEXT: Record<PathStep["state"], { label: string; tone: string }> = {
  done: { label: "Done", tone: "text-emerald-300" },
  next: { label: "Next", tone: "text-zinc-100" },
  needs_you: { label: "Needs you", tone: "text-rose-300" },
  later: { label: "Later", tone: "text-zinc-500" },
};

function Marker({ step, index }: { step: PathStep; index: number }) {
  if (step.state === "done") {
    return (
      <span aria-hidden className="grid size-6 place-items-center rounded-full bg-emerald-400/15 text-emerald-300">
        <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3.5 8.5l3 3 6-7" /></svg>
      </span>
    );
  }
  const ring = step.state === "needs_you" ? "border-rose-300/60 text-rose-200" : step.state === "next" ? "border-zinc-200/70 text-zinc-100" : "border-white/15 text-zinc-500";
  return <span aria-hidden className={`grid size-6 place-items-center rounded-full border text-[12px] font-semibold ${ring}`}>{index + 1}</span>;
}

export function CodePathRail({ path }: { path: CodePath }) {
  const next = path.steps.find((s) => s.id === path.next) ?? null;
  return (
    <section aria-labelledby="code-path-title" className="mb-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="code-path-title" className="text-[13px] font-semibold text-zinc-100">Your path to V19 Code</h2>
        <p className="text-[12px] text-zinc-400">{path.done} of 4 done</p>
      </div>

      {next ? (
        <div className={`mt-3 rounded-2xl border p-4 ${next.state === "needs_you" ? "border-rose-300/30 bg-rose-400/[0.04]" : "border-white/12 bg-white/[0.04]"}`}>
          <p className={`text-[12px] font-medium uppercase tracking-wide ${STATE_TEXT[next.state].tone}`}>{next.state === "needs_you" ? "Needs you now" : "Next"}</p>
          <p className="mt-1 text-[15px] font-semibold text-zinc-50">{next.title}</p>
          <p className="mt-1 max-w-xl text-[12px] leading-5 text-zinc-300">{next.evidence}</p>
          {next.action && <a href={stepHref(next)} className="cockpit-btn cockpit-btn-primary mt-3 inline-flex">{next.action}</a>}
        </div>
      ) : (
        <p role="status" className="mt-3 rounded-2xl border border-white/8 bg-white/[0.03] p-4 text-[12px] leading-5 text-zinc-300">
          Every step is done: your code lives on V19 Code, GitHub is its backup, and the merge check holds pull requests to your deploy rules.
        </p>
      )}

      <ol className="mt-3 grid gap-2 sm:grid-cols-4">
        {path.steps.map((step, index) => (
          <li key={step.id} aria-current={step.id === path.next ? "step" : undefined}
            className={`rounded-xl border p-3 ${step.id === path.next ? "border-white/20 bg-white/[0.04]" : "border-white/6 bg-white/[0.015]"}`}>
            <div className="flex items-center gap-2">
              <Marker step={step} index={index} />
              <span className={`text-[12px] font-medium ${STATE_TEXT[step.state].tone}`}>{STATE_TEXT[step.state].label}</span>
            </div>
            <p className={`mt-2 text-[12px] font-medium ${step.state === "later" ? "text-zinc-400" : "text-zinc-100"}`}>{step.title}</p>
            <p className="mt-1 text-[12px] leading-4 text-zinc-400">{step.evidence}</p>
            {step.action && step.id !== path.next && (
              <a href={stepHref(step)} className="mt-2 inline-block text-[12px] text-zinc-200 underline underline-offset-4">{step.action}</a>
            )}
          </li>
        ))}
      </ol>

      {path.recent.length > 0 && (
        <div className="mt-4">
          <h3 className="text-[12px] font-medium text-zinc-300">Recent moves</h3>
          <ul className="mt-2 space-y-1">
            {path.recent.map((entry, i) => (
              <li key={i} className="flex items-baseline gap-2 text-[12px] leading-5">
                <span aria-hidden className={`size-1.5 shrink-0 translate-y-[-1px] rounded-full ${entry.tone === "ok" ? "bg-emerald-300" : entry.tone === "warn" ? "bg-zinc-300" : "bg-rose-300"}`} />
                <span className="sr-only">{entry.tone === "ok" ? "Done:" : entry.tone === "warn" ? "Didn't match:" : "Failed:"}</span>
                <span className="text-zinc-300">{entry.text}</span>
                <span className="shrink-0 text-zinc-500">{entry.when}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
