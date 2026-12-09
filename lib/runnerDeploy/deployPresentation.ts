/**
 * How runner deploys are shown, the pure side: what needs a person first, one plain sentence per deploy, the
 * one next action, and the steps with the one running now marked. No runtime imports: the cockpit and tests
 * read it as is.
 */
import { runnerDeployReasonLabel } from "./runnerDeployKernel";

export type DeployStepView = { name: string; status: string };
export type DeployRowInput = {
  id: string;
  repository: string;
  environmentName?: string | null;
  commitSha: string;
  status: string;
  reason: string | null;
  failedStep: string | null;
  rollbackOf: string | null;
  createdAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  steps: DeployStepView[];
};

export type DeployNextAction =
  | { kind: "watch"; label: string }
  | { kind: "why_failed"; label: string }
  | { kind: "add_runner"; label: string; href: string }
  | { kind: "log"; label: string };

export type StepTone = "done" | "now" | "failed" | "waiting" | "skipped";

/** A deploy that is live, or that went wrong in the last day, comes first: those are the ones a person acts on. */
const LIVE = new Set(["queued", "running"]);
const WENT_WRONG = new Set(["failed", "timed_out"]);
const RECENT_MS = 24 * 60 * 60_000;

function rank(row: DeployRowInput, now: number): number {
  if (row.status === "running") return 0;
  if (row.status === "queued") return 1;
  const at = Date.parse(row.finishedAt ?? row.createdAt);
  if (WENT_WRONG.has(row.status) && Number.isFinite(at) && now - at <= RECENT_MS) return 2;
  return 3;
}

/** Live first, then what went wrong in the last day, then the rest; newest first inside each group. */
export function orderDeploys<T extends DeployRowInput>(rows: readonly T[], now: number): T[] {
  return [...rows].sort((a, b) => rank(a, now) - rank(b, now) || Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

const short = (sha: string) => sha.slice(0, 7);

/** One sentence that says what happened, in plain words, naming where it went. */
export function deployHeadline(row: DeployRowInput): string {
  const where = row.environmentName ? ` to ${row.environmentName}` : "";
  const what = row.rollbackOf ? `Rollback of ${row.repository}${where}` : `${row.repository} ${short(row.commitSha)}${where}`;
  const current = row.steps.find((s) => s.status === "running");
  switch (row.status) {
    case "queued": return `${what} is waiting for the runner to pick it up.`;
    case "running": return current ? `${what} is running “${current.name}”.` : `${what} is starting.`;
    case "succeeded": return `${what} went out.`;
    case "failed": return row.failedStep ? `${what} failed at “${row.failedStep}”. Nothing after it ran.` : `${what} failed.`;
    case "timed_out": return `${what} ran past its time limit and was stopped. It was not marked as a success.`;
    case "cancelled": {
      const why = runnerDeployReasonLabel(row.reason);
      return why ? `${what} was stopped: ${why}.` : `${what} was stopped.`;
    }
    default: return `${what}: ${row.status.replaceAll("_", " ")}.`;
  }
}

/** The single thing worth doing next, placed on the row itself. */
export function deployNextAction(row: DeployRowInput): DeployNextAction {
  if (LIVE.has(row.status)) return { kind: "watch", label: "Watch the log" };
  if (row.status === "cancelled" && row.reason === "no_runner_available") return { kind: "add_runner", label: "Check the server", href: "/control/runners#servers" };
  if (WENT_WRONG.has(row.status) || (row.status === "cancelled" && row.reason === "runner_stopped_reporting")) return { kind: "why_failed", label: row.failedStep ? `See why “${row.failedStep}” failed` : "See what happened" };
  return { kind: "log", label: "Log" };
}

export function stepTone(status: string): StepTone {
  if (status === "succeeded" || status === "passed" || status === "done") return "done";
  if (status === "running") return "now";
  if (status === "failed" || status === "timed_out") return "failed";
  if (status === "skipped" || status === "cancelled") return "skipped";
  return "waiting";
}

/** "2 of 5 steps" while running; null when there is nothing to count. */
export function stepProgress(steps: readonly DeployStepView[]): string | null {
  if (steps.length === 0) return null;
  const done = steps.filter((s) => stepTone(s.status) === "done").length;
  return `${done} of ${steps.length} step${steps.length === 1 ? "" : "s"} done`;
}

/** The summary above the list: live and recent failures first, only the counts that are not zero. */
export function deploySummary(rows: readonly DeployRowInput[], now: number): string {
  const live = rows.filter((r) => LIVE.has(r.status)).length;
  const wrong = rows.filter((r) => rank(r, now) === 2).length;
  const parts: string[] = [];
  if (live) parts.push(`${live} in progress`);
  if (wrong) parts.push(`${wrong} went wrong in the last day`);
  if (parts.length === 0) parts.push(rows.length === 0 ? "No deploys yet" : "Nothing needs you");
  return parts.join(" · ");
}

/** The log refreshes quickly while a deploy is live, and stops once it ended. */
export function logRefreshMs(status: string): number | null {
  return LIVE.has(status) ? 3_000 : null;
}

/** Index of the failed step's first log line, so the log opens where it went wrong. -1 when not found. */
export function failedStepLine(log: string, failedStep: string | null): number {
  if (!failedStep) return -1;
  const lines = log.split("\n");
  return lines.findIndex((line) => line.includes(failedStep));
}
