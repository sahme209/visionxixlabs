"use client";

import Link from "next/link";
import { useCallback } from "react";
import { SampleFirstDeploy } from "@/components/shared/SampleFirstDeploy";
import { nextFirstDeployStep, type FirstDeployStep } from "@/lib/onboarding/firstDeploySteps";

/** Records completion once per workspace (best-effort: a failed note never blocks the walkthrough). */
export function FirstDeployClient({ steps }: { steps: FirstDeployStep[] | null }) {
  const onComplete = useCallback(async (headHash: string) => {
    await fetch("/api/control/onboarding/sample-deploy", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ headHash }) }).catch(() => undefined);
  }, []);
  return (
    <SampleFirstDeploy
      allowDownload
      storageKey="v19-first-deploy-workspace-v2"
      onComplete={onComplete}
      next={<MakeItReal steps={steps} />}
    />
  );
}

/** The same four steps as Overview, marked done only from this workspace's records. */
function MakeItReal({ steps }: { steps: FirstDeployStep[] | null }) {
  const done = steps?.filter((s) => s.done).length ?? 0;
  const total = steps?.length ?? 4;
  const pct = Math.round((done / total) * 100);
  const next = steps ? nextFirstDeployStep(steps) : null;
  return (
    <div>
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="relative h-9 w-9 shrink-0 rounded-full" style={{ background: `conic-gradient(rgb(228 228 231) ${pct}%, rgb(255 255 255 / 0.08) 0)` }}>
          <span className="absolute inset-[3px] flex items-center justify-center rounded-full bg-zinc-950 text-[12px] tabular-nums text-zinc-300">{done}/{total}</span>
        </span>
        <div>
          <h4 className="text-sm font-medium text-zinc-100">Now do it for real</h4>
          <p className="text-xs text-zinc-400">{steps ? `${done} of ${total} done in this workspace.` : "Progress could not be read just now."} <Link href="/control/setup" className="text-zinc-300 underline underline-offset-4">Open the setup guide</Link></p>
        </div>
      </div>
      {next && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/12 bg-white/[0.05] p-3">
          <p className="min-w-0 text-[13px] text-zinc-100"><span className="text-zinc-400">Next:</span> {next.title}</p>
          <Link href={next.href} className="cockpit-btn cockpit-btn-primary shrink-0">{next.action}</Link>
        </div>
      )}
      {steps ? (
        <ol className="mt-3 grid gap-2 sm:grid-cols-2">
          {steps.map((s, i) => (
            <li key={s.id} aria-current={s === next ? "step" : undefined} className="flex gap-2.5 rounded-xl bg-white/[0.03] p-3">
              <span aria-hidden="true" className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[12px] ${s.done ? "bg-zinc-200 text-zinc-900" : "border border-white/20 text-zinc-400"}`}>{s.done ? "✓" : i + 1}</span>
              <div className="min-w-0">
                <p className={`text-[13px] ${s.done ? "text-zinc-400 line-through" : "text-zinc-100"}`}>{s.title}<span className="sr-only">{s.done ? " (done)" : " (to do)"}</span></p>
                {!s.done && s !== next && <Link href={s.href} className="mt-1 inline-flex text-xs text-zinc-300 underline underline-offset-4">{s.action}</Link>}
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <Link href="/control" className="mt-3 inline-flex text-xs text-zinc-300 underline underline-offset-4">See the steps on Overview</Link>
      )}
    </div>
  );
}
