import { CircleCheck, CircleDashed, CircleMinus, CircleSlash, CircleX, Clock, LoaderCircle } from "lucide-react";
import type { RunConclusion, RunStatus } from "@/lib/integrations/forgejo/forgejoActionsClient";

/** Status icon and words for a run or job, shared by the Actions pages. */
export function runStateText(status: RunStatus, conclusion: RunConclusion): string {
  if (status === "completed") return conclusion === "success" ? "Succeeded" : conclusion === "failure" ? "Failed" : conclusion === "cancelled" ? "Cancelled" : conclusion === "skipped" ? "Skipped" : conclusion === "timed_out" ? "Timed out" : "Completed";
  return status === "in_progress" ? "Running" : status === "queued" ? "Queued" : status === "waiting" ? "Waiting" : "Unknown";
}

export function RunStateIcon({ status, conclusion, className = "h-4 w-4" }: { status: RunStatus; conclusion: RunConclusion; className?: string }) {
  const label = runStateText(status, conclusion);
  if (status === "completed") {
    if (conclusion === "success") return <CircleCheck aria-label={label} className={`${className} shrink-0 text-emerald-300`} />;
    if (conclusion === "failure" || conclusion === "timed_out") return <CircleX aria-label={label} className={`${className} shrink-0 text-rose-300`} />;
    if (conclusion === "cancelled") return <CircleSlash aria-label={label} className={`${className} shrink-0 text-zinc-400`} />;
    return <CircleMinus aria-label={label} className={`${className} shrink-0 text-zinc-500`} />;
  }
  if (status === "in_progress") return <LoaderCircle aria-label={label} className={`${className} shrink-0 animate-spin text-amber-200 motion-reduce:animate-none`} />;
  if (status === "queued" || status === "waiting") return <Clock aria-label={label} className={`${className} shrink-0 text-amber-200`} />;
  return <CircleDashed aria-label={label} className={`${className} shrink-0 text-zinc-500`} />;
}
